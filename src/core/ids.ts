// Time-sortable unique ids (ULID-style, lowercase Crockford base32):
// 10 characters of millisecond timestamp + 16 random characters.

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';

export const ID_RE = /^[0-9a-hjkmnp-tv-z]{26}$/;

export function newId(now: number = Date.now()): string {
  let time = '';
  let t = Math.max(0, Math.floor(now));
  for (let i = 0; i < 10; i++) {
    time = ALPHABET[t % 32] + time;
    t = Math.floor(t / 32);
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let random = '';
  for (const b of bytes) random += ALPHABET[b % 32];
  return time + random;
}

export function isId(value: unknown): value is string {
  return typeof value === 'string' && ID_RE.test(value);
}
