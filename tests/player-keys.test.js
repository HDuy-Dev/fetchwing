import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playerKey } from '../src/lib/player-keys.js';

test('playerKey: space and k toggle play, upper case K too', () => {
  for (const k of [' ', 'k', 'K']) assert.deepEqual(playerKey(k), { type: 'toggle' });
});

test('playerKey: arrows skip 5 s back and forward', () => {
  assert.deepEqual(playerKey('ArrowLeft'), { type: 'skip', ms: -5000 });
  assert.deepEqual(playerKey('ArrowRight'), { type: 'skip', ms: 5000 });
});

test('playerKey: f is fullscreen, Home and End jump to the ends', () => {
  assert.deepEqual(playerKey('f'), { type: 'fullscreen' });
  assert.deepEqual(playerKey('Home'), { type: 'start' });
  assert.deepEqual(playerKey('End'), { type: 'end' });
});

test('playerKey: any other key is null', () => {
  assert.equal(playerKey('x'), null);
  assert.equal(playerKey('Enter'), null);
});
