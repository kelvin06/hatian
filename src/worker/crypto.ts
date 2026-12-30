/**
 * Deployed Cloudflare Workers are understood to reject PBKDF2 above 100,000 iterations
 * ("iteration counts above N are not supported"). The local runtime does not enforce any limit
 * (it accepted 600,000), so this is UNVERIFIED until tried on a deployed Worker. Do not raise the
 * value without that check. The count used is stored with each password.
 */
export const PBKDF2_ITERATIONS = 100_000;

const encoder = new TextEncoder();

function toHex(bytes: ArrayBuffer | Uint8Array): string {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

export async function sha256Hex(text: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
}

/** 32 random bytes, base64url. */
export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return toHex(bits);
}

export interface PasswordRecord {
  hash: string;
  salt: string;
  iterations: number;
}

export async function hashPassword(password: string): Promise<PasswordRecord> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return {
    hash: await pbkdf2(password, salt, PBKDF2_ITERATIONS),
    salt: toHex(salt),
    iterations: PBKDF2_ITERATIONS,
  };
}

/** Constant-time comparison of two equal-purpose hex digests. */
function sameDigest(a: string, b: string): boolean {
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  return left.byteLength === right.byteLength && crypto.subtle.timingSafeEqual(left, right);
}

export async function verifyPassword(password: string, record: PasswordRecord): Promise<boolean> {
  return sameDigest(await pbkdf2(password, fromHex(record.salt), record.iterations), record.hash);
}

/** Compares secrets of any length without leaking where they differ. */
export async function sameSecret(given: string, expected: string): Promise<boolean> {
  return sameDigest(await sha256Hex(given), await sha256Hex(expected));
}
