import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { parsePagination, pageFromRows, withCursorFilter } from '../src/pagination.js';

const request = (query) => ({ query });

test('pagination defaults to 10 only when explicitly requested and enforces a bounded limit', () => {
  assert.equal(parsePagination(request({})), null);
  assert.deepEqual(parsePagination(request({ paged: '1' })), { kind: 'date', limit: 10, cursor: null });
  assert.equal(parsePagination(request({ paged: '1', limit: '51' })).error, 'limit must be an integer between 1 and 50');
  assert.equal(parsePagination(request({ paged: 'true' })).error, 'paged must be 1');
});

test('invalid and tampered cursors are rejected', () => {
  assert.equal(parsePagination(request({ paged: '1', cursor: 'not-a-cursor' })).error, 'Invalid pagination cursor');
  const malformed = Buffer.from(JSON.stringify({ v: 1, t: 'not-a-date', i: 'bad' })).toString('base64url');
  assert.equal(parsePagination(request({ paged: '1', cursor: malformed })).error, 'Invalid pagination cursor');
  assert.equal(parsePagination(request({ paged: '1', cursor: 'a'.repeat(513) })).error, 'Invalid pagination cursor');
});

test('date cursor preserves role/status filters and uses timestamp plus ObjectId tie-breaker', () => {
  const id = new mongoose.Types.ObjectId();
  const token = Buffer.from(JSON.stringify({ v: 1, t: '2026-01-02T03:04:05.000Z', i: id.toString() })).toString('base64url');
  const parsed = parsePagination(request({ paged: '1', cursor: token }));
  assert.equal(parsed.cursor.id.toString(), id.toString());
  const filter = withCursorFilter({ retailer: 'retailer-id' }, parsed);
  assert.equal(filter.$and[0].retailer, 'retailer-id');
  assert.equal(filter.$and[1].$or[0].createdAt.$lt.toISOString(), '2026-01-02T03:04:05.000Z');
  assert.equal(filter.$and[1].$or[1]._id.$lt.toString(), id.toString());
});

test('product cursor sorts by name then id and page emits a reusable cursor only when more rows exist', () => {
  const id = new mongoose.Types.ObjectId();
  const productCursor = Buffer.from(JSON.stringify({ v: 1, n: 'Aloo', i: id.toString() })).toString('base64url');
  const parsed = parsePagination(request({ paged: '1', cursor: productCursor }), 'product');
  const filter = withCursorFilter({ active: true }, parsed);
  assert.equal(filter.$and[0].active, true);
  assert.equal(filter.$and[1].$or[0].name.$gt, 'Aloo');
  assert.equal(filter.$and[1].$or[1]._id.$gt.toString(), id.toString());

  const rows = Array.from({ length: 11 }, (_, index) => ({
    _id: new mongoose.Types.ObjectId(),
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)),
  }));
  const page = pageFromRows(rows, { kind: 'date', limit: 10 });
  assert.equal(page.items.length, 10);
  assert.equal(page.hasMore, true);
  assert.equal(typeof page.nextCursor, 'string');
  const next = parsePagination(request({ paged: '1', cursor: page.nextCursor }));
  assert.equal(next.cursor.id.toString(), rows[9]._id.toString());
  assert.equal(next.cursor.createdAt.toISOString(), rows[9].createdAt.toISOString());
  assert.equal(pageFromRows(rows.slice(0, 10), { kind: 'date', limit: 10 }).hasMore, false);
  assert.equal(pageFromRows([], { kind: 'date', limit: 10 }).nextCursor, null);
});
