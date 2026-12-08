import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { requireAuth } from '../auth';
import { db } from '../db/client';
import {
  post_media,
  posts,
  profiles,
  reelyx_videos,
  support_attachments,
  support_tickets,
} from '../db/schema';
import { fail, ok, readJson, type AppEnv } from '../http';
import { createPresignedUpload, createSignedReadUrls, deleteObject, generateMediaKey } from '../services/storage';

const router = new Hono<AppEnv>();

const uuid = z.string().uuid();

const uploadSchema = z.object({
  kind: z.enum(['avatar', 'post', 'reelyx', 'support']),
  content_type: z.string().min(3).max(100),
  byte_size: z.number().int().positive().max(50 * 1024 * 1024),
  post_id: uuid.optional(),
  video_id: uuid.optional(),
  ticket_id: uuid.optional(),
});

async function assertOwnedTarget(
  userId: string,
  body: z.output<typeof uploadSchema>,
): Promise<void> {
  if (body.kind === 'post' && body.post_id) {
    const rows = await db.select({ author_id: posts.author_id }).from(posts).where(eq(posts.id, body.post_id)).limit(1);
    if (rows[0]?.author_id !== userId) throw fail('FORBIDDEN', 'You do not own this post.', 403);
  }
  if (body.kind === 'reelyx' && body.video_id) {
    const rows = await db.select({ creator_id: reelyx_videos.creator_id }).from(reelyx_videos).where(eq(reelyx_videos.id, body.video_id)).limit(1);
    if (rows[0]?.creator_id !== userId) throw fail('FORBIDDEN', 'You do not own this video.', 403);
  }
  if (body.kind === 'support' && body.ticket_id) {
    const rows = await db.select({ user_id: support_tickets.user_id }).from(support_tickets).where(eq(support_tickets.id, body.ticket_id)).limit(1);
    if (rows[0]?.user_id !== userId) throw fail('FORBIDDEN', 'You do not own this ticket.', 403);
  }
}

router.post('/upload-url', async (c) => {
  const user = await requireAuth(c);
  const body = await readJson(c, uploadSchema);
  await assertOwnedTarget(user.id, body);
  const prefixes: Record<z.output<typeof uploadSchema>['kind'], string> = {
    avatar: `avatars/${user.id}`,
    post: `posts/${user.id}`,
    reelyx: `reelyx/${user.id}`,
    support: `support/${user.id}`,
  };
  const key = generateMediaKey(prefixes[body.kind], body.content_type);
  const upload = await createPresignedUpload(key, body.content_type, body.byte_size);
  return c.json(ok(upload));
});

router.post('/read-urls', async (c) => {
  const user = await requireAuth(c);
  const body = await readJson(
    c,
    z.object({ paths: z.array(z.string().min(1).max(512)).min(1).max(100), bucket: z.string().max(100).optional() }),
  );
  for (const path of body.paths) {
    const ownedPrefix = [`avatars/${user.id}/`, `posts/${user.id}/`, `reelyx/${user.id}/`, `support/${user.id}/`].some(
      (prefix) => path.startsWith(prefix),
    );
    if (ownedPrefix) continue;
    const media = await db.select({ id: post_media.id }).from(post_media).where(eq(post_media.storage_key, path)).limit(1);
    const attachment = await db.select({ id: support_attachments.id }).from(support_attachments).where(eq(support_attachments.storage_key, path)).limit(1);
    const video = await db.select({ id: reelyx_videos.id }).from(reelyx_videos).where(eq(reelyx_videos.storage_key, path)).limit(1);
    if (!media[0] && !attachment[0] && !video[0]) {
      throw fail('FORBIDDEN', 'You cannot sign this media key.', 403);
    }
  }
  return c.json(ok({ urls: await createSignedReadUrls(body.paths, body.bucket) }));
});

router.post('/complete', async (c) => {
  const user = await requireAuth(c);
  const body = await readJson(
    c,
    z.object({
      kind: z.enum(['avatar', 'post', 'reelyx', 'support']),
      key: z.string().min(1).max(512),
      post_id: uuid.optional(),
      video_id: uuid.optional(),
      ticket_id: uuid.optional(),
      message_id: uuid.optional(),
      mime_type: z.string().max(100).optional(),
      byte_size: z.number().int().nonnegative().optional(),
      width: z.number().positive().optional(),
      height: z.number().positive().optional(),
      sort_order: z.number().int().min(0).max(100).default(0),
      file_name: z.string().max(255).optional(),
      media_role: z.enum(['video', 'poster']).optional(),
    }),
  );
  await assertOwnedTarget(user.id, {
    kind: body.kind,
    content_type: body.mime_type ?? 'application/octet-stream',
    byte_size: body.byte_size ?? 1,
    post_id: body.post_id,
    video_id: body.video_id,
    ticket_id: body.ticket_id,
  });
  const kindPrefix: Record<z.output<typeof uploadSchema>['kind'], string> = {
    avatar: 'avatars',
    post: 'posts',
    reelyx: 'reelyx',
    support: 'support',
  };
  if (!body.key.startsWith(`${kindPrefix[body.kind]}/${user.id}/`)) {
    throw fail('FORBIDDEN', 'The media key is not owned by this account.', 403);
  }

  if (body.kind === 'avatar') {
    await db.update(profiles).set({ avatar_url: body.key, updated_at: new Date() }).where(eq(profiles.id, user.id));
  } else if (body.kind === 'post') {
    if (!body.post_id) throw fail('VALIDATION_ERROR', 'post_id is required.', 400);
    await db
      .insert(post_media)
      .values({
        post_id: body.post_id,
        storage_key: body.key,
        mime_type: body.mime_type ?? null,
        byte_size: body.byte_size ?? null,
        width: body.width ?? null,
        height: body.height ?? null,
        sort_order: body.sort_order,
      })
      .onConflictDoUpdate({
        target: [post_media.post_id, post_media.sort_order],
        set: { storage_key: body.key, mime_type: body.mime_type ?? null, byte_size: body.byte_size ?? null },
      });
  } else if (body.kind === 'reelyx') {
    if (!body.video_id) throw fail('VALIDATION_ERROR', 'video_id is required.', 400);
    await db
      .update(reelyx_videos)
      .set(body.media_role === 'poster' ? { poster_key: body.key } : { storage_key: body.key })
      .where(eq(reelyx_videos.id, body.video_id));
  } else {
    if (!body.ticket_id) throw fail('VALIDATION_ERROR', 'ticket_id is required.', 400);
    await db.insert(support_attachments).values({
      ticket_id: body.ticket_id,
      message_id: body.message_id ?? null,
      storage_key: body.key,
      file_name: body.file_name ?? body.key.split('/').pop() ?? 'attachment',
      content_type: body.mime_type ?? null,
      byte_size: body.byte_size ?? null,
      uploaded_by: user.id,
    });
  }
  return c.json(ok({ saved: true }));
});

router.delete('/:key', async (c) => {
  const user = await requireAuth(c);
  const key = decodeURIComponent(c.req.param('key'));
  const prefix = ['avatars/', 'posts/', 'reelyx/', 'support/'].find((value) => key.startsWith(value));
  if (!prefix || !key.startsWith(`${prefix}${user.id}/`)) {
    throw fail('FORBIDDEN', 'You do not own this media key.', 403);
  }
  const postRows = await db
    .select({ id: post_media.id, author_id: posts.author_id })
    .from(post_media)
    .innerJoin(posts, eq(posts.id, post_media.post_id))
    .where(eq(post_media.storage_key, key))
    .limit(1);
  const attachmentRows = await db
    .select({ id: support_attachments.id, user_id: support_tickets.user_id })
    .from(support_attachments)
    .innerJoin(support_tickets, eq(support_tickets.id, support_attachments.ticket_id))
    .where(eq(support_attachments.storage_key, key))
    .limit(1);
  if (postRows[0] && postRows[0].author_id !== user.id) throw fail('FORBIDDEN', 'You do not own this media.', 403);
  if (attachmentRows[0] && attachmentRows[0].user_id !== user.id) throw fail('FORBIDDEN', 'You do not own this attachment.', 403);
  await deleteObject(key);
  if (postRows[0]) await db.delete(post_media).where(eq(post_media.id, postRows[0].id));
  if (attachmentRows[0]) await db.delete(support_attachments).where(eq(support_attachments.id, attachmentRows[0].id));
  await db.update(profiles).set({ avatar_url: null }).where(and(eq(profiles.id, user.id), eq(profiles.avatar_url, key)));
  return c.json(ok({ deleted: true }));
});

export default router;
