import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const BASE = 'http://localhost:8081';
const EMAIL = process.env.E2E_EMAIL || 'tachiqa+clerk_test@example.com';
const PASSWORD = 'TachiReelProbe!2026';
const USERNAME = process.env.E2E_USERNAME || `qa_probe_${Date.now().toString(36).slice(-6)}`;
const SHOTS = '.e2e/shots';
mkdirSync(SHOTS, { recursive: true });

const log = (...a) => console.log('[e2e]', ...a);
const shot = async (page, name) => {
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false });
  log('screenshot', name);
};

const text = async (page) => (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 4000);

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text().slice(0, 400));
});
page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)));

try {
  log('opening', `${BASE}/auth`, '(first web bundle can take a while)');
  await page.goto(`${BASE}/auth`, { waitUntil: 'domcontentloaded', timeout: 300000 });
  await page.getByRole('heading', { name: 'Welcome back.' }).waitFor({ timeout: 300000 });
  await shot(page, '01-login');

  log('switching to Create account');
  await page.getByRole('tab', { name: 'Create account' }).click();
  await page.getByRole('heading', { name: 'Create your account.' }).waitFor({ timeout: 20000 });

  log('filling signup form');
  await page.getByLabel('Email', { exact: true }).fill(EMAIL);
  await page.getByLabel('Full name', { exact: true }).fill('QA Probe');
  await page.getByLabel('Username', { exact: true }).fill(USERNAME);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Date of birth', { exact: true }).fill('1995-05-05');
  await page.waitForTimeout(1500);
  const availability = await text(page);
  log('availability text present:', /available|taken|Checking/i.test(availability));
  await shot(page, '02-signup-filled');

  log('submitting Create account');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();

  await page.getByRole('heading', { name: 'Verify your email.' }).waitFor({ timeout: 60000 });
  log('code step reached');
  await shot(page, '03-code-step');

  log('entering test code 424242');
  await page.getByLabel('Code', { exact: true }).fill('424242');
  await page.getByRole('button', { name: 'Verify email', exact: true }).click();

  await page.waitForURL((url) => !url.pathname.startsWith('/auth'), { timeout: 90000 });
  await page.waitForTimeout(2500);
  const afterSignup = await text(page);
  log('post-signup url:', page.url());
  log('welcome toast seen:', afterSignup.includes('Welcome to TachiReel!'));
  log('post-signup excerpt:', afterSignup.slice(0, 260));
  await shot(page, '04-after-signup');

  log('opening account menu and logging out');
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Log out' }).click();
  await page.getByRole('heading', { name: 'Welcome back.' }).waitFor({ timeout: 45000 });
  await page.waitForTimeout(1200);
  const afterLogout = await text(page);
  log('logout toast seen:', afterLogout.includes('You have been signed out.'));
  await shot(page, '05-after-logout');

  log('logging back in');
  await page.getByLabel('Email', { exact: true }).fill(EMAIL);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/auth'), { timeout: 90000 });
  await page.waitForTimeout(2500);
  const afterLogin = await text(page);
  log('post-login url:', page.url());
  log('signin toast seen:', afterLogin.includes("You're signed in!"));
  log('post-login excerpt:', afterLogin.slice(0, 260));
  await shot(page, '06-after-login');

  log('USERNAME_USED=' + USERNAME);
  log('EMAIL_USED=' + EMAIL);
  log('console errors:', errors.length ? errors.slice(0, 8) : 'none');
} catch (error) {
  log('FAILED:', String(error).slice(0, 900));
  await shot(page, '99-failure').catch(() => {});
  log('page text:', (await text(page).catch(() => '')).slice(0, 800));
  log('console errors:', errors.slice(0, 12));
  process.exitCode = 1;
} finally {
  await browser.close();
}
