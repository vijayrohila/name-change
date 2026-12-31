/**
 * Login and signup bodies are encrypted by the app before they are sent, on top of HTTPS: the
 * mobile, email, password and codes are not readable in the browser's network tab, in a proxy that
 * ends TLS, or in anything that records request bodies. A fresh AES-256-GCM key per request, wrapped
 * with the API's RSA public key. It does not replace HTTPS: the public key itself arrives over it.
 */
export const SEALED_PATHS: readonly string[] = ['/auth/customer/otp', '/auth/customer/verify', '/auth/staff/login', '/auth/staff/verify', '/staff/password'];

/** GET /auth/key */
export interface SealKey {
  keyId: string;
  /** RSA public key, SPKI, base64 */
  publicKey: string;
  /** the API's clock: a sealed body is only accepted for a couple of minutes, whatever the device's clock says */
  now: number;
}

export interface SealedBody {
  keyId: string;
  /** the AES key, RSA-OAEP (SHA-256) */
  key: string;
  iv: string;
  /** AES-GCM ciphertext and tag of {p: path, t: time, b: body} */
  data: string;
}

const toB64 = (bytes: ArrayBuffer | Uint8Array): string => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const fromB64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export async function sealBody(key: SealKey, path: string, body: unknown): Promise<SealedBody> {
  const rsa = await crypto.subtle.importKey('spki', fromB64(key.publicKey), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
  const aes = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const gcm = await crypto.subtle.importKey('raw', aes, 'AES-GCM', false, ['encrypt']);
  // the path is inside, so a recorded body cannot be replayed to another route
  const plain = new TextEncoder().encode(JSON.stringify({ p: path, t: key.now, b: body }));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, gcm, plain);
  return { keyId: key.keyId, key: toB64(await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, rsa, aes)), iv: toB64(iv), data: toB64(data) };
}
