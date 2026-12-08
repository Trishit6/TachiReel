import { closeDb } from './db/client';
import { runDueJobs } from './services/jobs';

const INTERVAL_MS = 5_000;
let running = false;
let shuttingDown = false;

async function tick(): Promise<void> {
  if (running || shuttingDown) return;
  running = true;
  try {
    const result = await runDueJobs();
    if (result.processed > 0) {
      console.log(JSON.stringify({ level: 'info', worker: true, ...result }));
    }
  } catch (error) {
    console.error(
      JSON.stringify({
        level: 'error',
        worker: true,
        name: error instanceof Error ? error.name : 'UnknownError',
      }),
    );
  } finally {
    running = false;
  }
}

const timer = setInterval(() => void tick(), INTERVAL_MS);
timer.unref();

function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(JSON.stringify({ level: 'info', message: 'Worker shutting down', signal }));
  clearInterval(timer);
  void closeDb().then(() => process.exit(0));
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

void tick();
