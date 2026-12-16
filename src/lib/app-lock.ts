import { base64ToBytes, bytesToBase64 } from "@/lib/crypto";

export const APP_LOCK_STORAGE_KEY = "nexo:app-lock:v1";
// This device-only PIN never leaves the browser.

export interface AppLockConfig {
  version: 1;
  salt: string;
  hash: string;
  enabled: boolean;
}

function joinBytes(left: Uint8Array, right: Uint8Array): Uint8Array<ArrayBuffer> {
  const combined = new Uint8Array(new ArrayBuffer(left.length + right.length));
  combined.set(left);
  combined.set(right, left.length);
  return combined;
}

async function hashPin(pin: string, salt: string): Promise<string> {
  const digest = await window.crypto.subtle.digest("SHA-256", joinBytes(base64ToBytes(salt), new TextEncoder().encode(pin)));
  return bytesToBase64(new Uint8Array(digest));
}

export async function createAppLockConfig(pin: string, enabled = true): Promise<AppLockConfig> {
  if (!/^\d{4,6}$/.test(pin)) throw new Error("El PIN debe tener entre 4 y 6 dígitos.");
  const salt = bytesToBase64(window.crypto.getRandomValues(new Uint8Array(16)));
  return { version: 1, salt, hash: await hashPin(pin, salt), enabled };
}

export async function verifyAppLockPin(pin: string, config: AppLockConfig): Promise<boolean> {
  if (!/^\d{4,6}$/.test(pin)) return false;
  const actual = base64ToBytes(await hashPin(pin, config.salt));
  const expected = base64ToBytes(config.hash);
  if (actual.length !== expected.length) return false;
  let difference = 0;
  for (let i = 0; i < actual.length; i += 1) difference |= actual[i] ^ expected[i];
  return difference === 0;
}

export function readAppLockConfig(): AppLockConfig | null {
  try {
    const raw = localStorage.getItem(APP_LOCK_STORAGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as AppLockConfig;
    if (value.version !== 1 || typeof value.salt !== "string" || typeof value.hash !== "string" || typeof value.enabled !== "boolean") return null;
    return value;
  } catch { return null; }
}

export function storeAppLockConfig(config: AppLockConfig): void {
  localStorage.setItem(APP_LOCK_STORAGE_KEY, JSON.stringify(config));
}
