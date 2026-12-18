import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requestRows, fileName, countUpTo } from '../src/lib/recording.js';

const base = { id: 'q1', at: 1000, endAt: 2200, method: 'POST', url: 'https://a.test/api/pay?x=1', status: 200, size: 3482, tag: null, error: null };

test('requestRows: path without origin, status, time and size labels', () => {
  const [row] = requestRows([base]);
  assert.deepEqual(row, { id: 'q1', at: 1000, method: 'POST', path: '/api/pay?x=1', status: '200', timeLabel: '1.2 s', sizeLabel: '3.4 KB', tag: null, failed: false });
});

test('requestRows: short times in ms, small sizes in B, tag kept', () => {
  const [row] = requestRows([{ ...base, endAt: 1045, size: 12, tag: 'mock' }]);
  assert.equal(row.timeLabel, '45 ms');
  assert.equal(row.sizeLabel, '12 B');
  assert.equal(row.tag, 'mock');
});

test('requestRows: 404 and network errors are failed', () => {
  const [notFound, broken] = requestRows([{ ...base, status: 404 }, { ...base, status: 0, size: 0, error: 'Failed to fetch' }]);
  assert.equal(notFound.failed, true);
  assert.equal(notFound.status, '404');
  assert.equal(broken.failed, true);
  assert.equal(broken.status, '(failed)');
  assert.equal(broken.sizeLabel, '');
});

test('requestRows: a URL that does not parse is shown as it is', () => {
  assert.equal(requestRows([{ ...base, url: 'not a url' }])[0].path, 'not a url');
});

test('fileName: slug of the name and the UTC start time', () => {
  assert.equal(fileName({ name: 'Checkout / Pay', startedAt: Date.UTC(2026, 11, 18, 9, 5) }), 'checkout-pay-2026-12-18-0905.fwrec');
  assert.equal(fileName({ name: '!!!', startedAt: Date.UTC(2026, 0, 2, 13, 0) }), 'recording-2026-01-02-1300.fwrec');
});

test('countUpTo: how many sorted items have at <= t', () => {
  const list = [{ at: 1 }, { at: 5 }, { at: 5 }, { at: 9 }];
  assert.equal(countUpTo(list, 0), 0);
  assert.equal(countUpTo(list, 5), 3);
  assert.equal(countUpTo(list, 9), 4);
  assert.equal(countUpTo([], 9), 0);
});
