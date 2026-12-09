import test from 'node:test';
import assert from 'node:assert/strict';
import { installWebCrypto, MAX_RANDOM_BYTES, randomUUIDFrom } from '../src/lib/web-crypto.ts';

function countingSource(start = 0) {
  let next = start;
  return (byteCount: number) => {
    const bytes = new Uint8Array(byteCount);
    for (let i = 0; i < byteCount; i += 1) bytes[i] = (next + i) & 0xff;
    next += byteCount;
    return bytes;
  };
}

test('installs getRandomValues and a v4 randomUUID on an empty global', () => {
  const target: { crypto?: any } = {};
  installWebCrypto(target, countingSource());

  assert.equal(typeof target.crypto.getRandomValues, 'function');
  const filled = target.crypto.getRandomValues(new Uint8Array(4));
  assert.deepEqual([...filled], [0, 1, 2, 3]);

  const id = target.crypto.randomUUID();
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(target.crypto.randomUUID(), id);
});

test('randomUUIDFrom sets the version and variant bits', () => {
  const id = randomUUIDFrom(() => new Uint8Array(16).fill(0xff));
  assert.equal(id, 'ffffffff-ffff-4fff-bfff-ffffffffffff');
  assert.throws(() => randomUUIDFrom(() => new Uint8Array(15)), TypeError);
});

test('getRandomValues fills typed arrays in place and respects views', () => {
  const target: { crypto?: any } = {};
  installWebCrypto(target, countingSource());

  const words = target.crypto.getRandomValues(new Uint16Array(2));
  assert.ok(words instanceof Uint16Array);
  assert.equal(words.buffer.byteLength, 4);

  const buffer = new Uint8Array(8).fill(9);
  const view = new Uint8Array(buffer.buffer, 2, 4);
  const scoped: { crypto?: any } = {};
  installWebCrypto(scoped, countingSource());
  const returned = scoped.crypto.getRandomValues(view);
  assert.equal(returned, view);
  assert.deepEqual([...buffer], [9, 9, 0, 1, 2, 3, 9, 9]);
});

test('getRandomValues rejects DataView and oversized requests', () => {
  const target: { crypto?: any } = {};
  installWebCrypto(target, countingSource());
  assert.throws(() => target.crypto.getRandomValues(new DataView(new ArrayBuffer(4))), TypeError);
  assert.throws(
    () => target.crypto.getRandomValues(new Uint8Array(MAX_RANDOM_BYTES + 1)),
    RangeError,
  );
});

test('keeps an existing host Crypto object, including subtle', () => {
  const subtle = { digest: () => undefined };
  const existing = {
    subtle,
    getRandomValues: (array: Uint8Array) => array,
  };
  const target: { crypto?: any } = { crypto: existing };
  installWebCrypto(target, countingSource());

  assert.equal(target.crypto, existing);
  assert.equal(target.crypto.subtle, subtle);
  assert.equal(target.crypto.getRandomValues(new Uint8Array(2)).length, 2);
  assert.equal(typeof target.crypto.randomUUID, 'function');
});

test('is idempotent and leaves a complete crypto untouched', () => {
  const target: { crypto?: any } = {};
  installWebCrypto(target, countingSource());
  const first = target.crypto;
  const second = target.crypto.randomUUID;
  installWebCrypto(target, countingSource(100));
  assert.equal(target.crypto, first);
  assert.equal(target.crypto.randomUUID, second);
});
