import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const sourceRoot = fileURLToPath(new URL('../src/', import.meta.url));

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(path) : [path];
  });
}

test('frontend contains no legacy Convex createUploadUrl calls', () => {
  const matches = sourceFiles(sourceRoot).filter((path) =>
    /\bcreateUploadUrl\b/.test(readFileSync(path, 'utf8')),
  );
  assert.deepEqual(matches, [], `Legacy createUploadUrl found in: ${matches.join(', ')}`);
});
