import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { getSessionUser } from '../auth';
import { fail, ok, type AppEnv } from '../http';
import { subscribe, type StreamEvent } from '../services/events';

const router = new Hono<AppEnv>();

router.get('/', async (c) => {
  const user = await getSessionUser(c.req.raw);
  if (!user) throw fail('UNAUTHORIZED', 'Sign in is required.', 401);

  return streamSSE(
    c,
    async (stream) => {
      const queue: StreamEvent[] = [];
      let wake: (() => void) | null = null;
      const unsubscribe = subscribe(user.id, (event) => {
        queue.push(event);
        wake?.();
        wake = null;
      });
      const heartbeat = setInterval(() => {
        queue.push({
          id: crypto.randomUUID(),
          type: 'heartbeat',
          created_at: new Date().toISOString(),
          data: {},
        });
        wake?.();
        wake = null;
      }, 15_000);

      stream.onAbort(() => {
        clearInterval(heartbeat);
        unsubscribe();
        wake?.();
        wake = null;
      });

      await stream.writeSSE({ event: 'ready', data: JSON.stringify(ok({ user_id: user.id })) });
      while (!stream.aborted && !stream.closed) {
        while (queue.length > 0 && !stream.aborted) {
          const event = queue.shift()!;
          await stream.writeSSE({
            id: event.id,
            event: event.type,
            data: JSON.stringify(ok(event)),
          });
        }
        if (stream.aborted || stream.closed) break;
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            wake = null;
            resolve();
          }, 30_000);
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      }
      clearInterval(heartbeat);
      unsubscribe();
    },
    (error) => {
      console.error(JSON.stringify({ level: 'error', context: 'sse', name: error.name }));
    },
  );
});

export default router;
