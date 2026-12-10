import test from 'node:test';
import assert from 'node:assert/strict';
import { getPasswordStrength, isValidDateOfBirth } from '../src/lib/signup-validation.ts';

test('date of birth validation rejects malformed, impossible and future dates', () => {
  const today = new Date(2024, 5, 15, 12);
  assert.equal(isValidDateOfBirth('2024-02-29', today), true);
  assert.equal(isValidDateOfBirth('2023-02-29', today), false);
  assert.equal(isValidDateOfBirth('2024-06-16', today), false);
  assert.equal(isValidDateOfBirth('06/15/2000', today), false);
});

test('password strength reflects the 8-character minimum and complexity', () => {
  assert.deepEqual(getPasswordStrength('1234567'), { score: 0, label: 'Too short' });
  assert.deepEqual(getPasswordStrength('password'), { score: 1, label: 'Weak' });
  assert.deepEqual(getPasswordStrength('LongerPass123!'), { score: 3, label: 'Good' });
  assert.deepEqual(getPasswordStrength('LongerPassword123!'), { score: 4, label: 'Strong' });
});
