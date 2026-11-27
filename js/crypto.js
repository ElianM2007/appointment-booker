/**
 * crypto.js: keeps customer contact details unreadable in localStorage.
 *
 * How it works (the "locked mailbox" idea):
 *  1. When the owner sets a passcode, we make a key pair.
 *     - The PUBLIC key can only lock. It is stored as-is so the booking page can use it.
 *     - The PRIVATE key can unlock. It is itself encrypted with a key made from the
 *       owner's passcode (PBKDF2, 600,000 rounds) before it is stored.
 *  2. When a customer books, their name/email/phone/note are encrypted with a fresh
 *     AES-GCM key, and that AES key is locked with the owner's public key (RSA-OAEP).
 *  3. Only someone who knows the passcode can unwrap the private key and read bookings.
 *
 * All of this is the browser's built-in Web Crypto API; there is no library.
 */
'use strict';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const PBKDF2_ROUNDS = 600000;
const RSA = { name: 'RSA-OAEP', hash: 'SHA-256' };

const toBase64 = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer)));
const fromBase64 = (text) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
const randomBytes = (length) => crypto.getRandomValues(new Uint8Array(length));

async function passcodeKey(passcode, salt) {
  const base = await crypto.subtle.importKey('raw', encoder.encode(passcode), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ROUNDS, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['wrapKey', 'unwrapKey'],
  );
}

/** Make the owner's key pair and return what is safe to store. */
export async function createOwnerKeys(passcode) {
  const pair = await crypto.subtle.generateKey(
    { ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) },
    true,
    ['encrypt', 'decrypt'],
  );
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const wrapping = await passcodeKey(passcode, salt);
  const wrapped = await crypto.subtle.wrapKey('pkcs8', pair.privateKey, wrapping, { name: 'AES-GCM', iv });

  return {
    version: 1,
    publicKey: await crypto.subtle.exportKey('jwk', pair.publicKey),
    salt: toBase64(salt),
    iv: toBase64(iv),
    wrappedPrivateKey: toBase64(wrapped),
  };
}

/**
 * Unwrap the private key with the passcode. Throws if the passcode is wrong
 * (AES-GCM refuses to decrypt). The key returned can't be exported.
 */
export async function unlockPrivateKey(passcode, owner) {
  const wrapping = await passcodeKey(passcode, fromBase64(owner.salt));
  return crypto.subtle.unwrapKey(
    'pkcs8',
    fromBase64(owner.wrappedPrivateKey),
    wrapping,
    { name: 'AES-GCM', iv: fromBase64(owner.iv) },
    RSA,
    false,
    ['decrypt'],
  );
}

/** Encrypt any JSON-friendly value so only the owner can read it. */
export async function seal(value, publicJwk) {
  const publicKey = await crypto.subtle.importKey('jwk', publicJwk, RSA, false, ['encrypt']);
  const aesKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const iv = randomBytes(12);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, encoder.encode(JSON.stringify(value)));
  const lockedKey = await crypto.subtle.encrypt(RSA, publicKey, await crypto.subtle.exportKey('raw', aesKey));
  return { iv: toBase64(iv), key: toBase64(lockedKey), data: toBase64(data) };
}

/** Reverse of seal(). Throws if the data was tampered with or the key is wrong. */
export async function unseal(sealed, privateKey) {
  const rawKey = await crypto.subtle.decrypt(RSA, privateKey, fromBase64(sealed.key));
  const aesKey = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['decrypt']);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(sealed.iv) }, aesKey, fromBase64(sealed.data));
  return JSON.parse(decoder.decode(plain));
}
