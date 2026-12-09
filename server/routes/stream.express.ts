import express from 'express';
import { z } from 'zod';
import { db, pool } from '../db/client';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { conversations, conversation_members, messages, profiles } from '../db/schema';
import { fail, ok, readJson, readQuery, type AppEnv, type Pagination, paginationSchema } from '../http';

// --- Express Router ---
const router = express.Router();
const uuid = z.string().uuid();

// --- Route: GET /api/stream/conversations ---
router.get('/conversations', async (req, res) => {
  try {
    const userId = req.session?.userId;
    const query = readQuery(req, paginationSchema);
    const result = await pool.query(
      `SELECT c.id,
            c.created_at,
            c.updated_at,
            peer.id AS peer_id,
            peer.username AS peer_username,
            peer.display_name AS peer_display_name,
            peer.avatar_url AS peer_avatar_key,
            (SELECT m.body FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message,
            (SELECT COUNT(*)::int FROM messages m
              JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = $1
              WHERE m.conversation_id = c.id AND m.sender_id <> $1
                AND (cm.last_read_at IS NULL OR m.created_at > cm.last_read_at)) AS unread_count
       FROM conversations c
       JOIN conversation_members mine ON mine.conversation_id = c.id AND mine.user_id = $1
       LEFT JOIN conversation_members other ON other.conversation_id = c.id AND other.user_id <> $1
       LEFT JOIN profiles peer ON peer.id = other.user_id
      ORDER BY c.updated_at DESC
      LIMIT $2 OFFSET $3`,
      [userId, query.limit, query.offset],
    );
    const rows = result.rows.map((row: any) => ({
      id: row.id,
      created_at: row.created_at.toISOString(),
      updated_at: row.updated_at.toISOString,
      peer: row.peer_id
        ? { id: row.peer_id, username: row.peer_username, display_name: row.peer_display_name, avatar_url: row.peer_avatar_key }
        : null,
      last_message: row.last_message,
      unread_count: row.unread_count,
    }));
    return ok({ conversations: rows, page: { limit: query.limit, offset: query.offset, returned: rows.length, next_offset: rows.length === query.limit ? query.offset + query.limit : null } });
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// --- Route: POST /api/stream/conversations ---
router.post('/conversations', async (req, res) => {
  try {
    const userId = req.session?.userId;
    const body = readJson(req, z.object({ peer_profile_id: z.string().uuid() }));
    if (body.peer_profile_id === userId) throw createError(400, 'You cannot message yourself.');
    // Check existing conversation
    // const existing = await pool.query('SELECT c.id FROM conversations c JOIN conversation_members a ON a.conversation_id = c.id AND a.user_id = $1 JOIN conversation_members b ON b.conversation_id = c.id AND b.user_id = $2 LIMIT 1', [userId, body.peer_profile_id]);
    // if (existing.rows[0]) return ok({ id: existing.rows[0].id });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const inserted = await client.query('INSERT INTO conversations (created_at, updated_at) VALUES (NOW(), NOW()) RETURNING id');
      const conversationId = inserted.rows[0].id;
      await client.query('INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3)', [conversationId, userId, body.peer_profile_id]);
      await client.query('COMMIT');
      return ok({ id: conversationId }, 201);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// --- Route: GET /api/stream/conversations/:id/messages ---
router.get('/conversations/:id/messages', async (req, res) => {
  try {
    const userId = req.session?.userId;
    const conversationId = uuid.parse(req.params.id);
    const member = await pool.query('SELECT user_id FROM conversation_members WHERE conversation_id = $1 AND user_id = $2 LIMIT 1', [conversationId, userId]);
    if (!member.rows[0]) throw createError(403, 'You are not a member of this conversation.');
    const query = readQuery(req, paginationSchema);
    const result = await pool.query(
      'SELECT id, conversation_id, sender_id, body, created_at FROM messages WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3',
      [conversationId, query.limit, query.offset],
    );
    // await pool.query('UPDATE conversation_members SET last_read_at = NOW() WHERE conversation_id = $1 AND user_id = $2', [conversationId, userId]);
    const rows = result.rows.map((row: any) => ({
      id: row.id,
      conversation_id: row.conversation_id,
      sender_id: row.sender_id,
      body: row.body,
      created_at: row.created_at.toISOString(),
    }));
    return ok({ messages: rows, page: { limit: query.limit, offset: query.offset, returned: rows.length, next_offset: rows.length === query.limit ? query.offset + query.limit : null } });
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// --- Route: POST /api/stream/conversations/:id/messages ---
router.post('/conversations/:id/messages', async (req, res) => {
  try {
    const userId = req.session?.userId;
    const conversationId = uuid.parse(req.params.id);
    const body = readJson(req, z.object({ body: z.string().min(1).max(4000) }));
    const result = await pool.query(
      'INSERT INTO messages (conversation_id, sender_id, body, created_at) VALUES ($1, $2, $3, NOW()) RETURNING id, conversation_id, sender_id, body, created_at',
      [conversationId, userId, body.body],
    );
    // await pool.query('UPDATE conversations SET updated_at = NOW() WHERE id = $1', [conversationId]);
    const message = result.rows[0];
    return ok({ ...message, created_at: message.created_at.toISOString() }, 201);
  } catch (error: any) {
    return res.status(error.status ?? 500).json(fail(error.code ?? 'INTERNAL_ERROR', error.message ?? 'Unknown error.', error.status ?? 500));
  }
});

// --- Error handler ---
function createError(code: number, message: string) {
  const err = new Error(message);
  err.status = code;
  err.code = `ERROR_${code}`;
  return err;
}

export type { AppEnv };

export default router;