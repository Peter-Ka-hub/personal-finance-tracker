// Native Web Crypto utilities for Cloudflare Workers (and Node 24+).
// Uses PBKDF2-SHA256 (100,000 iterations — max allowed by Cloudflare workerd)
// instead of pure-JS bcrypt, staying well within the 10 ms Free Tier CPU limit.

const PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const HASH_BYTES = 32;
const DEFAULT_JWT_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str) {
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function encodeJsonBase64Url(obj) {
  return bytesToBase64Url(encoder.encode(JSON.stringify(obj)));
}

function decodeJsonBase64Url(str) {
  return JSON.parse(decoder.decode(base64UrlToBytes(str)));
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function derivePbkdf2(password, salt, iterations, lengthBytes) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt,
      iterations,
    },
    keyMaterial,
    lengthBytes * 8
  );

  return new Uint8Array(bits);
}

export async function hashPassword(password) {
  const salt = new Uint8Array(SALT_BYTES);
  crypto.getRandomValues(salt);
  const derived = await derivePbkdf2(password, salt, PBKDF2_ITERATIONS, HASH_BYTES);
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${bytesToBase64Url(salt)}$${bytesToBase64Url(derived)}`;
}

export async function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') {
    return false;
  }

  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') {
    return false;
  }

  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > PBKDF2_ITERATIONS) {
    return false;
  }

  try {
    const salt = base64UrlToBytes(parts[2]);
    const expected = base64UrlToBytes(parts[3]);
    if (salt.length === 0 || expected.length === 0) {
      return false;
    }
    const actual = await derivePbkdf2(password, salt, iterations, expected.length);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

async function importHmacKey(secret, usages) {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    usages
  );
}

export async function signJwt(payload, secret, expiresInSeconds = DEFAULT_JWT_TTL_SECONDS) {
  if (!secret || typeof secret !== 'string') {
    throw new Error('JWT_SECRET is not configured');
  }

  const now = Math.floor(Date.now() / 1000);
  const headerPart = encodeJsonBase64Url({ alg: 'HS256', typ: 'JWT' });
  const payloadPart = encodeJsonBase64Url({
    ...payload,
    iat: now,
    exp: now + expiresInSeconds,
  });

  const signingInput = `${headerPart}.${payloadPart}`;
  const key = await importHmacKey(secret, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(signingInput));
  const signaturePart = bytesToBase64Url(new Uint8Array(signature));

  return `${signingInput}.${signaturePart}`;
}

export async function verifyJwt(token, secret) {
  if (!token || !secret || typeof token !== 'string' || typeof secret !== 'string') {
    return null;
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    return null;
  }

  const [headerPart, payloadPart, signaturePart] = parts;

  try {
    const header = decodeJsonBase64Url(headerPart);
    if (header?.alg !== 'HS256') {
      return null;
    }

    const key = await importHmacKey(secret, ['verify']);
    const signatureBytes = base64UrlToBytes(signaturePart);
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      signatureBytes,
      encoder.encode(`${headerPart}.${payloadPart}`)
    );
    if (!valid) {
      return null;
    }

    const payload = decodeJsonBase64Url(payloadPart);
    const now = Math.floor(Date.now() / 1000);
    if (typeof payload?.exp === 'number' && payload.exp <= now) {
      return null;
    }

    return payload;
  } catch {
    return null;
  }
}
