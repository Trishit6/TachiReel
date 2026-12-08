#!/usr/bin/env node
/**
 * One-command Android release build for sideload testing.
 *
 * It refuses to build without the four public backend URLs, regenerates the
 * native project only when missing, applies the Windows long-path CMake
 * setting, builds a release APK for arm64-v8a + armeabi-v7a, then signs it
 * with the release key from scripts/sign-apk.mjs.
 *
 * Usage:
 *   node scripts/build-android-apk.mjs --dry-run   # print the plan only
 *   node scripts/build-android-apk.mjs             # build + sign
 *   node scripts/build-android-apk.mjs --clean     # expo prebuild --clean first
 *   node scripts/build-android-apk.mjs --skip-check  # NOT for distribution
 *
 * Requires JDK 17, Android SDK (platform-tools, platforms, build-tools, NDK),
 * CMake 3.31.6, and a fillable .env or exported EXPO_PUBLIC_* values.
 */

import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const androidDir = join(root, 'android');
const CMakeVersion = '3.31.6';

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

function main() {
  const dryRun = process.argv.includes('--dry-run');
  const clean = process.argv.includes('--clean');
  const skipCheck = process.argv.includes('--skip-check');

  const app = JSON.parse(readFileSync(join(root, 'app.json'), 'utf8')).expo;
  const version = app.version ?? '1.0.0';
  const versionCode = app.android?.versionCode ?? 1;
  const output = join(root, 'builds', `TachiReel-${version}-connected.apk`);
  const built = join(androidDir, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');

  log(`TachiReel ${version} (versionCode ${versionCode}) → ${output}`);

  if (!skipCheck) {
    run(process.execPath, [join(root, 'scripts', 'check-public-env.mjs'), ...(dryRun ? ['--no-probe'] : [])]);
  } else {
    log('\n⚠  --skip-check given. A build without the four URLs boots in Preview mode.');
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
  else run(gradle, gradleArgs, { cwd: androidDir, env });

  const signArgs = [join(root, 'scripts', 'sign-apk.mjs'), '--in', built, '--out', output];
  if (dryRun) {
    log(`\n$ node ${signArgs.join(' ')}`);
    log('\nDry run complete. Re-run without --dry-run to build.');
    return;
  }
  if (!existsSync(built)) fail(`Gradle reported success but ${built} is missing.`);
  run(process.execPath, signArgs);
  log(`\nConnected release APK: ${output}`);
}

main();
