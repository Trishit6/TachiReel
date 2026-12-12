/**
 * Generates assets/sounds/ringtone.wav: a 4 second, 16 kHz mono loop for
 * incoming calls. Two short two-tone rings with a pause between them, so the
 * loop sounds like a phone rather than a continuous beep.
 *
 * Run: node scripts/generate-ringtone.mjs
 */
import { writeFileSync } from 'node:fs';

const SAMPLE_RATE = 16000;
const DURATION = 4;
const RING_1 = [0, 1.0];
const RING_2 = [1.6, 2.6];
const FADE = 0.02;
const AMPLITUDE = 0.42;

function sampleAt(seconds) {
  const inRing = (start, end) => seconds >= start && seconds < end;
  const active = inRing(...RING_1) || inRing(...RING_2);
  if (!active) return 0;
  const start = inRing(...RING_1) ? RING_1[0] : RING_2[0];
  const end = inRing(...RING_1) ? RING_1[1] : RING_2[1];
  const fadeIn = Math.min(1, (seconds - start) / FADE);
  const fadeOut = Math.min(1, (end - seconds) / FADE);
  const envelope = Math.min(fadeIn, fadeOut);
  const tone = Math.sin(2 * Math.PI * 440 * seconds) + Math.sin(2 * Math.PI * 480 * seconds);
  return (tone / 2) * AMPLITUDE * envelope;
}

const frames = SAMPLE_RATE * DURATION;
const data = Buffer.alloc(frames * 2);
for (let i = 0; i < frames; i += 1) {
  const value = Math.max(-1, Math.min(1, sampleAt(i / SAMPLE_RATE)));
  data.writeInt16LE(Math.round(value * 32767), i * 2);
}

const header = Buffer.alloc(44);
header.write('RIFF', 0);
header.writeUInt32LE(36 + data.length, 4);
header.write('WAVE', 8);
header.write('fmt ', 12);
header.writeUInt32LE(16, 16);
header.writeUInt16LE(1, 20);
header.writeUInt16LE(1, 22);
header.writeUInt32LE(SAMPLE_RATE, 24);
header.writeUInt32LE(SAMPLE_RATE * 2, 28);
header.writeUInt16LE(2, 32);
header.writeUInt16LE(16, 34);
header.write('data', 36);
header.writeUInt32LE(data.length, 40);

const target = new URL('../assets/sounds/ringtone.wav', import.meta.url);
writeFileSync(target, Buffer.concat([header, data]));
console.log(`wrote ${target.pathname} (${44 + data.length} bytes)`);
