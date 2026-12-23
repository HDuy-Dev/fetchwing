import { test } from 'node:test';
import assert from 'node:assert/strict';
import { micError } from '../src/lib/mic.js';

test('micError tells the causes apart', () => {
  const denied = message => micError({ name: 'NotAllowedError', message });
  assert.match(micError({ name: 'NotFoundError' }), /No microphone was found/);
  assert.match(micError({ name: 'NotReadableError' }), /Another app/);
  assert.match(denied('Permission denied by system'), /Your computer/);
  assert.match(denied('Permission dismissed'), /choose Allow/);
  assert.match(denied('Permission denied'), /blocked for Fetchwing/);
  assert.match(micError(new Error('odd')), /not available: odd/);
});
