import { randomBytes } from 'node:crypto';

export function createOrderNumber(now = new Date(), suffix = randomBytes(4).toString('hex')) {
  const year = now.getFullYear();
  const timestamp = String(now.getTime()).slice(-8);
  return `SHIV-${year}-${timestamp}-${suffix.toUpperCase()}`;
}
