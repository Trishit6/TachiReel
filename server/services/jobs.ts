import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, pool } from '../db/client';
import {
  announcements,
  background_jobs,
  notification_deliveries,
  notification_preferences,
  notifications,
  reelyx_videos,
  system_events,
  users,
} from '../db/schema';
import { isProduction } from './env';
import { publish } from './events';
import { sendMail } from './mail';
import { deleteObject } from './storage';

export const JOB_TYPES = [
  'email_verification',
  'password_reset',
  'notification_delivery',
  'media_cleanup',
  'scheduled_announcement',
  'video_processing',
] as const;

export type JobType = (typeof JOB_TYPES)[number];

const claimedJobSchema = z.object({
  id: z.string().uuid(),
  job_type: z.enum(JOB_TYPES),
  payload: z.unknown(),
  attempts: z.number().int().nonnegative(),
});

const mailJobSchema = z.object({
  to: z.email(),
  subject: z.string().min(1).max(200),
  text: z.string().min(1),
  user_id: z.string().uuid().optional(),
});

const deliveryJobSchema = z.object({ delivery_id: z.string().uuid() });

const cleanupJobSchema = z.object({ keys: z.array(z.string().min(1)).min(1).max(200) });

const announcementJobSchema = z.object({ announcement_id: z.string().uuid() });

const videoJobSchema = z.object({ video_id: z.string().uuid() });

export async function enqueueJob(
  jobType: JobType,
  payload: Record<string, unknown>,
  runAt: Date = new Date(),
): Promise<string> {
  const result = await db
    .insert(background_jobs)
    .values({ job_type: jobType, payload, run_at: runAt, status: 'queued' })
    .returning({ id: background_jobs.id });
  return result[0]?.id ?? '';
}

async function claimJobs(limit: number): Promise<z.output<typeof claimedJobSchema>[]> {
  const result = await pool.query<{
    id: string;
    job_type: string;
    payload: unknown;
    attempts: number;
  }>(
    `UPDATE background_jobs
        SET status = 'running', locked_at = NOW(), locked_by = $1, attempts = attempts + 1
      WHERE id IN (
        SELECT id FROM background_jobs
         WHERE status IN ('pending', 'queued') AND run_at <= NOW()
         ORDER BY run_at ASC
         LIMIT $2
         FOR UPDATE SKIP LOCKED
      )
      RETURNING id, job_type, payload, attempts`,
    [`worker-${randomUUID()}`, limit],
  );
  return claimedJobSchema.array().parse(result.rows);
}

async function completeJob(id: string): Promise<void> {
  await db
    .update(background_jobs)
    .set({ status: 'completed', completed_at: new Date(), locked_at: null, locked_by: null, last_error: null })
    .where(eq(background_jobs.id, id));
}

async function retryJob(id: string, attempts: number, error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message.slice(0, 500) : 'Unknown job failure';
  if (attempts >= 5) {
    await db
      .update(background_jobs)
      .set({ status: 'failed', last_error: message, locked_at: null, locked_by: null })
      .where(eq(background_jobs.id, id));
    return;
  }
  const delaySeconds = Math.min(60, 5 * 2 ** Math.max(0, attempts - 1));
  await db
    .update(background_jobs)
    .set({
      status: 'pending',
      run_at: new Date(Date.now() + delaySeconds * 1000),
      last_error: message,
      locked_at: null,
      locked_by: null,
    })
    .where(eq(background_jobs.id, id));
}

async function handleMailJob(payload: unknown): Promise<void> {
  const input = mailJobSchema.parse(payload);
  await sendMail({ to: input.to, subject: input.subject, text: input.text });
}

async function handleDeliveryJob(payload: unknown): Promise<void> {
  const input = deliveryJobSchema.parse(payload);
  const rows = await db
    .select({
      delivery_id: notification_deliveries.id,
      channel: notification_deliveries.channel,
      user_id: notification_deliveries.user_id,
      title: notifications.title,
      body: notifications.body,
      email: users.email,
    })
    .from(notification_deliveries)
    .innerJoin(notifications, eq(notification_deliveries.notification_id, notifications.id))
    .innerJoin(users, eq(notification_deliveries.user_id, users.id))
    .where(eq(notification_deliveries.id, input.delivery_id))
    .limit(1);
  const delivery = rows[0];
  if (!delivery) return;
  const prefs = await db
    .select({ channels: notification_preferences.channels })
    .from(notification_preferences)
    .where(eq(notification_preferences.user_id, delivery.user_id))
    .limit(1);

  if (delivery.channel === 'email') {
    const channels = prefs[0]?.channels;
    const emailEnabled =
      typeof channels === 'object' && channels !== null && !Array.isArray(channels)
        ? (channels as Record<string, unknown>).email !== false
        : true;
    if (!emailEnabled) {
      await db
        .update(notification_deliveries)
        .set({ status: 'skipped' })
        .where(eq(notification_deliveries.id, delivery.delivery_id));
      return;
    }
    await sendMail({
      to: delivery.email,
      subject: delivery.title,
      text: delivery.body ?? delivery.title,
    });
  } else if (delivery.channel === 'in_app' || delivery.channel === 'push') {
    publish(delivery.user_id, 'notification', {
      delivery_id: delivery.delivery_id,
      title: delivery.title,
      body: delivery.body,
    });
  } else {
    await db
      .update(notification_deliveries)
      .set({ status: 'skipped' })
      .where(eq(notification_deliveries.id, delivery.delivery_id));
    return;
  }

  await db
    .update(notification_deliveries)
    .set({ status: 'sent', delivered_at: new Date() })
    .where(eq(notification_deliveries.id, delivery.delivery_id));
}

async function handleCleanupJob(payload: unknown): Promise<void> {
  const input = cleanupJobSchema.parse(payload);
  for (const key of input.keys) await deleteObject(key);
  await db.insert(system_events).values({
    event_type: 'media_cleanup',
    severity: 'info',
    message: `Removed ${input.keys.length} media object(s).`,
    metadata: { count: input.keys.length },
  });
}

async function handleAnnouncementJob(payload: unknown): Promise<void> {
  const input = announcementJobSchema.parse(payload);
  const rows = await db
    .select()
    .from(announcements)
    .where(eq(announcements.id, input.announcement_id))
    .limit(1);
  const announcement = rows[0];
  if (!announcement || announcement.status === 'sent') return;

  const audience =
    typeof announcement.audience === 'object' && announcement.audience !== null
      ? (announcement.audience as Record<string, unknown>)
      : {};
  const explicitIds = Array.isArray(audience.user_ids)
    ? audience.user_ids.filter((value): value is string => typeof value === 'string')
    : [];
  const recipients = audience.all === true
    ? (await db.select({ id: users.id }).from(users).where(sql`${users.deleted_at} IS NULL`)).map(
        (row) => row.id,
      )
    : explicitIds;

  for (const userId of recipients) {
    const inserted = await db
      .insert(notifications)
      .values({
        user_id: userId,
        type: 'announcement',
        title: announcement.title,
        body: announcement.body,
        data: { announcement_id: announcement.id },
      })
      .returning({ id: notifications.id });
    for (const channel of ['in_app', 'email']) {
      const delivery = await db
        .insert(notification_deliveries)
        .values({
          notification_id: inserted[0]!.id,
          user_id: userId,
          channel,
          status: 'pending',
        })
        .returning({ id: notification_deliveries.id });
      await enqueueJob('notification_delivery', { delivery_id: delivery[0]!.id });
    }
  }

  await db
    .update(announcements)
    .set({ status: 'sent', sent_at: new Date() })
    .where(eq(announcements.id, announcement.id));
}

async function handleVideoJob(payload: unknown): Promise<void> {
  const input = videoJobSchema.parse(payload);
  const rows = await db
    .select({ id: reelyx_videos.id })
    .from(reelyx_videos)
    .where(eq(reelyx_videos.id, input.video_id))
    .limit(1);
  if (!rows[0]) return;
  await db.insert(system_events).values({
    event_type: 'video_processing',
    severity: 'info',
    message: 'Video processing worker tick recorded; no transcoding provider is configured.',
    metadata: { video_id: input.video_id },
  });
}

async function handleJob(job: z.output<typeof claimedJobSchema>): Promise<void> {
  switch (job.job_type) {
    case 'email_verification':
    case 'password_reset':
      await handleMailJob(job.payload);
      return;
    case 'notification_delivery':
      await handleDeliveryJob(job.payload);
      return;
    case 'media_cleanup':
      await handleCleanupJob(job.payload);
      return;
    case 'scheduled_announcement':
      await handleAnnouncementJob(job.payload);
      return;
    case 'video_processing':
      await handleVideoJob(job.payload);
      return;
  }
}

export async function runDueJobs(limit = 20): Promise<{ processed: number; failed: number }> {
  if (isProduction() && !process.env.DATABASE_URL) return { processed: 0, failed: 0 };
  const jobs = await claimJobs(Math.min(50, Math.max(1, limit)));
  let failed = 0;
  for (const job of jobs) {
    try {
      await handleJob(job);
      await completeJob(job.id);
    } catch (error) {
      failed += 1;
      await retryJob(job.id, job.attempts, error);
    }
  }
  return { processed: jobs.length, failed };
}
