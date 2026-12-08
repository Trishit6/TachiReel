#!/usr/bin/env node
/**
 * Re-signs a built APK with the TachiReel release key and verifies the result.
 *
 * Expo's local `assembleRelease` on a fresh checkout signs with the debug
 * keystore. Sideload builds must not: Android trusts the signing certificate, so
 * every future update has to use the same key. This script keeps signing out of
 * the generated `android/` project (CNG regenerates it) and out of the repo.
 *
 * Usage:
 *   node scripts/sign-apk.mjs
 *   node scripts/sign-apk.mjs --in builds/TachiReel-1.0.0-release.apk \
 *                             --out builds/TachiReel-1.0.0-friends.apk [--force]
 *
 * Key material (never commit these):
 *   builds/signing/credentials.json  { alias, storePassword, keyPassword, keystore }
 * or env:
 *   ANDROID_KEYSTORE, ANDROID_KEY_ALIAS, ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_PASSWORD
 *
 * Android SDK: ANDROID_HOME / ANDROID_SDK_ROOT, else %LOCALAPPDATA%\Android\Sdk.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

function log(message = '') {
  process.stdout.write(`${message}\n`);
}

function fail(message) {
  process.stderr.write(`\nError: ${message}\n`);
  process.exit(1);
}

function parseArgs(argv) {
  const options = {};
  const flags = new Set();
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) continue;
    const [name, inline] = token.slice(2).split('=');
    if (inline !== undefined) options[name] = inline;
    else if (argv[index + 1] && !argv[index + 1].startsWith('--')) options[name] = argv[(index += 1)];
    else flags.add(name);
  }
  return { options, flags };
}

function quote(value) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

function run(command, args, label) {
  const result = spawnSync(`${quote(command)} ${args.map(quote).join(' ')}`, {
    shell: true,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error) fail(`${label} could not start: ${result.error.message}`);
  if (result.status !== 0) {
    fail(`${label} failed (exit ${result.status}).\n${result.stdout ?? ''}\n${result.stderr ?? ''}`);
  }
  return `${result.stdout ?? ''}${result.stderr ?? ''}`;
}

function findSdk() {
  for (const value of [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, join(process.env.LOCALAPPDATA ?? '', 'Android', 'Sdk')]) {
    if (value && existsSync(join(value, 'build-tools'))) return value;
  }
  return null;
}

function compareVersions(a, b) {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function findBuildTools() {
  const sdk = findSdk();
  if (!sdk) fail('Android SDK not found. Set ANDROID_HOME or install build-tools.');
  const versions = readdirSync(join(sdk, 'build-tools'))
    .filter((name) => /^\d/.test(name))
    .sort(compareVersions)
    .reverse();
  for (const version of versions) {
    const dir = join(sdk, 'build-tools', version);
    const apksigner = join(dir, process.platform === 'win32' ? 'apksigner.bat' : 'apksigner');
    const zipalign = join(dir, process.platform === 'win32' ? 'zipalign.exe' : 'zipalign');
    if (existsSync(apksigner) && existsSync(zipalign)) return { apksigner, zipalign, version };
  }
  fail('No build-tools installation with apksigner and zipalign was found.');
}

function loadSigningConfig() {
  const envConfig = {
    keystore: process.env.ANDROID_KEYSTORE,
    alias: process.env.ANDROID_KEY_ALIAS,
    storePassword: process.env.ANDROID_KEYSTORE_PASSWORD,
    keyPassword: process.env.ANDROID_KEY_PASSWORD,
  };
  const credentialsPath = join(root, 'builds/signing/credentials.json');
  let fileConfig = null;
  if (existsSync(credentialsPath)) {
    try {
      fileConfig = JSON.parse(readFileSync(credentialsPath, 'utf8'));
    } catch (error) {
      fail(`Could not parse ${credentialsPath}: ${error.message}`);
    }
  }
  const config = {
    keystore: envConfig.keystore ?? (fileConfig?.keystore ? join(root, 'builds/signing', fileConfig.keystore) : null),
    alias: envConfig.alias ?? fileConfig?.alias ?? null,
    storePassword: envConfig.storePassword ?? fileConfig?.storePassword ?? null,
    keyPassword: envConfig.keyPassword ?? fileConfig?.keyPassword ?? fileConfig?.storePassword ?? null,
  };
  const missing = ['keystore', 'alias', 'storePassword'].filter((key) => !config[key]);
  if (missing.length > 0) {
    fail(
      `Missing signing configuration: ${missing.join(', ')}.\n` +
        'Create builds/signing/credentials.json (see scripts/sign-apk.mjs) or set ANDROID_KEYSTORE, ' +
        'ANDROID_KEY_ALIAS and ANDROID_KEYSTORE_PASSWORD.',
    );
  }
  if (!existsSync(config.keystore)) fail(`Keystore not found: ${config.keystore}`);
  return config;
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function main() {
  const { options, flags } = parseArgs(process.argv.slice(2));
  const input = resolve(root, options.in ?? 'builds/TachiReel-1.0.0-release.apk');
  const output = resolve(root, options.out ?? 'builds/TachiReel-1.0.0-friends.apk');

  if (!existsSync(input)) fail(`Input APK not found: ${input}`);
  if (existsSync(output) && !flags.has('force')) {
    fail(`Refusing to overwrite ${output}. Pass --force once the existing build is no longer needed.`);
  }
  if (input === output) fail('Input and output must differ; the unsigned build is preserved.');

  const tools = findBuildTools();
  const config = loadSigningConfig();
  const aligned = `${output}.aligned.tmp`;

  log(`Input      ${input}`);
  log(`Output     ${output}`);
  log(`Build-tools ${tools.version}`);
  log(`Keystore   ${config.keystore} (alias ${config.alias})`);

  try {
    log('\nAligning…');
    run(tools.zipalign, ['-p', '-f', '4', input, aligned], 'zipalign');

    log('Signing…');
    run(
      tools.apksigner,
      [
        'sign',
        '--ks', config.keystore,
        '--ks-key-alias', config.alias,
        '--ks-pass', `pass:${config.storePassword}`,
        '--key-pass', `pass:${config.keyPassword}`,
        '--out', output,
        aligned,
      ],
      'apksigner sign',
    );
  } finally {
    rmSync(aligned, { force: true });
  }

  log('Verifying…');
  const verify = run(tools.apksigner, ['verify', '--verbose', '--print-certs', output], 'apksigner verify');
  log('');
  log(verify.trim());

  const digest = sha256(output);
  log('');
  log(`SHA-256    ${digest}`);
  log(`Signed APK ready: ${output}`);
  log('Keep builds/signing/ backed up: updates must use the same key, or testers must uninstall.');
}

main();
