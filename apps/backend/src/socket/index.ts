/**
 * Socket.io server initialization and event handlers.
 * Handles real-time: presence, messages, notifications, calls, typing, etc.
 */

import { Server } from 'socket.io';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { config } from '../config';
import { getDb } from '../db';
import * as schema from '@tachireel/shared/db';
import { eq, and, desc, sql, inArray, or } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import type { ServerToClientEvents, ClientToServerEvents, InterServerEvents, SocketData } from '@tachireel/shared/socket';
import { createNotification } from '../routes/notifications';

const JWKS = createRemoteJWKSet(new URL(config.clerk.jwksUrl));

// In-memory presence tracking (use Redis in production for multi-instance)
const userSockets = new Map<string, Set<AuthenticatedSocket>>();
const userPresence = new Map<string, { lastSeenAt: number; showActivityStatus: boolean }>();

export function initializeSocket(io: Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>): void {
  // Authentication middleware
  io.use(async (socket: AuthenticatedSocket, next) => {
    try {
      const token = socket.handshake.auth.token || socket.handshake.headers.authorization?.replace('Bearer ', '');
      if (!token) {
        return next(new Error('Authentication required'));
      }

      const { payload } = await jwtVerify(token, JWKS, {
        issuer: config.clerk.issuerUrl,
        audience: config.clerk.authorizedParties.length > 0 ? config.clerk.authorizedParties : undefined,
      });

      const userId = payload.sub as string;
      const sessionId = payload.sid as string;

      if (!userId || !sessionId) {
        return next(new Error('Invalid token claims'));
      }

      socket.data = {
        userId,
        clerkUserId: userId, // In Clerk, sub = user ID
        isAuthenticated: true,
        joinedConversations: new Set(),
        authPayload: { userId, clerkUserId: userId, sessionId, exp: payload.exp as number },
      };

      next();
    } catch (error) {
      console.error('Socket auth error:', error);
      next(new Error('Authentication failed'));
    }
  });

  io.on('connection', (socket: AuthenticatedSocket) => {
    const { userId } = socket.data;
    console.log(`User connected: ${userId} (${socket.id})`);

    // Track user's socket connections
    if (!userSockets.has(userId)) {
      userSockets.set(userId, new Set());
    }
    userSockets.get(userId)!.add(socket);

    // Update presence
    updateUserPresence(userId, true);

    // Join user's personal room
    socket.join(`user:${userId}`);

    // Notify others user is online
    socket.broadcast.emit('presence:online', { userId, lastSeenAt: Date.now() });

    // Send current online status to user
    socket.emit('auth:success', { userId });

    // ============================================
    // EVENT HANDLERS
    // ============================================

    // Presence heartbeat
    socket.on('presence:heartbeat', async () => {
      updateUserPresence(userId, true);
      await updateLastSeenInDb(userId);
    });

    // Presence status change
    socket.on('presence:set-status', async (data: { showActivityStatus: boolean }) => {
      const presence = userPresence.get(userId) || { lastSeenAt: Date.now(), showActivityStatus: true };
      presence.showActivityStatus = data.showActivityStatus;
      userPresence.set(userId, presence);
      await updateShowActivityStatusInDb(userId, data.showActivityStatus);
    });

    // Join conversation room
    socket.on('conversation:join', (conversationId: string) => {
      socket.join(`conversation:${conversationId}`);
      socket.data.joinedConversations.add(conversationId);
    });

    // Leave conversation room
    socket.on('conversation:leave', (conversationId: string) => {
      socket.leave(`conversation:${conversationId}`);
      socket.data.joinedConversations.delete(conversationId);
    });

    // Create conversation
    socket.on('conversation:create', async (data: { memberIds: string[] }) => {
      const db = getDb();
      const memberIds = [...new Set([userId, ...data.memberIds])];

      if (memberIds.length < 2) {
        socket.emit('error', { code: 'VALIDATION_ERROR', message: 'Conversation requires at least 2 members' });
        return;
      }

      // Check if 1-on-1 exists
      let conversation;
      if (memberIds.length === 2) {
        const [existing] = await db.select().from(schema.conversations).where(
          and(
            sql`JSON_LENGTH(${schema.conversations.memberIds}) = 2`,
            sql`JSON_CONTAINS(${schema.conversations.memberIds}, JSON_QUOTE(${memberIds[0]}))`,
            sql`JSON_CONTAINS(${schema.conversations.memberIds}, JSON_QUOTE(${memberIds[1]}))`
          )
        ).limit(1);
        conversation = existing;
      }

      if (!conversation) {
        const [newConv] = await db.insert(schema.conversations).values({
          id: randomUUID(),
          memberIds,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        }).returning();
        conversation = newConv;

        // Initialize read state
        await db.insert(schema.conversationReads).values(
          memberIds.map(id => ({
            id: randomUUID(),
            conversationId: conversation.id,
            userId: id,
            readAt: Date.now(),
            unreadCount: 0,
          }))
        );
      }

      // Join room and notify members
      socket.join(`conversation:${conversation.id}`);
      socket.data.joinedConversations.add(conversation.id);

      for (const memberId of memberIds) {
        if (memberId !== userId) {
          io.to(`user:${memberId}`).emit('conversation:created', { conversation });
        }
      }

      socket.emit('conversation:created', { conversation });
    });

    // Send message
    socket.on('message:send', async (data: { conversationId: string; body: string; clientMessageId: string; kind?: string; postId?: string; replyTo?: { messageId: string } }) => {
      const db = getDb();

      // Verify membership
      const [conv] = await db.select().from(schema.conversations).where(and(eq(schema.conversations.id, data.conversationId), sql`JSON_CONTAINS(${schema.conversations.memberIds}, JSON_QUOTE(${userId}))`)).limit(1);
      if (!conv) {
        socket.emit('error', { code: 'FORBIDDEN', message: 'Not in this conversation' });
        return;
      }

      // Check duplicate
      const [existing] = await db.select().from(schema.messages).where(and(eq(schema.messages.conversationId, data.conversationId), eq(schema.messages.senderId, userId), eq(schema.messages.clientMessageId, data.clientMessageId))).limit(1);
      if (existing) {
        socket.emit('message:sent', { message: existing });
        return;
      }

      // Build replyTo
      let replyToData: any = null;
      if (data.replyTo) {
        const [replyMsg] = await db.select({ message: schema.messages, sender: schema.users }).from(schema.messages).innerJoin(schema.users, eq(schema.messages.senderId, schema.users.id)).where(and(eq(schema.messages.id, data.replyTo.messageId), eq(schema.messages.conversationId, data.conversationId))).limit(1);
        if (replyMsg) {
          replyToData = { messageId: replyMsg.message.id, senderId: replyMsg.message.senderId, snippet: replyMsg.message.body.slice(0, 100), kind: replyMsg.message.kind || 'text' };
        }
      }

      const [message] = await db.insert(schema.messages).values({
        id: randomUUID(),
        conversationId: data.conversationId,
        senderId: userId,
        body: data.body,
        clientMessageId: data.clientMessageId,
        kind: data.kind || 'text',
        postId: data.postId,
        replyTo: replyToData,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }).returning();

      // Update conversation
      await db.update(schema.conversations).set({ updatedAt: Date.now(), lastMessagePreview: data.body.slice(0, 100) }).where(eq(schema.conversations.id, data.conversationId));

      // Update unread counts
      for (const memberId of (conv.memberIds as string[])) {
        if (memberId !== userId) {
          await db.update(schema.conversationReads).set({ unreadCount: sql`${schema.conversationReads.unreadCount} + 1` }).where(and(eq(schema.conversationReads.conversationId, data.conversationId), eq(schema.conversationReads.userId, memberId)));
        }
      }

      // Get sender info
      const [sender] = await db.select({ id: schema.users.id, username: schema.users.username, displayName: schema.users.displayName, avatarUrl: schema.users.avatarUrl }).from(schema.users).where(eq(schema.users.id, userId)).limit(1);

      const messageWithSender = { ...message, sender };

      // Emit to all conversation members
      for (const memberId of (conv.memberIds as string[])) {
        io.to(`user:${memberId}`).emit('message:new', messageWithSender);
      }

      // Send push notifications to offline members (TODO)

      socket.emit('message:sent', { message: messageWithSender });
    });

    // Edit message
    socket.on('message:edit', async (data: { messageId: string; body: string }) => {
      const db = getDb();
      const [message] = await db.select().from(schema.messages).where(and(eq(schema.messages.id, data.messageId), eq(schema.messages.senderId, userId))).limit(1);
      if (!message || message.kind !== 'text') {
        socket.emit('error', { code: 'INVALID_OPERATION', message: 'Cannot edit this message' });
        return;
      }

      if (Date.now() - message.createdAt > 15 * 60 * 1000) {
        socket.emit('error', { code: 'EXPIRED', message: 'Edit window expired' });
        return;
      }

      const [updated] = await db.update(schema.messages).set({ body: data.body, updatedAt: Date.now() }).where(eq(schema.messages.id, message.id)).returning();

      const [conv] = await db.select().from(schema.conversations).where(eq(schema.conversations.id, message.conversationId)).limit(1);
      if (conv) {
        for (const memberId of (conv.memberIds as string[])) {
          io.to(`user:${memberId}`).emit('message:updated', { ...updated, sender: { id: userId } });
        }
      }
    });

    // Unsend message
    socket.on('message:unsend', async (data: { messageId: string }) => {
      const db = getDb();
      const [message] = await db.select().from(schema.messages).where(and(eq(schema.messages.id, data.messageId), eq(schema.messages.senderId, userId))).limit(1);
      if (!message || Date.now() - message.createdAt > 60 * 60 * 1000) {
        socket.emit('error', { code: 'EXPIRED', message: 'Unsend window expired' });
        return;
      }

      await db.update(schema.messages).set({ kind: 'unsent', body: '', unsentAt: Date.now(), updatedAt: Date.now() }).where(eq(schema.messages.id, message.id));

      const [conv] = await db.select().from(schema.conversations).where(eq(schema.conversations.id, message.conversationId)).limit(1);
      if (conv) {
        for (const memberId of (conv.memberIds as string[])) {
          io.to(`user:${memberId}`).emit('message:deleted', { messageId: message.id, conversationId: message.conversationId });
        }
      }
    });

    // Mark conversation as read
    socket.on('message:read', async (data: { conversationId: string }) => {
      const db = getDb();
      await db.update(schema.conversationReads).set({ readAt: Date.now(), unreadCount: 0 }).where(and(eq(schema.conversationReads.conversationId, data.conversationId), eq(schema.conversationReads.userId, userId)));

      const [conv] = await db.select().from(schema.conversations).where(eq(schema.conversations.id, data.conversationId)).limit(1);
      if (conv) {
        for (const memberId of (conv.memberIds as string[])) {
          if (memberId !== userId) {
            io.to(`user:${memberId}`).emit('message:read', { conversationId: data.conversationId, userId, readAt: Date.now() });
          }
        }
      }
    });

    // Typing indicators
    socket.on('typing:start', async (conversationId: string) => {
      const db = getDb();
      await db.insert(schema.typingState).values({ id: randomUUID(), conversationId, userId, updatedAt: Date.now() }).onDuplicateKeyUpdate({ set: { updatedAt: Date.now() } });

      const [conv] = await db.select().from(schema.conversations).where(eq(schema.conversations.id, conversationId)).limit(1);
      if (conv) {
        for (const memberId of (conv.memberIds as string[])) {
          if (memberId !== userId) {
            io.to(`user:${memberId}`).emit('typing:start', { conversationId, userId, username: (await db.select({ username: schema.users.username }).from(schema.users).where(eq(schema.users.id, userId)).limit(1))[0]?.username });
          }
        }
      }
    });

    socket.on('typing:stop', async (conversationId: string) => {
      const db = getDb();
      await db.delete(schema.typingState).where(and(eq(schema.typingState.conversationId, conversationId), eq(schema.typingState.userId, userId)));

      const [conv] = await db.select().from(schema.conversations).where(eq(schema.conversations.id, conversationId)).limit(1);
      if (conv) {
        for (const memberId of (conv.memberIds as string[])) {
          if (memberId !== userId) {
            io.to(`user:${memberId}`).emit('typing:stop', { conversationId, userId });
          }
        }
      }
    });

    // Notifications
    socket.on('notification:mark-read', async (data: { notificationIds?: string[]; readAll?: boolean }) => {
      const db = getDb();
      if (data.readAll) {
        await db.update(schema.notifications).set({ read: true }).where(eq(schema.notifications.userId, userId));
      } else if (data.notificationIds?.length) {
        await db.update(schema.notifications).set({ read: true }).where(and(eq(schema.notifications.userId, userId), sql`${schema.notifications.id} IN (${data.notificationIds.map(() => '?').join(',')})`, ...data.notificationIds!));
      }
    });

    // Calls
    socket.on('call:initiate', async (data: { calleeId: string; type: 'audio' | 'video'; offer: string }) => {
      const db = getDb();
      if (userId === data.calleeId) return;

      // Check blocks
      const [block] = await db.select().from(schema.blocks).where(or(and(eq(schema.blocks.blockerId, userId), eq(schema.blocks.blockedId, data.calleeId)), and(eq(schema.blocks.blockerId, data.calleeId), eq(schema.blocks.blockedId, userId)))).limit(1);
      if (block) return;

      const [call] = await db.insert(schema.calls).values({ id: randomUUID(), callerId: userId, calleeId: data.calleeId, type: data.type, status: 'ringing', createdAt: Date.now(), updatedAt: Date.now() }).returning();
      await db.insert(schema.callSignals).values({ id: randomUUID(), callId: call.id, senderId: userId, type: 'offer', payload: data.offer, createdAt: Date.now() });

      io.to(`user:${data.calleeId}`).emit('call:incoming', { call: { ...call, caller: { id: userId }, callee: { id: data.calleeId } } });
    });

    socket.on('call:accept', async (data: { callId: string; answer: string }) => {
      const db = getDb();
      const [call] = await db.select().from(schema.calls).where(and(eq(schema.calls.id, data.callId), eq(schema.calls.calleeId, userId), eq(schema.calls.status, 'ringing'))).limit(1);
      if (!call) return;

      await db.update(schema.calls).set({ status: 'active', startedAt: Date.now(), updatedAt: Date.now() }).where(eq(schema.calls.id, call.id));
      await db.insert(schema.callSignals).values({ id: randomUUID(), callId: call.id, senderId: userId, type: 'answer', payload: data.answer, createdAt: Date.now() });

      io.to(`user:${call.callerId}`).emit('call:accepted', { callId: call.id, answer: data.answer });
    });

    socket.on('call:reject', async (callId: string) => {
      const db = getDb();
      const [call] = await db.select().from(schema.calls).where(and(eq(schema.calls.id, callId), eq(schema.calls.calleeId, userId), eq(schema.calls.status, 'ringing'))).limit(1);
      if (!call) return;

      await db.update(schema.calls).set({ status: 'declined', endedAt: Date.now(), updatedAt: Date.now() }).where(eq(schema.calls.id, call.id));
      io.to(`user:${call.callerId}`).emit('call:ended', { callId, endedAt: Date.now() });
    });

    socket.on('call:hangup', async (callId: string) => {
      const db = getDb();
      const [call] = await db.select().from(schema.calls).where(and(eq(schema.calls.id, callId), or(eq(schema.calls.callerId, userId), eq(schema.calls.calleeId, userId)), eq(schema.calls.status, 'active'))).limit(1);
      if (!call) return;

      await db.update(schema.calls).set({ status: 'ended', endedAt: Date.now(), updatedAt: Date.now() }).where(eq(schema.calls.id, call.id));
      const otherId = call.callerId === userId ? call.calleeId : call.callerId;
      io.to(`user:${otherId}`).emit('call:ended', { callId, endedAt: Date.now() });
    });

    socket.on('call:signal', async (data: { callId: string; type: string; payload: string }) => {
      const db = getDb();
      const [call] = await db.select().from(schema.calls).where(and(eq(schema.calls.id, data.callId), or(eq(schema.calls.callerId, userId), eq(schema.calls.calleeId, userId)))).limit(1);
      if (!call) return;

      await db.insert(schema.callSignals).values({ id: randomUUID(), callId: call.id, senderId: userId, type: data.type, payload: data.payload, createdAt: Date.now() });

      const otherId = call.callerId === userId ? call.calleeId : call.callerId;
      io.to(`user:${otherId}`).emit('call:signal', { callId: call.id, senderId: userId, type: data.type, payload: data.payload });
    });

    // Reelyx interactions
    socket.on('reelyx:view', async (data: { videoId: string }) => {
      const db = getDb();
      await db.insert(schema.postViews).values({ id: randomUUID(), postId: data.videoId, userId, day: new Date().toISOString().split('T')[0], createdAt: Date.now() }).onDuplicateKeyUpdate({ set: { createdAt: Date.now() } });
    });

    socket.on('reelyx:like', async (videoId: string) => {
      const db = getDb();
      const [post] = await db.select().from(schema.posts).where(eq(schema.posts.id, videoId)).limit(1);
      if (!post) return;

      await db.insert(schema.postLikes).values({ id: randomUUID(), postId: videoId, userId, createdAt: Date.now() }).onDuplicateKeyUpdate({ set: { createdAt: Date.now() } });
      const [count] = await db.select({ count: count() }).from(schema.postLikes).where(eq(schema.postLikes.postId, videoId));

      io.to(`user:${post.authorId}`).emit('reelyx:liked', { videoId, userId, likeCount: count.count });
    });

    socket.on('reelyx:unlike', async (videoId: string) => {
      const db = getDb();
      await db.delete(schema.postLikes).where(and(eq(schema.postLikes.postId, videoId), eq(schema.postLikes.userId, userId)));
      const [count] = await db.select({ count: count() }).from(schema.postLikes).where(eq(schema.postLikes.postId, videoId));
      const [post] = await db.select({ authorId: schema.posts.authorId }).from(schema.posts).where(eq(schema.posts.id, videoId)).limit(1);
      if (post) io.to(`user:${post.authorId}`).emit('reelyx:unliked', { videoId, userId, likeCount: count.count });
    });

    socket.on('reelyx:save', async (videoId: string) => {
      const db = getDb();
      await db.insert(schema.savedPosts).values({ id: randomUUID(), postId: videoId, userId, createdAt: Date.now() }).onDuplicateKeyUpdate({ set: { createdAt: Date.now() } });
    });

    socket.on('reelyx:unsave', async (videoId: string) => {
      const db = getDb();
      await db.delete(schema.savedPosts).where(and(eq(schema.savedPosts.postId, videoId), eq(schema.savedPosts.userId, userId)));
    });

    socket.on('reelyx:follow', async (authorId: string) => {
      const db = getDb();
      if (userId === authorId) return;

      const [author] = await db.select({ profileVisibility: schema.users.profileVisibility }).from(schema.users).where(eq(schema.users.id, authorId)).limit(1);
      if (!author) return;

      const status = author.profileVisibility === 'private' ? 'pending' : 'accepted';
      await db.insert(schema.follows).values({ id: randomUUID(), followerId: userId, followedId: authorId, status, createdAt: Date.now() }).onDuplicateKeyUpdate({ set: { status, updatedAt: Date.now() } });

      io.to(`user:${authorId}`).emit('follow:requested', { followerId: userId, followedId: authorId });
      if (status === 'accepted') {
        io.to(`user:${authorId}`).emit('follow:accepted', { followerId: userId, followedId: authorId });
        io.to(`user:${userId}`).emit('follow:accepted', { followerId: userId, followedId: authorId });
      }
    });

    socket.on('reelyx:unfollow', async (authorId: string) => {
      const db = getDb();
      await db.delete(schema.follows).where(and(eq(schema.follows.followerId, userId), eq(schema.follows.followedId, authorId)));
      io.to(`user:${authorId}`).emit('follow:removed', { followerId: userId, followedId: authorId });
    });

    // Disconnect handling
    socket.on('disconnect', () => {
      console.log(`User disconnected: ${userId} (${socket.id})`);

      const sockets = userSockets.get(userId);
      if (sockets) {
        sockets.delete(socket);
        if (sockets.size === 0) {
          userSockets.delete(userId);
          updateUserPresence(userId, false);
        }
      }
    });
  });
}

// ============================================
// HELPER FUNCTIONS
// ============================================

function updateUserPresence(userId: string, online: boolean): void {
  const now = Date.now();
  if (online) {
    userPresence.set(userId, { lastSeenAt: now, showActivityStatus: userPresence.get(userId)?.showActivityStatus ?? true });
  } else {
    const existing = userPresence.get(userId);
    if (existing) {
      userPresence.set(userId, { ...existing, lastSeenAt: now });
    }
  }
}

async function updateLastSeenInDb(userId: string): Promise<void> {
  try {
    const db = getDb();
    await db.update(schema.users).set({ lastSeenAt: Date.now() }).where(eq(schema.users.id, userId));
  } catch (error) {
    console.error('Failed to update last_seen_at:', error);
  }
}

async function updateShowActivityStatusInDb(userId: string, show: boolean): Promise<void> {
  try {
    const db = getDb();
    await db.update(schema.users).set({ showActivityStatus: show, updatedAt: Date.now() }).where(eq(schema.users.id, userId));
  } catch (error) {
    console.error('Failed to update show_activity_status:', error);
  }
}

// Helper to emit to all user's sockets
export function emitToUser(userId: string, event: string, data: any): void {
  const sockets = userSockets.get(userId);
  if (sockets) {
    for (const socket of sockets) {
      socket.emit(event, data);
    }
  }
}

// Helper to check if user is online
export function isUserOnline(userId: string): boolean {
  return userSockets.has(userId);
}

// Helper to get user's last seen
export function getUserLastSeen(userId: string): number | null {
  return userPresence.get(userId)?.lastSeenAt ?? null;
}

