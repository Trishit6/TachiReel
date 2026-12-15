/**
 * Calls routes - WebRTC signaling via REST + Socket.io.
 */

import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/error';
import type { AuthenticatedRequest } from '../types';
import { eq, desc, and, or, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import * as schema from '@tachireel/shared/db';
import { io } from '../index';

const router = Router();

const initiateCallSchema = z.object({
  calleeId: z.string(),
  type: z.enum(['audio', 'video']),
  offer: z.string(), // SDP
});

const signalSchema = z.object({
  type: z.enum(['offer', 'answer', 'ice-candidate', 'hangup', 'reject', 'busy']),
  payload: z.string(),
});

// A ringing call nobody answers, or an active call that stopped heartbeating,
// must not keep the UI locked forever.
const RING_TIMEOUT_MS = 60_000;
const ACTIVE_TIMEOUT_MS = 120_000;

// POST /calls - Initiate call
router.post('/', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const callerId = currentUser[0]?.id;

  const data = initiateCallSchema.parse(req.body);
  const { calleeId, type, offer } = data;

  if (callerId === calleeId) {
    return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Cannot call yourself' } });
  }

  // Check if callee exists and is not blocked
  const [callee] = await db.select({ id: schema.users.id, profileVisibility: schema.users.profileVisibility }).from(schema.users).where(eq(schema.users.id, calleeId)).limit(1);
  if (!callee) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'User not found' } });
  }

  // Check blocks
  const [block] = await db.select().from(schema.blocks).where(or(
    and(eq(schema.blocks.blockerId, callerId!), eq(schema.blocks.blockedId, calleeId)),
    and(eq(schema.blocks.blockerId, calleeId), eq(schema.blocks.blockedId, callerId!))
  )).limit(1);
  if (block) {
    return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'User blocked' } });
  }

  // Create call record
  const callId = randomUUID();
  await db.insert(schema.calls).values({
    id: callId,
    callerId: callerId!,
    calleeId,
    type,
    status: 'ringing',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  const [call] = await db.select().from(schema.calls).where(eq(schema.calls.id, callId)).limit(1);

  // Store offer as first signal
  await db.insert(schema.callSignals).values({
    id: randomUUID(),
    callId: call.id,
    senderId: callerId!,
    type: 'offer',
    payload: offer,
    createdAt: Date.now(),
  });

  // Notify callee via socket
  io.to(`user:${calleeId}`).emit('call:incoming', {
    call: {
      ...call,
      caller: await db.select({ id: schema.users.id, username: schema.users.username, displayName: schema.users.displayName, avatarUrl: schema.users.avatarUrl }).from(schema.users).where(eq(schema.users.id, callerId!)).limit(1).then(r => r[0]),
      callee: await db.select({ id: schema.users.id, username: schema.users.username, displayName: schema.users.displayName, avatarUrl: schema.users.avatarUrl }).from(schema.users).where(eq(schema.users.id, calleeId)).limit(1).then(r => r[0]),
    },
  });

  res.status(201).json({ success: true, data: call });
}));

// POST /calls/:callId/accept - Accept call
router.post('/:callId/accept', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const { answer } = req.body;

  const [call] = await db.select().from(schema.calls).where(and(eq(schema.calls.id, req.params.callId), eq(schema.calls.calleeId, userId!), eq(schema.calls.status, 'ringing'))).limit(1);
  if (!call) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Call not found or not ringing' } });
  }

  await db.update(schema.calls).set({ status: 'active', startedAt: Date.now(), updatedAt: Date.now() }).where(eq(schema.calls.id, call.id));
  await db.insert(schema.callSignals).values({ id: randomUUID(), callId: call.id, senderId: userId!, type: 'answer', payload: answer, createdAt: Date.now() });

  io.to(`user:${call.callerId}`).emit('call:accepted', { callId: call.id, answer });

  res.json({ success: true, data: { ...call, status: 'active', startedAt: Date.now() } });
}));

// POST /calls/:callId/reject - Reject call
router.post('/:callId/reject', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const [call] = await db.select().from(schema.calls).where(and(eq(schema.calls.id, req.params.callId), eq(schema.calls.calleeId, userId!), eq(schema.calls.status, 'ringing'))).limit(1);
  if (!call) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Call not found or not ringing' } });
  }

  await db.update(schema.calls).set({ status: 'declined', endedAt: Date.now(), updatedAt: Date.now() }).where(eq(schema.calls.id, call.id));

  io.to(`user:${call.callerId}`).emit('call:ended', { callId: call.id, endedAt: Date.now() });

  res.json({ success: true, data: { rejected: true } });
}));

// POST /calls/:callId/hangup - Hang up active call
router.post('/:callId/hangup', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const [call] = await db.select().from(schema.calls).where(and(eq(schema.calls.id, req.params.callId), or(eq(schema.calls.callerId, userId!), eq(schema.calls.calleeId, userId!)), eq(schema.calls.status, 'active'))).limit(1);
  if (!call) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Active call not found' } });
  }

  await db.update(schema.calls).set({ status: 'ended', endedAt: Date.now(), updatedAt: Date.now() }).where(eq(schema.calls.id, call.id));

  const otherId = call.callerId === userId ? call.calleeId : call.callerId;
  io.to(`user:${otherId}`).emit('call:ended', { callId: call.id, endedAt: Date.now() });

  res.json({ success: true, data: { ended: true } });
}));

// POST /calls/:callId/signal - Send WebRTC signal
router.post('/:callId/signal', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const data = signalSchema.parse(req.body);

  const [call] = await db.select().from(schema.calls).where(and(eq(schema.calls.id, req.params.callId), or(eq(schema.calls.callerId, userId!), eq(schema.calls.calleeId, userId!)))).limit(1);
  if (!call) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Call not found' } });
  }

  await db.insert(schema.callSignals).values({ id: randomUUID(), callId: call.id, senderId: userId!, type: data.type, payload: data.payload, createdAt: Date.now() });

  const otherId = call.callerId === userId ? call.calleeId : call.callerId;
  io.to(`user:${otherId}`).emit('call:signal', { callId: call.id, senderId: userId, type: data.type, payload: data.payload });

  res.json({ success: true, data: { sent: true } });
}));

// GET /calls/active - The caller/callee's current ringing or active call.
// Declared before `/:callId` so the literal path is not treated as an id.
router.get('/active', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;
  if (!userId) return res.json({ success: true, data: null });

  const [call] = await db
    .select()
    .from(schema.calls)
    .where(and(
      or(eq(schema.calls.callerId, userId), eq(schema.calls.calleeId, userId)),
      inArray(schema.calls.status, ['ringing', 'active'])
    ))
    .orderBy(desc(schema.calls.createdAt))
    .limit(1);

  if (!call) return res.json({ success: true, data: null });

  // A call that was never answered or that stopped heartbeating is stale.
  const now = Date.now();
  const stale = call.status === 'ringing'
    ? now - call.createdAt > RING_TIMEOUT_MS
    : now - (call.updatedAt ?? call.startedAt ?? call.createdAt) > ACTIVE_TIMEOUT_MS;
  if (stale) {
    await db.update(schema.calls)
      .set({ status: call.status === 'ringing' ? 'missed' : 'ended', endedAt: now, updatedAt: now })
      .where(eq(schema.calls.id, call.id));
    const otherId = call.callerId === userId ? call.calleeId : call.callerId;
    io.to(`user:${otherId}`).emit('call:ended', { callId: call.id, endedAt: now });
    return res.json({ success: true, data: null });
  }

  const [offer] = await db.select().from(schema.callSignals)
    .where(and(eq(schema.callSignals.callId, call.id), eq(schema.callSignals.type, 'offer')))
    .orderBy(desc(schema.callSignals.createdAt)).limit(1);
  const [answer] = await db.select().from(schema.callSignals)
    .where(and(eq(schema.callSignals.callId, call.id), eq(schema.callSignals.type, 'answer')))
    .orderBy(desc(schema.callSignals.createdAt)).limit(1);

  const peerId = call.callerId === userId ? call.calleeId : call.callerId;
  const [peer] = await db.select({ id: schema.users.id, username: schema.users.username, displayName: schema.users.displayName, avatarUrl: schema.users.avatarUrl }).from(schema.users).where(eq(schema.users.id, peerId)).limit(1);

  res.json({
    success: true,
    data: {
      id: call.id,
      sessionId: call.id,
      conversationId: null,
      callerId: call.callerId,
      calleeId: call.calleeId,
      callType: call.type,
      status: call.status,
      offer: offer?.payload ?? null,
      answer: answer?.payload ?? null,
      createdAt: call.createdAt,
      acceptedAt: call.startedAt ?? null,
      endedAt: call.endedAt ?? null,
      endReason: null,
      isCaller: call.callerId === userId,
      peer: peer
        ? { displayName: peer.displayName, username: peer.username, avatarUrl: peer.avatarUrl }
        : { displayName: 'Unknown', username: '', avatarUrl: null },
    },
  });
}));

// GET /calls/history - Get call history
router.get('/history', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const cursor = req.query.cursor ? BigInt(req.query.cursor as string) : null;
  const limit = Math.min(Number(req.query.limit) || 20, 50);

  let where = and(or(eq(schema.calls.callerId, userId!), eq(schema.calls.calleeId, userId!)), cursor ? sql`${schema.calls.createdAt} < ${cursor}` : undefined);

  const calls = await db
    .select()
    .from(schema.calls)
    .where(where)
    .orderBy(desc(schema.calls.createdAt))
    .limit(limit + 1);

  const hasMore = calls.length > limit;
  if (hasMore) calls.pop();

  // Get other participant for each call
  const enriched = await Promise.all(calls.map(async (call) => {
    const otherId = call.callerId === userId ? call.calleeId : call.callerId;
    const [other] = await db.select({ id: schema.users.id, username: schema.users.username, displayName: schema.users.displayName, avatarUrl: schema.users.avatarUrl }).from(schema.users).where(eq(schema.users.id, otherId)).limit(1);
    return { ...call, other };
  }));

  const nextCursor = calls.length > 0 ? calls[calls.length - 1].createdAt : null;

  res.json({
    success: true,
    data: enriched,
    meta: { pagination: { cursor: nextCursor?.toString(), limit, hasMore, hasPrev: !!cursor } },
  });
}));

// GET /calls/:callId/signals - Signals the other side has queued for us
router.get('/:callId/signals', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const [call] = await db.select().from(schema.calls).where(and(eq(schema.calls.id, req.params.callId), or(eq(schema.calls.callerId, userId!), eq(schema.calls.calleeId, userId!)))).limit(1);
  if (!call) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Call not found' } });
  }

  const rows = await db.select().from(schema.callSignals)
    .where(and(eq(schema.callSignals.callId, call.id), sql`${schema.callSignals.senderId} <> ${userId}`))
    .orderBy(schema.callSignals.createdAt);

  res.json({ success: true, data: rows });
}));

// POST /calls/:callId/signals/ack - Mark signals as processed (client dedupes)
router.post('/:callId/signals/ack', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const [call] = await db.select().from(schema.calls).where(and(eq(schema.calls.id, req.params.callId), or(eq(schema.calls.callerId, userId!), eq(schema.calls.calleeId, userId!)))).limit(1);
  if (!call) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Call not found' } });
  }

  res.json({ success: true, data: { acknowledged: Array.isArray(req.body?.signalIds) ? req.body.signalIds.length : 0 } });
}));

// POST /calls/:callId/heartbeat - Keep an active call from being expired
router.post('/:callId/heartbeat', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const [call] = await db.select().from(schema.calls).where(and(eq(schema.calls.id, req.params.callId), or(eq(schema.calls.callerId, userId!), eq(schema.calls.calleeId, userId!)), eq(schema.calls.status, 'active'))).limit(1);
  if (!call) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Active call not found' } });
  }

  await db.update(schema.calls).set({ updatedAt: Date.now() }).where(eq(schema.calls.id, call.id));
  res.json({ success: true, data: { alive: true } });
}));

// POST /calls/:callId/cancel - Caller cancels a ringing call
router.post('/:callId/cancel', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const [call] = await db.select().from(schema.calls).where(and(eq(schema.calls.id, req.params.callId), eq(schema.calls.callerId, userId!), eq(schema.calls.status, 'ringing'))).limit(1);
  if (!call) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ringing call not found' } });
  }

  const now = Date.now();
  await db.update(schema.calls).set({ status: 'cancelled', endedAt: now, updatedAt: now }).where(eq(schema.calls.id, call.id));
  io.to(`user:${call.calleeId}`).emit('call:ended', { callId: call.id, endedAt: now });

  res.json({ success: true, data: { cancelled: true } });
}));

// GET /calls/:callId - Get call details
router.get('/:callId', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const currentUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clerkUserId, req.auth!.userId)).limit(1);
  const userId = currentUser[0]?.id;

  const [call] = await db.select().from(schema.calls).where(and(eq(schema.calls.id, req.params.callId), or(eq(schema.calls.callerId, userId!), eq(schema.calls.calleeId, userId!)))).limit(1);
  if (!call) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Call not found' } });
  }

  const [caller] = await db.select({ id: schema.users.id, username: schema.users.username, displayName: schema.users.displayName, avatarUrl: schema.users.avatarUrl }).from(schema.users).where(eq(schema.users.id, call.callerId)).limit(1);
  const [callee] = await db.select({ id: schema.users.id, username: schema.users.username, displayName: schema.users.displayName, avatarUrl: schema.users.avatarUrl }).from(schema.users).where(eq(schema.users.id, call.calleeId)).limit(1);

  const signals = await db.select().from(schema.callSignals).where(eq(schema.callSignals.callId, call.id)).orderBy(schema.callSignals.createdAt);

  res.json({ success: true, data: { ...call, caller, callee, signals } });
}));

export { router as callRoutes };
