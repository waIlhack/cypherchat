import { base64ToBytes, bytesToBase64 } from "@/lib/crypto";
import { exportRawRoomKeys, getKeyPair, saveKeyPair, saveRoomKey } from "@/lib/keystore";

const BACKUP_FORMAT = "nexo-encrypted-keybundle";
const BACKUP_VERSION = 1;
const BACKUP_ITERATIONS = 310_000;
const encoder = new TextEncoder();

interface BackupBody {
  userId: string;
  publicKey: JsonWebKey;
  privateKey: JsonWebKey;
  roomKeys: Array<{ roomId: string; key: string }>;
}

interface BackupEnvelope {
  format: string;
  version: number;
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
}

async function deriveBackupKey(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const material = await window.crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveKey"]);
  return window.crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function createEncryptedKeyBackup(userId: string, password: string): Promise<string> {
  if (password.length < 12) throw new Error("La contraseña del backup debe tener al menos 12 caracteres.");
  const pair = await getKeyPair(userId);
  if (!pair) throw new Error("No hay una clave local para exportar.");
  if (!pair.privateKey.extractable) throw new Error("Esta clave antigua no se puede exportar. Conservá este dispositivo para leer los chats existentes.");
  const body: BackupBody = {
    userId,
    publicKey: await window.crypto.subtle.exportKey("jwk", pair.publicKey),
    privateKey: await window.crypto.subtle.exportKey("jwk", pair.privateKey),
    roomKeys: await exportRawRoomKeys(userId),
  };
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveBackupKey(password, salt, BACKUP_ITERATIONS);
  const ciphertext = await window.crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(JSON.stringify(body)));
  const envelope: BackupEnvelope = {
    format: BACKUP_FORMAT, version: BACKUP_VERSION, iterations: BACKUP_ITERATIONS,
    salt: bytesToBase64(salt), iv: bytesToBase64(iv), ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
  };
  return JSON.stringify(envelope, null, 2);
}

export async function importEncryptedKeyBackup(userId: string, fileText: string, password: string): Promise<{ publicKey: JsonWebKey }> {
  if (password.length < 12) throw new Error("Ingresá la contraseña de 12 caracteres o más del backup.");
  let envelope: BackupEnvelope;
  try { envelope = JSON.parse(fileText) as BackupEnvelope; } catch { throw new Error("El archivo no es un backup JSON válido."); }
  if (envelope.format !== BACKUP_FORMAT || envelope.version !== BACKUP_VERSION || !Number.isSafeInteger(envelope.iterations) || envelope.iterations < 100_000 || envelope.iterations > 1_000_000) {
    throw new Error("El formato del backup no es compatible.");
  }
  let plaintext: ArrayBuffer;
  try {
    const key = await deriveBackupKey(password, base64ToBytes(envelope.salt), envelope.iterations);
    plaintext = await window.crypto.subtle.decrypt({ name: "AES-GCM", iv: base64ToBytes(envelope.iv) }, key, base64ToBytes(envelope.ciphertext));
  } catch { throw new Error("La contraseña del backup es incorrecta o el archivo está dañado."); }
  const body = JSON.parse(new TextDecoder().decode(plaintext)) as BackupBody;
  if (body.userId !== userId) throw new Error("Este backup pertenece a otra cuenta.");
  if (body.privateKey?.kty !== "EC" || body.privateKey.crv !== "P-256" || !body.privateKey.d || body.privateKey.x !== body.publicKey?.x || body.privateKey.y !== body.publicKey?.y) {
    throw new Error("La clave pública y privada del backup no coinciden.");
  }
  const privateKey = await window.crypto.subtle.importKey("jwk", body.privateKey, { name: "ECDH", namedCurve: "P-256" }, true, ["deriveKey"]);
  const publicKey = await window.crypto.subtle.importKey("jwk", body.publicKey, { name: "ECDH", namedCurve: "P-256" }, true, []);
  await saveKeyPair(userId, { privateKey, publicKey });
  for (const room of body.roomKeys ?? []) {
    const key = await window.crypto.subtle.importKey("raw", base64ToBytes(room.key), { name: "AES-GCM" }, true, ["encrypt", "decrypt"]);
    await saveRoomKey(userId, room.roomId, key);
  }
  return { publicKey: body.publicKey };
}
