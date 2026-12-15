import mongoose from 'mongoose';

export const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 50;
const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

export function parsePagination(req, kind = 'date') {
  const requested = req.query?.paged !== undefined
    || req.query?.cursor !== undefined
    || req.query?.limit !== undefined;
  if (!requested) return null;
  if (req.query?.paged !== undefined && req.query.paged !== '1') {
    return { error: 'paged must be 1' };
  }
  const rawLimit = req.query?.limit ?? DEFAULT_PAGE_SIZE;
  const limit = Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
    return { error: `limit must be an integer between 1 and ${MAX_PAGE_SIZE}` };
  }
  const rawCursor = req.query?.cursor;
  if (rawCursor === undefined) return { kind, limit, cursor: null };
  if (typeof rawCursor !== 'string' || rawCursor.length === 0 || rawCursor.length > 512) {
    return { error: 'Invalid pagination cursor' };
  }
  try {
    const decoded = JSON.parse(Buffer.from(rawCursor, 'base64url').toString('utf8'));
    if (kind === 'product') {
      if (decoded?.v !== 1 || typeof decoded.n !== 'string' || !OBJECT_ID_PATTERN.test(decoded.i || '')) throw new Error();
      return { kind, limit, cursor: { name: decoded.n, id: new mongoose.Types.ObjectId(decoded.i) } };
    }
    if (decoded?.v !== 1 || typeof decoded.t !== 'string' || !Number.isFinite(Date.parse(decoded.t)) || !OBJECT_ID_PATTERN.test(decoded.i || '')) throw new Error();
    return { kind, limit, cursor: { createdAt: new Date(decoded.t), id: new mongoose.Types.ObjectId(decoded.i) } };
  } catch {
    return { error: 'Invalid pagination cursor' };
  }
}

export function withCursorFilter(filter, pagination) {
  if (!pagination?.cursor) return filter;
  const { cursor, kind } = pagination;
  const after = kind === 'product'
    ? { $or: [{ name: { $gt: cursor.name } }, { name: cursor.name, _id: { $gt: cursor.id } }] }
    : { $or: [{ createdAt: { $lt: cursor.createdAt } }, { createdAt: cursor.createdAt, _id: { $lt: cursor.id } }] };
  return { $and: [filter, after] };
}

export function pageFromRows(rows, pagination) {
  const hasMore = rows.length > pagination.limit;
  const items = hasMore ? rows.slice(0, pagination.limit) : rows;
  const last = items.at(-1);
  let nextCursor = null;
  if (hasMore && last) {
    const payload = pagination.kind === 'product'
      ? { v: 1, n: last.name, i: String(last._id) }
      : { v: 1, t: new Date(last.createdAt).toISOString(), i: String(last._id) };
    nextCursor = Buffer.from(JSON.stringify(payload)).toString('base64url');
  }
  return { items, nextCursor, hasMore };
}
