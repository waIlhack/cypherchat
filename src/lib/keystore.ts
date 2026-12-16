import { bytesToBase64 } from "@/lib/crypto";

const DATABASE_NAME = "nexo-e2ee-keystore";
const KEYPAIR_STORE = "keypairs";
const ROOM_KEY_STORE = "roomkeys";
const USER_ROOM_KEY_STORE = "user_roomkeys";
const DATABASE_VERSION = 3;

interface StoredKeyPair {
  userId: string;
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  savedAt: number;
}

export interface StoredRoomKey {
  userId: string;
  roomId: string;
  key: CryptoKey;
  savedAt: number;
}

function openKeyDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(KEYPAIR_STORE)) db.createObjectStore(KEYPAIR_STORE, { keyPath: "userId" });
      if (!db.objectStoreNames.contains(ROOM_KEY_STORE)) db.createObjectStore(ROOM_KEY_STORE, { keyPath: "roomId" });
      if (!db.objectStoreNames.contains(USER_ROOM_KEY_STORE)) db.createObjectStore(USER_ROOM_KEY_STORE, { keyPath: ["userId", "roomId"] });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open local key storage."));
  });
}

export async function saveKeyPair(userId: string, pair: CryptoKeyPair): Promise<void> {
  const db = await openKeyDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(KEYPAIR_STORE, "readwrite");
      transaction.objectStore(KEYPAIR_STORE).put({ userId, privateKey: pair.privateKey, publicKey: pair.publicKey, savedAt: Date.now() } satisfies StoredKeyPair);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not save local keys."));
      transaction.onabort = () => reject(transaction.error ?? new Error("Local key storage was interrupted."));
    });
  } finally { db.close(); }
}

export async function getKeyPair(userId: string): Promise<CryptoKeyPair | null> {
  const db = await openKeyDatabase();
  try {
    return await new Promise<CryptoKeyPair | null>((resolve, reject) => {
      const request = db.transaction(KEYPAIR_STORE, "readonly").objectStore(KEYPAIR_STORE).get(userId);
      request.onsuccess = () => {
        const record = request.result as StoredKeyPair | undefined;
        resolve(record ? { privateKey: record.privateKey, publicKey: record.publicKey } : null);
      };
      request.onerror = () => reject(request.error ?? new Error("Could not read local keys."));
    });
  } finally { db.close(); }
}

export async function saveRoomKey(userId: string, roomId: string, key: CryptoKey): Promise<void> {
  const db = await openKeyDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(USER_ROOM_KEY_STORE, "readwrite");
      transaction.objectStore(USER_ROOM_KEY_STORE).put({ userId, roomId, key, savedAt: Date.now() } satisfies StoredRoomKey);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not save the room key."));
      transaction.onabort = () => reject(transaction.error ?? new Error("Saving the room key was interrupted."));
    });
  } finally { db.close(); }
}

export async function getRoomKey(userId: string, roomId: string): Promise<CryptoKey | null> {
  const db = await openKeyDatabase();
  try {
    return await new Promise<CryptoKey | null>((resolve, reject) => {
      const request = db.transaction(USER_ROOM_KEY_STORE, "readonly").objectStore(USER_ROOM_KEY_STORE).get([userId, roomId]);
      request.onsuccess = () => resolve((request.result as StoredRoomKey | undefined)?.key ?? null);
      request.onerror = () => reject(request.error ?? new Error("Could not read the room key."));
    });
  } finally { db.close(); }
}

export async function listRoomKeys(userId: string): Promise<StoredRoomKey[]> {
  const db = await openKeyDatabase();
  try {
    return await new Promise<StoredRoomKey[]>((resolve, reject) => {
      const request = db.transaction(USER_ROOM_KEY_STORE, "readonly").objectStore(USER_ROOM_KEY_STORE).getAll();
      request.onsuccess = () => resolve((request.result as StoredRoomKey[]).filter((room) => room.userId === userId));
      request.onerror = () => reject(request.error ?? new Error("Could not read room keys."));
    });
  } finally { db.close(); }
}

export async function exportRawRoomKeys(userId: string): Promise<Array<{ roomId: string; key: string }>> {
  const rooms = await listRoomKeys(userId);
  return Promise.all(rooms.map(async ({ roomId, key }) => ({
    roomId,
    key: bytesToBase64(new Uint8Array(await window.crypto.subtle.exportKey("raw", key))),
  })));
}
