import test from 'node:test';
import assert from 'node:assert/strict';
import { outputHighlights, newOutputFor, outputError, envView, outputNameError, logicConsole, LOGIC_TABS } from '../src/panel/flow-details.js';
import { pathKey } from '../src/panel/json-view.js';

test('outputHighlights maps each body path an output reads to its name', () => {
  const body = { data: { token: 't', userId: 42 }, items: [{ id: 7 }, { id: 9 }] };
  const map = outputHighlights(body, [
    { name: 'token', path: 'body.data.token' },
    { name: 'ids', path: 'body.items[*].id' },
    { name: 'first', path: 'body.items[0]' },
    { name: 'gone', path: 'body.nope' },
    { name: 'st', path: 'status' },
    { name: 'bad', path: 'body..x' },
  ]);
  assert.equal(map.get(pathKey(['data', 'token'])), 'token');
  assert.equal(map.get(pathKey(['items', 0, 'id'])), 'ids');
  assert.equal(map.get(pathKey(['items', 1, 'id'])), 'ids');
  assert.equal(map.get(pathKey(['items', 0])), 'first');
  assert.equal(map.size, 4);
});

test('outputHighlights joins names that read the same path', () => {
  const map = outputHighlights({ a: 1 }, [{ name: 'x', path: 'body.a' }, { name: 'y', path: 'body["a"]' }]);
  assert.equal(map.get(pathKey(['a'])), 'x, y');
});

test('newOutputFor names the output after the last key and keeps names unique', () => {
  assert.deepEqual(newOutputFor(['data', 'token'], []), { name: 'token', path: 'body.data.token' });
  assert.deepEqual(newOutputFor(['items', 0, 'id'], [{ name: 'id', path: 'x' }]), { name: 'id2', path: 'body.items[0].id' });
  assert.deepEqual(newOutputFor(['a b'], [{ name: 'a b' }, { name: 'a b2' }]).name, 'a b3');
  assert.deepEqual(newOutputFor([0], []), { name: 'value', path: 'body[0]' });
});

test('outputError checks the name and the path', () => {
  const outs = [{ name: 'token', path: 'body.token' }, { name: 'id', path: 'body.id' }];
  assert.equal(outputError('', 'body.x', outs, -1), 'Name is required');
  assert.equal(outputError('a{b', 'body.x', outs, -1), 'Name can’t contain { or }');
  assert.equal(outputError('token', 'body.x', outs, -1), 'An output named token already exists');
  assert.equal(outputError('token', 'body.x', outs, 0), null);
  assert.match(outputError('x', 'nope', outs, -1), /Path must start/);
  assert.equal(outputError(' x ', 'body.x', outs, -1), null);
});

test('envView takes values and secret flags from the environment the run used', () => {
  const ws = {
    activeEnvId: 'dev',
    environments: {
      prod: { id: 'prod', vars: [{ key: 'dbPass', value: 'p', secret: true }, { key: 'base', value: 'b', secret: false }] },
      dev: { id: 'dev', vars: [{ key: 'base', value: 'd', secret: false }] },
    },
  };
  const run = { snapshot: { envId: 'prod', envVars: { dbPass: 'p', base: 'b' } } };
  const used = envView(ws, run, true);
  assert.equal(used.vars.dbPass, 'p');
  assert.equal(used.secret('dbPass'), true);
  assert.equal(used.secret('base'), false);
  const now = envView(ws, run, false);
  assert.deepEqual(now.vars, { base: 'd' });
  assert.equal(now.secret('base'), false);
});

test('envView masks every run-time value when the run’s environment is gone', () => {
  const run = { snapshot: { envId: 'prod', envVars: { base: 'b' } } };
  assert.equal(envView({ activeEnvId: null, environments: {} }, run, true).secret('base'), true);
  const deleted = { environments: { prod: { id: 'prod', deleted: true, vars: [{ key: 'base', value: 'b', secret: false }] } } };
  assert.equal(envView(deleted, run, true).secret('base'), true);
});

test('outputNameError keeps the output name rules', () => {
  const outs = [{ name: 'a' }, { name: 'b' }];
  assert.equal(outputNameError('  ', outs, -1), 'Name is required');
  assert.equal(outputNameError('x{y', outs, -1), 'Name can’t contain { or }');
  assert.equal(outputNameError('a', outs, -1), 'An output named a already exists');
  assert.equal(outputNameError('a', outs, 0), null);
  assert.equal(outputNameError(' c ', outs, -1), null);
});

test('LOGIC_TABS', () => {
  assert.deepEqual(LOGIC_TABS, [['script', 'Script'], ['io', 'Inputs / Outputs'], ['console', 'Console']]);
});

test('logicConsole orders logs, warnings, error, then the returned value', () => {
  assert.deepEqual(logicConsole(undefined), []);
  assert.deepEqual(logicConsole({ state: 'failed', logs: [{ level: 'log', text: 'a' }], warnings: ['w'], error: 'Error: x' }),
    [{ level: 'log', text: 'a' }, { level: 'warn', text: 'w' }, { level: 'error', text: 'Error: x' }]);
  assert.deepEqual(logicConsole({ state: 'ok', logs: [], warnings: [], value: { total: 6 } }), [{ level: 'return', text: '{"total":6}', values: [{ total: 6 }] }]);
  assert.deepEqual(logicConsole({ state: 'ok', logs: [{ level: 'log', text: 'x {}', values: ['x', {}] }], warnings: [] }), [{ level: 'log', text: 'x {}', values: ['x', {}] }]);
  assert.deepEqual(logicConsole({ state: 'ok', logs: [], warnings: [] }), []);
});

test('logicConsole cuts long texts at 256 KB', () => {
  const [row] = logicConsole({ state: 'failed', logs: [{ level: 'log', text: 'x'.repeat(300_000) }], warnings: [] });
  assert.ok(row.text.endsWith('… (truncated)'));
  assert.equal(row.text.length, 256_000 + '… (truncated)'.length);
});
