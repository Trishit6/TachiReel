import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateUsernameSuggestions,
  isReservedUsername,
  isValidUsername,
  normalizeUsername,
  usernameProblem,
} from '../src/lib/username.ts';

test('normalizeUsername trims and lowercases', () => {
  assert.equal(normalizeUsername('  Trishit.K  '), 'trishit.k');
});

test('username validation rejects bad shapes and reserved names', () => {
  assert.equal(isValidUsername('trishit.k'), true);
  assert.equal(isValidUsername('ab'), false);
  assert.equal(isValidUsername('.trishit'), false);
  assert.equal(isValidUsername('trishit karmakar'), false);
  assert.equal(isReservedUsername('Admin'), true);
  assert.match(usernameProblem('admin') ?? '', /reserved/i);
});

test('generateUsernameSuggestions builds unique valid candidates from a name', () => {
  const suggestions = generateUsernameSuggestions('Trishit Karmakar');
  assert.ok(suggestions.length >= 4 && suggestions.length <= 6);
  assert.equal(new Set(suggestions).size, suggestions.length);
  for (const suggestion of suggestions) {
    assert.ok(isValidUsername(suggestion), `${suggestion} should be valid`);
    assert.equal(isReservedUsername(suggestion), false);
  }
  assert.ok(suggestions.includes('trishitkarmakar'));
});

test('refreshing suggestions changes the suffix set', () => {
  const first = generateUsernameSuggestions('Trishit Karmakar', 0);
  const second = generateUsernameSuggestions('Trishit Karmakar', 1);
  assert.notDeepEqual(first, second);
});
