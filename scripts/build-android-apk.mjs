#!/usr/bin/env node
/**
 * One-command Android release build for sideload testing.
 *
 * It refuses to build without the Express backend URL and the canonical app
 * origin, regenerates the native project only when missing, applies the Windows
 * long-path CMake setting, builds a release APK for arm64-v8a + armeabi-v7a,
 * then signs it with the release key from scripts/sign-apk.mjs.
 *
 * Usage:
 *   node scripts/build-android-apk.mjs --dry-run   # print the plan only
 *   node scripts/build-android-apk.mjs             # connected build (needs the API URL)
 *   node scripts/build-android-apk.mjs --no-probe  # connected build, skip network probes
 *   node scripts/build-android-apk.mjs --preview   # no backend; boots in Preview mode
 *   node scripts/build-android-apk.mjs --clean     # expo prebuild --clean first
 *
 * Requires JDK 17, Android SDK (platform-tools, platforms, build-tools, NDK),
 * CMake 3.31.6, and a fillable .env or exported EXPO_PUBLIC_* values.
 */

import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const androidDir = join(root, 'android');
const CMakeVersion = '3.31.6';
/**
 * Hosts that must be embedded in the JS bundle for the APK to reach the Express backend.
 * APP_URL is validated by the preflight check but may be tree-shaken out of the
 * bundle, so it is not part of the byte-level assertion.
 */
const PUBLIC_ENV = ['EXPO_PUBLIC_API_URL'];

function log(message = '') {
  process.stdout.write(`${message}\n`);
}

function fail(message) {
  process.stderr.write(`\nError: ${message}\n`);
  process.exit(1);
}

function quoteArg(value) {
  const text = String(value);
  return /[\s"]/g.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function run(command, args, options = {}) {
  const line = [command, ...args].map(quoteArg).join(' ');
  log(`\n$ ${line}`);
  const result = spawnSync(line, {
    cwd: options.cwd ?? root,
    env: { ...process.env, ...options.env },
    stdio: 'inherit',
    shell: true,
  });
  if (result.error) fail(`${command} could not start: ${result.error.message}`);
  if (result.status !== 0) fail(`${command} failed (exit ${result.status}).`);
}

function detectJavaHome() {
  if (process.env.JAVA_HOME && existsSync(join(process.env.JAVA_HOME, 'bin', 'java.exe'))) return process.env.JAVA_HOME;
  const base = 'C:/Program Files/Eclipse Adoptium';
  if (existsSync(base)) {
    for (const entry of readdirSync(base)) {
      if (/^jdk-17/i.test(entry) && existsSync(join(base, entry, 'bin', 'java.exe'))) return join(base, entry).replaceAll('\\', '/');
    }
  }
  return null;
}

function detectAndroidSdk() {
  for (const value of [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, 'C:/Android/sdk', join(process.env.LOCALAPPDATA ?? '', 'Android', 'Sdk')]) {
    if (value && existsSync(join(value, 'platform-tools'))) return value.replaceAll('\\', '/');
  }
  return null;
}

/** Reads a public variable from the shell or from `.env` (Expo loads `.env` at bundle time). */
function readPublicEnvValue(name) {
  const fromShell = process.env[name]?.trim();
  if (fromShell) return fromShell;
  const path = join(root, '.env');
  if (!existsSync(path)) return '';
  const line = readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .find((entry) => new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=`).test(entry));
  if (!line) return '';
  return line
    .slice(line.indexOf('=') + 1)
    .replace(/^["']|["']$/g, '')
    .trim();
}

function safeHost(value) {
  try {
    return new URL(value).host;
  } catch {
    return value;
  }
}

function ensureLongPathCmake() {
  const path = join(androidDir, 'gradle.properties');
  if (!existsSync(path)) fail('android/gradle.properties is missing. Run without --dry-run to regenerate the project.');
  const contents = readFileSync(path, 'utf8');
  if (contents.includes('android.cmakeVersion')) return;
  // Android SDK's bundled CMake 3.22/Ninja 1.10 fails on >260-char generated
  // C++ paths in New Architecture builds; 3.31.6 ships Ninja 1.12.
  appendFileSync(path, `\nandroid.cmakeVersion=${CMakeVersion}\n`);
  log(`Added android.cmakeVersion=${CMakeVersion} to android/gradle.properties`);
}

const BUNDLE_OUTPUTS = [
  join(androidDir, 'app', 'build', 'generated', 'assets', 'react', 'release', 'index.android.bundle'),
  join(androidDir, 'app', 'build', 'intermediates', 'assets', 'release', 'mergeReleaseAssets', 'index.android.bundle'),
];

/**
 * Expo's Gradle plugin does not declare `.env` as an input of
 * `createBundleReleaseJsAndAssets`, so Gradle happily reports UP-TO-DATE and
 * repackages the *previous* bundle after you edit `.env`. That silently ships
 * an APK with stale (or missing) backend URLs even though the preflight check
 * passed. Deleting the declared task outputs forces a real rebundle.
 */
function refreshJsBundle() {
  for (const path of BUNDLE_OUTPUTS) rmSync(path, { force: true });
}

/**
 * Proves the APK being signed really contains the configured backend: the
 * bundle Metro generated is read back and must contain every configured host.
 * A miss means the build would boot in Preview mode while looking connected.
 */
function verifyBundle(mode, expected) {
  const generated = BUNDLE_OUTPUTS[0];
  if (!existsSync(generated)) {
    fail(
      `${generated} was not regenerated. Run with --clean (expo prebuild --clean) or delete android/app/build and retry.`,
    );
  }
  const bundle = readFileSync(generated, 'latin1');
  const missing = expected.filter(({ host }) => !bundle.includes(host));
  if (missing.length > 0) {
    fail(
      `The generated JS bundle does not contain ${missing.map((entry) => `${entry.name} (${entry.host})`).join(', ')}.\n` +
        'The APK would boot in Preview mode despite passing the preflight check. ' +
        'Re-run with --clean and make sure the values are exported in the shell or in .env.',
    );
  }
  if (mode === 'preview' && expected.length > 0) {
    fail('Internal error: a preview build must not embed backend hosts.');
  }
  log(
    expected.length > 0
      ? `\nVerified bundle: ${expected.length} backend host(s) embedded (${expected.map((entry) => entry.host).join(', ')}).`
      : '\nVerified bundle: regenerated with no backend URLs (Preview mode).',
  );
}

function main() {
  const dryRun = process.argv.includes('--dry-run');
  const clean = process.argv.includes('--clean');
  const noProbe = process.argv.includes('--no-probe');
  // --skip-check is kept as an alias so old notes keep working, but both flags
  // now produce a clearly named Preview APK instead of a fake "connected" one.
  const preview = process.argv.includes('--preview') || process.argv.includes('--skip-check');

  const app = JSON.parse(readFileSync(join(root, 'app.json'), 'utf8')).expo;
  const version = app.version ?? '1.0.0';
  const versionCode = app.android?.versionCode ?? 1;
  const output = join(root, 'builds', `TachiReel-${version}-${preview ? 'preview' : 'connected'}.apk`);
  const built = join(androidDir, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');

  log(`TachiReel ${version} (versionCode ${versionCode}) → ${output}`);

  const configured = PUBLIC_ENV.map((name) => ({ name, value: readPublicEnvValue(name) })).filter(
    (entry) => entry.value,
  );
  const expected = configured.map(({ name, value }) => ({ name, host: safeHost(value) }));

  if (preview) {
    if (configured.length > 0) {
      fail(
        `--preview was given but ${configured.map((entry) => entry.name).join(', ')} is set. ` +
          'Unset it (or remove it from .env) to build a real Preview APK, or drop --preview to build a connected one.',
      );
    }
    log('\n⚠  Preview build: no backend URLs are configured.');
    log('   The app boots with an in-memory demo session; uploads, messages and admin do not reach the backend.');
    log('   This file is for UI review only — do not label it as a connected build.');
  } else {
    run(process.execPath, [
      join(root, 'scripts', 'check-public-env.mjs'),
      ...(dryRun || noProbe ? ['--no-probe'] : []),
    ]);
  }

  if (existsSync(output)) {
    fail(
      `${output} already exists. Delete or rename it first; a connected build must not overwrite a verified APK.`,
    );
  }

  const javaHome = detectJavaHome();
  const androidSdk = detectAndroidSdk();
  log(`\nJAVA_HOME    ${javaHome ?? '— not found —'}`);
  log(`ANDROID_HOME ${androidSdk ?? '— not found —'}`);
  if (!dryRun && (!javaHome || !androidSdk)) {
    fail('Set JAVA_HOME (JDK 17) and ANDROID_HOME (Android SDK) before building.');
  }
  const env = { ...(javaHome ? { JAVA_HOME: javaHome } : {}), ...(androidSdk ? { ANDROID_HOME: androidSdk, ANDROID_SDK_ROOT: androidSdk } : {}) };

  const needsPrebuild = clean || !existsSync(join(androidDir, 'app', 'build.gradle'));
  if (needsPrebuild) {
    const args = ['expo', 'prebuild', '--platform', 'android'];
    if (clean) args.push('--clean');
    if (dryRun) log(`\n$ npx ${args.join(' ')}`);
    else run(process.platform === 'win32' ? 'npx.cmd' : 'npx', args);
  }
  if (dryRun) log(`\n(ensure android.cmakeVersion=${CMakeVersion} in android/gradle.properties)`);
  else ensureLongPathCmake();

  const gradle = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
  const gradleArgs = [
    ':app:assembleRelease',
    '-PreactNativeArchitectures=arm64-v8a,armeabi-v7a',
    '--no-daemon',
    '--console=plain',
  ];
  if (dryRun) log(`\n$ ${gradle} ${gradleArgs.join(' ')}   (cwd android/)`);
  else {
    log('\nForcing a fresh JS bundle (Gradle ignores .env changes otherwise).');
    refreshJsBundle();
    run(gradle, gradleArgs, { cwd: androidDir, env });
    verifyBundle(preview ? 'preview' : 'connected', expected);
  }

  const signArgs = [join(root, 'scripts', 'sign-apk.mjs'), '--in', built, '--out', output];
  if (dryRun) {
    log(`\n$ node ${signArgs.join(' ')}`);
    log('\nDry run complete. Re-run without --dry-run to build.');
    return;
  }
  if (!existsSync(built)) fail(`Gradle reported success but ${built} is missing.`);
  run(process.execPath, signArgs, { env });
  log(`\n${preview ? 'Preview' : 'Connected'} release APK: ${output}`);
  if (preview) {
    log('Reminder: this APK boots in Preview mode and cannot reach the Express backend.');
  }
}

main();
