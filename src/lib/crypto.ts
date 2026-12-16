const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

export function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function asArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer as ArrayBuffer;
}

export async function generateKeyPair(): Promise<CryptoKeyPair> {
  return window.crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveKey"],
  ) as Promise<CryptoKeyPair>;
}

export async function exportPublicKey(key: CryptoKey): Promise<JsonWebKey> {
  return window.crypto.subtle.exportKey("jwk", key);
}

export async function importPublicKey(jwk: JsonWebKey): Promise<CryptoKey> {
  return window.crypto.subtle.importKey("jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, true, []);
}

export async function deriveSharedSecret(privateKey: CryptoKey, publicKey: CryptoKey): Promise<CryptoKey> {
  return window.crypto.subtle.deriveKey(
    { name: "ECDH", public: publicKey },
    privateKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function generateRoomKey(): Promise<CryptoKey> {
  return window.crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
}

export async function encryptBytes(plaintext: Uint8Array, key: CryptoKey): Promise<{ ciphertext: Uint8Array<ArrayBuffer>; iv: string }> {
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await window.crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, asArrayBuffer(plaintext));
  return { ciphertext: new Uint8Array(encrypted), iv: bytesToBase64(iv) };
}

export async function decryptBytes(ciphertext: Uint8Array, iv: string, key: CryptoKey): Promise<Uint8Array<ArrayBuffer>> {
  const plaintext = await window.crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(iv) },
    key,
    asArrayBuffer(ciphertext),
  );
  return new Uint8Array(plaintext);
}

export async function encryptMessage(text: string, sharedKey: CryptoKey): Promise<{ ciphertext: string; iv: string }> {
  const encrypted = await encryptBytes(encoder.encode(text), sharedKey);
  return { ciphertext: bytesToBase64(encrypted.ciphertext), iv: encrypted.iv };
}

export async function decryptMessage(ciphertext: string, iv: string, sharedKey: CryptoKey): Promise<string> {
  try {
    const decrypted = await decryptBytes(base64ToBytes(ciphertext), iv, sharedKey);
    return decoder.decode(decrypted);
  } catch {
    return "[Unable to decrypt message]";
  }
}

async function importPinMaterial(pin: string): Promise<CryptoKey> {
  return window.crypto.subtle.importKey("raw", encoder.encode(pin), "PBKDF2", false, ["deriveKey", "deriveBits"]);
}

export async function deriveRoomWrappingKey(pin: string, salt: string): Promise<CryptoKey> {
  const material = await importPinMaterial(pin);
  return window.crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: base64ToBytes(salt), iterations: 100_000, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function deriveRoomPinVerifier(pin: string, salt: string, roomId: string): Promise<string> {
  const material = await importPinMaterial(pin);
  const saltBytes = base64ToBytes(salt);
  const roomBytes = encoder.encode(`nexo-room-join:${roomId}`);
  const combinedSalt = new Uint8Array(saltBytes.length + roomBytes.length);
  combinedSalt.set(saltBytes);
  combinedSalt.set(roomBytes, saltBytes.length);
  const bits = await window.crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: combinedSalt, iterations: 100_000, hash: "SHA-256" },
    material,
    256,
  );
  const proof = new Uint8Array(bits);
  return bytesToBase64(new Uint8Array(await window.crypto.subtle.digest("SHA-256", proof)));
}

export async function wrapRoomKey(roomKey: CryptoKey, pin: string, salt: string | Uint8Array<ArrayBuffer> = window.crypto.getRandomValues(new Uint8Array(16))): Promise<{ wrappedRoomKey: string; wrapIv: string; wrapSalt: string }> {
  const wrapSalt = typeof salt === "string" ? salt : bytesToBase64(salt);
  const wrappingKey = await deriveRoomWrappingKey(pin, wrapSalt);
  const rawKey = await window.crypto.subtle.exportKey("raw", roomKey);
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const wrapped = await window.crypto.subtle.encrypt({ name: "AES-GCM", iv }, wrappingKey, rawKey);
  return { wrappedRoomKey: bytesToBase64(new Uint8Array(wrapped)), wrapIv: bytesToBase64(iv), wrapSalt };
}

export async function unwrapRoomKey(wrappedRoomKey: string, wrapIv: string, wrapSalt: string, pin: string): Promise<CryptoKey> {
  const wrappingKey = await deriveRoomWrappingKey(pin, wrapSalt);
  const rawKey = await window.crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(wrapIv) },
    wrappingKey,
    base64ToBytes(wrappedRoomKey),
  );
  return window.crypto.subtle.importKey("raw", rawKey, { name: "AES-GCM" }, true, ["encrypt", "decrypt"]);
}

export async function publicKeyFingerprint(jwk: JsonWebKey): Promise<string> {
  const stableKey = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y });
  const digest = await window.crypto.subtle.digest("SHA-256", encoder.encode(stableKey));
  return Array.from(new Uint8Array(digest).slice(0, 8), (byte) => byte.toString(16).padStart(2, "0")).join(":");
}
