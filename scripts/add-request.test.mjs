// Run: node --test site/scripts/add-request.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addRequest } from './add-request.mjs';

test('adds newest first and defaults status to queued', () => {
  const base = [{ who: 'A', what: 'x', date: '2026-11-01', status: 'done', kind: 'Other' }];
  const out = addRequest(base, { who: 'B', what: 'y', date: '2026-12-01' });
  assert.equal(out[0].who, 'B');
  assert.equal(out[0].status, 'queued');
  assert.equal(out.length, 2);
});

test('rejects a bad status, a bad date and missing fields', () => {
  assert.throws(() => addRequest([], { who: 'B', what: 'y', status: 'nope' }));
  assert.throws(() => addRequest([], { who: 'B', what: 'y', date: '1/2/26' }));
  assert.throws(() => addRequest([], { who: 'B' }));
});

test('the seeded data file is valid and sorted newest first', () => {
  const rows = JSON.parse(readFileSync(new URL('../requests/requests.json', import.meta.url), 'utf8'));
  for (const r of rows) assert.ok(['done', 'building', 'queued'].includes(r.status));
  const dates = rows.map((r) => r.date);
  assert.deepEqual(dates, [...dates].sort().reverse());
});
