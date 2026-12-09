/**
 * TachiReel web origin — a Neon Function.
 *
 * The Android app sends `Origin: <EXPO_PUBLIC_APP_URL>` on every Neon Auth
 * request, and Neon Auth rejects origins that are not on the branch's trusted
 * domain list. Native apps have no real web origin, so this tiny function gives
 * the project a stable, public https origin that:
 *
 *   * answers the release preflight (`GET /`) with a real page,
 *   * forwards auth email links (`/reset-password`, `/verify-email`) into the
 *     app's `looply://` deep links, because the reset screen reads the token
 *     from the URL, and
 *   * exposes `/health` for uptime checks.
 *
 * It deliberately serves no user data and needs no database.
 */

const APP_NAME = 'TachiReel';
const APP_SCHEME = 'looply';

const DEEP_LINK_PATHS = new Map([
  ['/reset-password', 'reset-password'],
  ['/reset', 'reset-password'],
  ['/verify-email', 'reset-password'],
]);

const HTML_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'public, max-age=300',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
  'content-security-policy':
    "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function page(title: string, body: string, status = 200): Response {
  return new Response(
    `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)}</title>
<link rel="icon" href="data:,">
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: grid; place-items: center;
    padding: 24px; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
    background: #0f1014; color: #f4f4f6; line-height: 1.55;
  }
  main { width: 100%; max-width: 34rem; }
  .card { background: #17181d; border: 1px solid #2a2c34; border-radius: 20px; padding: 32px; }
  h1 { margin: 0 0 4px; font-size: 1.9rem; letter-spacing: -0.02em; }
  p { margin: 0 0 14px; color: #c8c9d1; }
  .tag { display: inline-block; margin-bottom: 18px; padding: 4px 10px; border-radius: 999px;
    background: #23252d; color: #9fd2ff; font-size: 0.78rem; letter-spacing: 0.08em; text-transform: uppercase; }
  a.button { display: inline-block; margin-top: 8px; padding: 12px 18px; border-radius: 12px;
    background: #5b8cff; color: #08090c; font-weight: 650; text-decoration: none; }
  ul { margin: 14px 0 0; padding-left: 1.1rem; color: #b9bac4; font-size: 0.94rem; }
  li { margin-bottom: 6px; }
  small { display: block; margin-top: 18px; color: #7c7e8a; font-size: 0.82rem; }
</style>
</head>
<body><main><div class="card">${body}</div></main></body>
</html>`,
    { status, headers: HTML_HEADERS },
  );
}

function landing(): Response {
  return page(
    `${APP_NAME} — friends testing`,
    `<span class="tag">Android · friends testing</span>
<h1>${APP_NAME}</h1>
<p>${APP_NAME} is a photo and short-video social app. This site is the app's public
origin; the app itself is distributed as a signed Android APK.</p>
<a class="button" href="${APP_SCHEME}://">Open ${APP_NAME}</a>
<ul>
  <li>Reelyx is the short-video feed.</li>
  <li>New posts stay hidden until a reviewer marks them safe.</li>
  <li>Media is served through short-lived signed links; nothing here is public.</li>
</ul>
<small>Nothing on this page is user content, and no account data is served here.</small>`,
  );
}

function notFound(): Response {
  return page(
    `${APP_NAME} — not found`,
    `<span class="tag">404</span>
<h1>Page not found</h1>
<p>This origin only answers the ${APP_NAME} landing page and auth email links.</p>
<a class="button" href="/">Back to ${APP_NAME}</a>`,
    404,
  );
}

function deepLinkBridge(path: string, target: string, url: URL): Response {
  const query = url.searchParams.toString();
  const forwarded = `${APP_SCHEME}://${target}${query ? `?${query}` : ''}`;
  const safeForwarded = escapeHtml(forwarded);
  return page(
    `${APP_NAME} — continue in the app`,
    `<span class="tag">Open the app</span>
<h1>Continue in ${APP_NAME}</h1>
<p>If the app does not open by itself, tap the button below. The link carries the
one-time token from your email; it is not stored on this server.</p>
<a class="button" href="${safeForwarded}">Open ${APP_NAME}</a>
<small>Path: ${escapeHtml(path)}</small>
<script>location.replace(${JSON.stringify(forwarded)});</script>`,
  );
}

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: { allow: 'GET, HEAD, OPTIONS', 'access-control-allow-origin': '*' },
      });
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(JSON.stringify({ error: 'Method not allowed' }), {
        status: 405,
        headers: { allow: 'GET, HEAD, OPTIONS', 'content-type': 'application/json' },
      });
    }

    if (url.pathname === '/health') {
      return new Response(JSON.stringify({ ok: true, app: APP_NAME }), {
        status: 200,
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      });
    }

    const target = DEEP_LINK_PATHS.get(url.pathname.replace(/\/+$/, '') || '/');
    if (target) return deepLinkBridge(url.pathname, target, url);
    if (url.pathname === '/' || url.pathname === '/index.html') return landing();
    return notFound();
  },
};
