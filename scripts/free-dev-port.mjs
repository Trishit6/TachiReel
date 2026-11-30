/**
 * Stops a stale Expo/Metro dev server before starting a new one.
 *
 * On Windows, interrupting `expo start` can leave its child Metro process
 * holding port 8081, so the next `npm start` fails with EADDRINUSE. This
 * preflight only kills processes that answer Metro's `/status` endpoint, so an
 * unrelated service on 8081 is reported instead of being terminated.
 */
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';

const PORT = Number(process.env.EXPO_DEV_PORT || 8081);

function isPortBusy() {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', (error) => resolve(error.code === 'EADDRINUSE'));
    server.once('listening', () => server.close(() => resolve(false)));
    server.listen(PORT, '::');
  });
}

function isMetroServer() {
  return new Promise((resolve) => {
    const request = http.get(
      { host: '127.0.0.1', port: PORT, path: '/status', timeout: 1500 },
      (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          body += chunk;
        });
        response.on('end', () => resolve(body.includes('packager-status:running')));
      },
    );
    request.on('error', () => resolve(false));
    request.on('timeout', () => {
      request.destroy();
      resolve(false);
    });
  });
}

function listenerPids() {
  if (process.platform !== 'win32') {
    try {
      return execFileSync('lsof', ['-ti', `tcp:${PORT}`, '-sTCP:LISTEN'], { encoding: 'utf8' })
        .split(/\s+/)
        .filter(Boolean);
    } catch {
      return [];
    }
  }

  const netstat = execFileSync('netstat', ['-ano', '-p', 'tcp'], { encoding: 'utf8' });
  const pids = new Set();
  for (const line of netstat.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 5 || parts[3] !== 'LISTENING') continue;
    if (!parts[1].endsWith(`:${PORT}`)) continue;
    pids.add(parts[4]);
  }
  return [...pids];
}

function processCommandLine(pid) {
  try {
    if (process.platform === 'win32') {
      const script = `(Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}").CommandLine`;
      return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' }).trim();
    }
    return execFileSync('ps', ['-p', pid, '-o', 'command='], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

function isProjectExpoProcess(pid) {
  const command = processCommandLine(pid).replace(/\\/g, '/').toLowerCase();
  if (!command) return false;
  const root = process.cwd().replace(/\\/g, '/').toLowerCase();
  return command.includes(root) && command.includes('expo') && command.includes('start');
}

function stopListeners(pids) {
  for (const pid of pids) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      if (process.platform === 'win32') {
        execFileSync('taskkill', ['/PID', pid, '/T', '/F'], { stdio: 'ignore' });
      } else {
        process.kill(Number(pid), 'SIGKILL');
      }
      console.log(`free-dev-port: stopped stale Metro process ${pid} on port ${PORT}.`);
    } catch {
      // It may already have exited.
    }
  }
}

async function waitUntilFree(attempts = 20) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (!(await isPortBusy())) return true;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

if (await isPortBusy()) {
  const pids = listenerPids();
  const projectExpoPids = pids.filter(isProjectExpoProcess);
  if (projectExpoPids.length > 0) {
    stopListeners(projectExpoPids);
    if (!(await waitUntilFree())) {
      console.error(`free-dev-port: port ${PORT} is still busy after stopping Expo.`);
      process.exit(1);
    }
  } else if (await isMetroServer()) {
    stopListeners(pids);
    if (!(await waitUntilFree())) {
      console.error(`free-dev-port: port ${PORT} is still busy after stopping Metro.`);
      process.exit(1);
    }
  } else {
    console.error(
      `free-dev-port: port ${PORT} is used by another program (not Metro). Stop it or start Expo with a different port.`,
    );
    process.exit(1);
  }
}
