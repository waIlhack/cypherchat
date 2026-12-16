"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, CheckCheck, LockKeyhole, LogOut, MessageCircle, MoreHorizontal, Paperclip,
  Plus, Search, Send, Settings, Share2, ShieldCheck, ShieldEllipsis, Trash2, UserPlus, UsersRound, X,
} from "lucide-react";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { AppLockGate, useAppLock } from "@/components/app-lock-gate";
import { SettingsModal } from "@/components/settings-modal";
import { AddContactModal, AttachmentView, ConfirmModal, CreateRoomModal, FullScreenState, KeyRestoreGate, RoomInviteModal } from "@/components/message-ui";
import {
  bytesToBase64, decryptMessage, deriveRoomPinVerifier,
  deriveSharedSecret, encryptBytes, encryptMessage, exportPublicKey, generateKeyPair,
  generateRoomKey, importPublicKey, publicKeyFingerprint, wrapRoomKey,
} from "@/lib/crypto";
import { importEncryptedKeyBackup } from "@/lib/key-backup";
import { getKeyPair, getRoomKey, saveKeyPair, saveRoomKey } from "@/lib/keystore";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

const BUCKET = "encrypted-attachments";
const MAX_FILE_BYTES = 15 * 1024 * 1024;

interface UserSeed { id: string; username: string; }
interface Profile { id: string; username: string; avatar_url: string | null; public_key: JsonWebKey; }
interface Room { id: string; name: string; owner_id: string; wrapped_room_key: string; wrap_iv: string; wrap_salt: string; created_at: string; }
interface DbMessage { id: string; sender_id: string; receiver_id: string | null; room_id: string | null; ciphertext: string; iv: string; created_at: string; }
type MessagePayload =
  | { type: "text"; text: string }
  | { type: "file"; text?: string; filePath: string; fileIv: string; fileName: string; mimeType: string; fileSize: number };
interface ChatMessage extends DbMessage { payload: MessagePayload; }
type Target =
  | { kind: "dm"; key: string; id: string; name: string; profile: Profile }
  | { kind: "room"; key: string; id: string; name: string; room: Room };

function parsePayload(value: string): MessagePayload {
  try {
    const parsed = JSON.parse(value) as MessagePayload;
    if (parsed?.type === "text" && typeof parsed.text === "string") return parsed;
    if (parsed?.type === "file" && typeof parsed.filePath === "string" && typeof parsed.fileIv === "string") return parsed;
  } catch { /* Previous prototype messages encrypted plain text directly. */ }
  return { type: "text", text: value };
}

function dmStoragePrefix(a: string, b: string) {
  const [first, second] = [a, b].sort();
  return "dm/" + first + "/" + second;
}

function formatTime(value: string) {
  return new Date(value).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });
}

export function ChatApp({ initialUser }: { initialUser: UserSeed }) {
  return <AppLockGate><Messenger initialUser={initialUser} /></AppLockGate>;
}

function useKeyBootstrap(user: UserSeed) {
  const [keyPair, setKeyPairState] = useState<CryptoKeyPair | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [fingerprint, setFingerprint] = useState("");
  const [loading, setLoading] = useState(true);
  const [needsRestore, setNeedsRestore] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((value) => value + 1), []);

  useEffect(() => {
    let active = true;
    async function bootstrap() {
      setLoading(true); setError("");
      try {
        const supabase = createSupabaseBrowserClient();
        const localPair = await getKeyPair(user.id);
        const { data: existing, error: readError } = await supabase.from("profiles")
          .select("id,username,avatar_url,public_key").eq("id", user.id).maybeSingle();
        if (readError) throw readError;
        if (!localPair && existing?.public_key) {
          if (active) { setProfile(existing as Profile); setNeedsRestore(true); }
          return;
        }
        const pair = localPair ?? await generateKeyPair();
        if (!localPair) await saveKeyPair(user.id, pair);
        const publicKey = await exportPublicKey(pair.publicKey);
        const row = { id: user.id, username: existing?.username ?? user.username, avatar_url: existing?.avatar_url ?? null, public_key: publicKey };
        const { error: saveError } = await supabase.from("profiles").upsert(row, { onConflict: "id" });
        if (saveError) throw saveError;
        if (!active) return;
        setKeyPairState(pair); setProfile(row as Profile); setFingerprint(await publicKeyFingerprint(publicKey)); setNeedsRestore(false);
      } catch (cause) { if (active) setError(cause instanceof Error ? cause.message : "No pudimos preparar las claves de este dispositivo."); }
      finally { if (active) setLoading(false); }
    }
    void bootstrap();
    return () => { active = false; };
  }, [user.id, user.username, revision]);

  async function freshIdentity() {
    if (!window.confirm("Crear otra clave hace que los mensajes cifrados para la clave anterior ya no se puedan leer. ¿Querés continuar?")) return;
    const pair = await generateKeyPair(); await saveKeyPair(user.id, pair);
    const publicKey = await exportPublicKey(pair.publicKey);
    const { error: saveError } = await createSupabaseBrowserClient().from("profiles")
      .upsert({ id: user.id, username: user.username, avatar_url: null, public_key: publicKey }, { onConflict: "id" });
    if (saveError) throw saveError;
    reload();
  }

  async function restoreBackup(text: string, password: string) {
    const { publicKey } = await importEncryptedKeyBackup(user.id, text, password);
    const { error: saveError } = await createSupabaseBrowserClient().from("profiles").update({ public_key: publicKey }).eq("id", user.id);
    if (saveError) throw saveError;
    reload();
  }
  return { keyPair, profile, fingerprint, loading, needsRestore, error, freshIdentity, restoreBackup };
}

function Messenger({ initialUser }: { initialUser: UserSeed }) {
  const boot = useKeyBootstrap(initialUser);
  const { lockNow } = useAppLock();
  const [contacts, setContacts] = useState<Profile[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [roomKeyIds, setRoomKeyIds] = useState<Set<string>>(new Set());
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [activeChatKey, setActiveChatKey] = useState("");
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [dataError, setDataError] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [addContactOpen, setAddContactOpen] = useState(false);
  const [createRoomOpen, setCreateRoomOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [inviteRoom, setInviteRoom] = useState<Room | null>(null);
  const [knownPins, setKnownPins] = useState<Record<string, string>>({});
  const [deleteKind, setDeleteKind] = useState<"chat" | "room" | null>(null);
  const [typingLabel, setTypingLabel] = useState("");
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restorePassword, setRestorePassword] = useState("");
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreError, setRestoreError] = useState("");
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const typingChannelRef = useRef<RealtimeChannel | null>(null);
  const profileMapRef = useRef<Map<string, Profile>>(new Map());

  useEffect(() => {
    const ownProfile = boot.profile; const ownPair = boot.keyPair;
    if (!ownProfile || !ownPair) return;
    let disposed = false; let supabase: SupabaseClient | null = null; let messageChannel: RealtimeChannel | null = null;
    const channels: RealtimeChannel[] = [];
    const sharedKeys = new Map<string, Promise<CryptoKey>>();
    const localRoomKeys = new Map<string, Promise<CryptoKey | null>>();

    async function getDmKey(peerId: string): Promise<CryptoKey> {
      let pending = sharedKeys.get(peerId);
      if (!pending) {
        let peer = profileMapRef.current.get(peerId);
        if (!peer) {
          const { data, error } = await createSupabaseBrowserClient().from("profiles").select("id,username,avatar_url,public_key").eq("id", peerId).maybeSingle();
          if (error || !data) throw error ?? new Error("No encontramos la clave pública del contacto.");
          peer = data as Profile; profileMapRef.current.set(peerId, peer);
          setContacts((current) => current.some((item) => item.id === peerId) ? current : [...current, peer!]);
        }
        pending = importPublicKey(peer.public_key).then((publicKey) => deriveSharedSecret(ownPair!.privateKey, publicKey));
        sharedKeys.set(peerId, pending);
      }
      return pending;
    }

    function getRoomCryptoKey(roomId: string) {
      let pending = localRoomKeys.get(roomId);
      if (!pending) { pending = getRoomKey(initialUser.id, roomId); localRoomKeys.set(roomId, pending); }
      return pending;
    }

    async function decryptRow(row: DbMessage): Promise<ChatMessage> {
      try {
        let key: CryptoKey | null;
        if (row.room_id) key = await getRoomCryptoKey(row.room_id);
        else {
          const peerId = row.sender_id === initialUser.id ? row.receiver_id : row.sender_id;
          if (!peerId) throw new Error("Missing DM peer.");
          key = await getDmKey(peerId);
        }
        if (!key) return { ...row, payload: { type: "text", text: "[Room key unavailable — enter the room PIN]" } };
        return { ...row, payload: parsePayload(await decryptMessage(row.ciphertext, row.iv, key)) };
      } catch { return { ...row, payload: { type: "text", text: "[Unable to decrypt message]" } }; }
    }

    async function load() {
      setLoading(true); setDataError("");
      try {
        supabase = createSupabaseBrowserClient();
        const [contactResult, memberResult, directResult] = await Promise.all([
          supabase.from("contacts").select("contact_id").eq("owner_id", initialUser.id),
          supabase.from("room_members").select("room_id").eq("user_id", initialUser.id),
          supabase.from("messages").select("id,sender_id,receiver_id,room_id,ciphertext,iv,created_at")
            .is("room_id", null).or("sender_id.eq." + initialUser.id + ",receiver_id.eq." + initialUser.id)
            .order("created_at", { ascending: false }).limit(500),
        ]);
        if (contactResult.error) throw contactResult.error;
        if (memberResult.error) throw memberResult.error;
        if (directResult.error) throw directResult.error;
        const roomIds = (memberResult.data ?? []).map((row) => row.room_id as string);
        const [roomResult, groupResult] = await Promise.all([
          roomIds.length ? supabase.from("rooms").select("id,name,owner_id,wrapped_room_key,wrap_iv,wrap_salt,created_at").in("id", roomIds) : Promise.resolve({ data: [], error: null }),
          roomIds.length ? supabase.from("messages").select("id,sender_id,receiver_id,room_id,ciphertext,iv,created_at").in("room_id", roomIds).order("created_at", { ascending: false }).limit(1000) : Promise.resolve({ data: [], error: null }),
        ]);
        if (roomResult.error) throw roomResult.error;
        if (groupResult.error) throw groupResult.error;
        const dmRows = (directResult.data ?? []) as DbMessage[]; const roomRows = (groupResult.data ?? []) as DbMessage[];
        const peerIds = Array.from(new Set([
          ...(contactResult.data ?? []).map((row) => row.contact_id as string),
          ...dmRows.map((row) => row.sender_id === initialUser.id ? row.receiver_id : row.sender_id).filter((id): id is string => Boolean(id)),
          ...roomRows.map((row) => row.sender_id).filter((id) => id !== initialUser.id),
        ]));
        let profiles: Profile[] = [];
        if (peerIds.length) {
          const { data, error } = await supabase.from("profiles").select("id,username,avatar_url,public_key").in("id", peerIds);
          if (error) throw error; profiles = (data ?? []) as Profile[];
        }
        const loadedRooms = (roomResult.data ?? []) as Room[];
        profileMapRef.current = new Map(profiles.map((profile) => [profile.id, profile]));
        profileMapRef.current.set(initialUser.id, ownProfile as Profile);
        const rows = [...dmRows, ...roomRows].sort((a, b) => a.created_at.localeCompare(b.created_at));
        const history = await Promise.all(rows.map(decryptRow));
        if (disposed) return;
        const availableKeys = await Promise.all(loadedRooms.map(async (room) => [room.id, Boolean(await getRoomKey(initialUser.id, room.id))] as const));
        setRoomKeyIds(new Set(availableKeys.filter((entry) => entry[1]).map((entry) => entry[0])));
        setContacts(profiles); setRooms(loadedRooms); setMessages(history);
        const requestedRoom = new URLSearchParams(window.location.search).get("room");
        const firstRoom = loadedRooms.find((room) => room.id === requestedRoom);
        const firstDm = profiles.find((profile) => history.some((message) => message.room_id === null && (message.sender_id === profile.id || message.receiver_id === profile.id))) ?? profiles[0];
        setActiveChatKey((current) => current || (firstRoom ? "room:" + firstRoom.id : firstDm ? "dm:" + firstDm.id : loadedRooms[0] ? "room:" + loadedRooms[0].id : ""));
        setLoading(false);

        messageChannel = supabase.channel("message-feed:" + initialUser.id)
          .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, async (payload) => {
            const row = payload.new as DbMessage;
            if (!row.room_id && row.sender_id !== initialUser.id && row.receiver_id !== initialUser.id) return;
            const message = await decryptRow(row);
            if (!disposed) setMessages((current) => current.some((item) => item.id === message.id) ? current : [...current, message].sort((a, b) => a.created_at.localeCompare(b.created_at)));
          })
          .on("postgres_changes", { event: "DELETE", schema: "public", table: "messages" }, (payload) => {
            const old = payload.old as Partial<DbMessage>;
            if (old.id) setMessages((current) => current.filter((item) => item.id !== old.id));
          })
          .subscribe();
        channels.push(messageChannel);
      } catch (cause) {
        if (!disposed) { setDataError(cause instanceof Error ? cause.message : "No pudimos cargar tus chats."); setLoading(false); }
      }
    }
    void load();
    return () => { disposed = true; channels.forEach((channel) => { void supabase?.removeChannel(channel); }); };
  }, [boot.profile, boot.keyPair, initialUser.id]);

  const targets = useMemo<Target[]>(() => [
    ...contacts.map((profile): Target => ({ kind: "dm", key: "dm:" + profile.id, id: profile.id, name: "@" + profile.username, profile })),
    ...rooms.map((room): Target => ({ kind: "room", key: "room:" + room.id, id: room.id, name: room.name, room })),
  ], [contacts, rooms]);
  const activeTarget = targets.find((target) => target.key === activeChatKey) ?? null;
  const activeRoom = activeTarget?.kind === "room" ? activeTarget.room : null;
  const activePeer = activeTarget?.kind === "dm" ? activeTarget.profile : null;
  const activeMessages = useMemo(() => messages.filter((message) => activeTarget?.kind === "room"
    ? message.room_id === activeTarget.id
    : activeTarget?.kind === "dm" && message.room_id === null && ((message.sender_id === initialUser.id && message.receiver_id === activeTarget.id) || (message.sender_id === activeTarget.id && message.receiver_id === initialUser.id))), [activeTarget, initialUser.id, messages]);
  const latestByTarget = useMemo(() => {
    const result = new Map<string, ChatMessage>();
    for (const message of messages) {
      const key = message.room_id ? "room:" + message.room_id : "dm:" + (message.sender_id === initialUser.id ? message.receiver_id : message.sender_id);
      result.set(key, message);
    }
    return result;
  }, [initialUser.id, messages]);
  const sortedTargets = targets.filter((target) => !search.trim() || target.name.toLowerCase().includes(search.trim().replace(/^@/, "").toLowerCase()))
    .sort((a, b) => (latestByTarget.get(b.key)?.created_at ?? "").localeCompare(latestByTarget.get(a.key)?.created_at ?? ""));

  useEffect(() => { messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [activeMessages]);

  useEffect(() => {
    if (!rooms.length) return;
    const supabase = createSupabaseBrowserClient();
    const channels = rooms.map((room) => supabase.channel("room-events:" + room.id, { config: { broadcast: { self: false } } })
      .on("broadcast", { event: "room_deleted" }, () => {
        setRooms((current) => current.filter((item) => item.id !== room.id));
        setRoomKeyIds((current) => { const next = new Set(current); next.delete(room.id); return next; });
        setMessages((current) => current.filter((message) => message.room_id !== room.id));
        setActiveChatKey((current) => current === "room:" + room.id ? "" : current);
      }).subscribe());
    return () => channels.forEach((channel) => { void supabase.removeChannel(channel); });
  }, [rooms]);

  useEffect(() => {
    if (!activeTarget) return;
    const supabase = createSupabaseBrowserClient();
    const channelId = activeTarget.kind === "dm" ? dmStoragePrefix(initialUser.id, activeTarget.id) : activeTarget.id;
    const channel = supabase.channel("typing:" + channelId, { config: { broadcast: { self: false } } })
      .on("broadcast", { event: "typing" }, ({ payload }) => {
        if (payload?.userId === initialUser.id) return;
        setTypingLabel(payload?.isTyping ? "@" + String(payload.username ?? "usuario") + " is typing…" : "");
        if (payload?.isTyping) window.setTimeout(() => setTypingLabel(""), 2400);
      }).subscribe();
    typingChannelRef.current = channel;
    return () => { if (typingChannelRef.current === channel) typingChannelRef.current = null; void supabase.removeChannel(channel); setTypingLabel(""); };
  }, [activeChatKey, activeTarget, initialUser.id]);

  useEffect(() => {
    const channel = typingChannelRef.current;
    if (!channel || !activeTarget) return;
    const isTyping = Boolean(draft.trim());
    void channel.send({ type: "broadcast", event: "typing", payload: { userId: initialUser.id, username: initialUser.username, isTyping } });
    if (!isTyping) return;
    const timer = window.setTimeout(() => void channel.send({ type: "broadcast", event: "typing", payload: { userId: initialUser.id, username: initialUser.username, isTyping: false } }), 1300);
    return () => window.clearTimeout(timer);
  }, [draft, activeTarget, activeChatKey, initialUser.id, initialUser.username]);

  const selectTarget = useCallback((target: Target) => { setActiveChatKey(target.key); setSidebarOpen(false); setDraft(""); }, []);

  async function addContact(input: string) {
    const username = input.trim().replace(/^@/, "").toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(username)) throw new Error("Ingresá un @usuario válido.");
    const supabase = createSupabaseBrowserClient();
    const { data, error } = await supabase.rpc("lookup_profile_by_username", { requested_username: username });
    if (error) throw error;
    const profile = (Array.isArray(data) ? data[0] : data) as Profile | null;
    if (!profile) throw new Error("No encontramos ese @usuario.");
    const { error: saveError } = await supabase.from("contacts").upsert({ owner_id: initialUser.id, contact_id: profile.id }, { onConflict: "owner_id,contact_id", ignoreDuplicates: true });
    if (saveError) throw saveError;
    setContacts((current) => current.some((item) => item.id === profile.id) ? current : [...current, profile]);
    profileMapRef.current.set(profile.id, profile); setActiveChatKey("dm:" + profile.id); setAddContactOpen(false);
  }

  async function createGroup(name: string, pin: string) {
    if (!/^\d{4}$/.test(pin)) throw new Error("El PIN de sala debe tener exactamente 4 dígitos.");
    const id = window.crypto.randomUUID(); const roomKey = await generateRoomKey();
    const salt = bytesToBase64(window.crypto.getRandomValues(new Uint8Array(16)));
    const wrapped = await wrapRoomKey(roomKey, pin, salt);
    const verifier = await deriveRoomPinVerifier(pin, salt, id);
    const { data, error } = await createSupabaseBrowserClient().rpc("create_encrypted_room", {
      requested_room_id: id, room_name: name.trim(), wrapped_room_key: wrapped.wrappedRoomKey,
      wrap_iv: wrapped.wrapIv, wrap_salt: wrapped.wrapSalt, pin_verifier: verifier,
    });
    if (error) throw error;
    if (!data) throw new Error("No se pudo crear la sala.");
    await saveRoomKey(initialUser.id, id, roomKey);
    const room: Room = { id, name: name.trim(), owner_id: initialUser.id, wrapped_room_key: wrapped.wrappedRoomKey, wrap_iv: wrapped.wrapIv, wrap_salt: wrapped.wrapSalt, created_at: new Date().toISOString() };
    setRooms((current) => [room, ...current]); setRoomKeyIds((current) => new Set(current).add(id));
    setKnownPins((current) => ({ ...current, [id]: pin })); setActiveChatKey("room:" + id); setCreateRoomOpen(false);
  }

  async function getTargetKey(target: Target): Promise<CryptoKey> {
    if (target.kind === "room") {
      const key = await getRoomKey(initialUser.id, target.id);
      if (!key) throw new Error("Ingresá el PIN de la sala para desbloquear su clave.");
      return key;
    }
    if (!boot.keyPair) throw new Error("Falta la clave privada local.");
    return deriveSharedSecret(boot.keyPair.privateKey, await importPublicKey(target.profile.public_key));
  }

  const loadActiveKey = useCallback(() => activeTarget ? getTargetKey(activeTarget) : Promise.reject(new Error("No hay un chat activo.")), [activeTarget, boot.keyPair]);

  async function postPayload(payload: MessagePayload, keepBusy = false): Promise<boolean> {
    if (!activeTarget || !boot.keyPair) return false;
    setSending(true); setDataError("");
    try {
      const key = await getTargetKey(activeTarget); const encrypted = await encryptMessage(JSON.stringify(payload), key);
      const row = { sender_id: initialUser.id, receiver_id: activeTarget.kind === "dm" ? activeTarget.id : null, room_id: activeTarget.kind === "room" ? activeTarget.id : null, ciphertext: encrypted.ciphertext, iv: encrypted.iv };
      const { data, error } = await createSupabaseBrowserClient().from("messages").insert(row).select("id,sender_id,receiver_id,room_id,ciphertext,iv,created_at").single();
      if (error) throw error;
      setMessages((current) => current.some((item) => item.id === data.id) ? current : [...current, { ...(data as DbMessage), payload }].sort((a, b) => a.created_at.localeCompare(b.created_at)));
      setDraft(""); return true;
    } catch (cause) { setDataError(cause instanceof Error ? cause.message : "No pudimos enviar el mensaje."); return false; }
    finally { if (!keepBusy) setSending(false); }
  }

  async function sendText() { const text = draft.trim(); if (text) await postPayload({ type: "text", text }); }

  async function sendFile(file: File) {
    if (!activeTarget) return;
    if (file.size > MAX_FILE_BYTES) { setDataError("El archivo supera el límite de 15 MB."); return; }
    setSending(true); setDataError(""); let uploadedPath = "";
    try {
      const key = await getTargetKey(activeTarget); const encryptedFile = await encryptBytes(new Uint8Array(await file.arrayBuffer()), key);
      const safeName = file.name.replace(/[\\/]/g, "_"); const objectId = window.crypto.randomUUID();
      const path = activeTarget.kind === "room" ? "rooms/" + activeTarget.id + "/" + objectId + "_" + safeName : dmStoragePrefix(initialUser.id, activeTarget.id) + "/" + objectId + "_" + safeName;
      const blob = new Blob([encryptedFile.ciphertext.buffer as ArrayBuffer], { type: "application/octet-stream" });
      const { error } = await createSupabaseBrowserClient().storage.from(BUCKET).upload(path, blob, { contentType: "application/octet-stream", upsert: false });
      if (error) throw error;
      uploadedPath = path;
      const payload: MessagePayload = { type: "file", text: draft.trim() || undefined, filePath: path, fileIv: encryptedFile.iv, fileName: file.name, mimeType: file.type || "application/octet-stream", fileSize: file.size };
      if (!await postPayload(payload, true)) await createSupabaseBrowserClient().storage.from(BUCKET).remove([uploadedPath]);
    } catch (cause) {
      if (uploadedPath) await createSupabaseBrowserClient().storage.from(BUCKET).remove([uploadedPath]);
      setDataError(cause instanceof Error ? cause.message : "No pudimos cifrar o subir el archivo.");
    } finally { setSending(false); if (fileInputRef.current) fileInputRef.current.value = ""; }
  }

  async function removeStoragePrefix(prefix: string) {
    const supabase = createSupabaseBrowserClient(); const paths: string[] = []; let offset = 0;
    while (true) {
      const { data, error } = await supabase.storage.from(BUCKET).list(prefix, { limit: 100, offset });
      if (error) throw error;
      const entries = data ?? [];
      for (const item of entries) {
        const path = prefix + "/" + item.name;
        if (item.id === null) paths.push(...await collectStoragePaths(supabase, path)); else paths.push(path);
      }
      if (entries.length < 100) break;
      offset += 100;
    }
    for (let index = 0; index < paths.length; index += 100) {
      const { error } = await supabase.storage.from(BUCKET).remove(paths.slice(index, index + 100));
      if (error) throw error;
    }
  }

  async function deleteOneMessage(message: ChatMessage) {
    try {
      if (message.payload.type === "file") {
        const { error } = await createSupabaseBrowserClient().storage.from(BUCKET).remove([message.payload.filePath]);
        if (error) throw error;
      }
      const { error } = await createSupabaseBrowserClient().from("messages").delete().eq("id", message.id);
      if (error) throw error;
    } catch (cause) { setDataError(cause instanceof Error ? cause.message : "No pudimos borrar el mensaje."); }
  }

  async function broadcastRoomDeleted(roomId: string) {
    const supabase = createSupabaseBrowserClient(); const channel = supabase.channel("room-events:" + roomId, { config: { broadcast: { self: false } } });
    let subscribed = false;
    await new Promise<void>((resolve) => {
      const timeout = window.setTimeout(resolve, 2200);
      channel.subscribe((status) => { if (status === "SUBSCRIBED") { subscribed = true; window.clearTimeout(timeout); resolve(); } });
    });
    if (subscribed) await channel.send({ type: "broadcast", event: "room_deleted", payload: { roomId } });
    await supabase.removeChannel(channel);
  }

  async function deleteWholeChat() {
    if (!activeTarget) return;
    setDataError("");
    try {
      const supabase = createSupabaseBrowserClient();
      if (activeTarget.kind === "room") {
        await removeStoragePrefix("rooms/" + activeTarget.id);
        const { error } = await supabase.from("rooms").delete().eq("id", activeTarget.id);
        if (error) throw error;
        await broadcastRoomDeleted(activeTarget.id);
        setRooms((current) => current.filter((room) => room.id !== activeTarget.id));
        setRoomKeyIds((current) => { const next = new Set(current); next.delete(activeTarget.id); return next; });
        setMessages((current) => current.filter((message) => message.room_id !== activeTarget.id));
      } else {
        await removeStoragePrefix(dmStoragePrefix(initialUser.id, activeTarget.id));
        const a = initialUser.id; const b = activeTarget.id;
        const { error } = await supabase.from("messages").delete().is("room_id", null)
          .or("and(sender_id.eq." + a + ",receiver_id.eq." + b + "),and(sender_id.eq." + b + ",receiver_id.eq." + a + ")");
        if (error) throw error;
        setMessages((current) => current.filter((message) => !((message.sender_id === a && message.receiver_id === b) || (message.sender_id === b && message.receiver_id === a))));
      }
      setActiveChatKey(""); setDeleteKind(null);
    } catch (cause) { setDataError(cause instanceof Error ? cause.message : "No pudimos eliminar el chat."); }
  }

  async function signOut() { await createSupabaseBrowserClient().auth.signOut(); window.location.assign("/login"); }

  if (boot.loading) return <FullScreenState title="Preparando claves" detail="Guardamos la clave local antes de abrir tus chats." error={false} />;
  if (boot.error) return <FullScreenState title="No se pudieron preparar tus claves" detail={boot.error} error />;
  if (boot.needsRestore) return <KeyRestoreGate
    file={restoreFile} password={restorePassword} busy={restoreBusy} error={restoreError}
    onFile={setRestoreFile} onPassword={setRestorePassword}
    onRestore={async () => {
      if (!restoreFile) return; setRestoreBusy(true); setRestoreError("");
      try { await boot.restoreBackup(await restoreFile.text(), restorePassword); }
      catch (cause) { setRestoreError(cause instanceof Error ? cause.message : "No pudimos importar el backup."); }
      finally { setRestoreBusy(false); }
    }}
    onFresh={async () => {
      setRestoreBusy(true); setRestoreError("");
      try { await boot.freshIdentity(); }
      catch (cause) { setRestoreError(cause instanceof Error ? cause.message : "No pudimos crear una clave nueva."); }
      finally { setRestoreBusy(false); }
    }}
  />;
  if (!boot.profile || !boot.keyPair) return <FullScreenState title="Falta la clave local" detail="Recargá la página para volver a inicializar la cuenta." error />;

  const activeHasRoomKey = activeRoom ? roomKeyIds.has(activeRoom.id) : true;
  const visibleSidebar = sidebarOpen || !activeTarget;

  return <main className="h-dvh min-h-[520px] overflow-hidden bg-[#0e1621] p-0 text-[#f4f7fa] sm:p-3 md:p-5">
    <div className="mx-auto flex h-full max-w-[1440px] overflow-hidden border border-white/[0.06] bg-[#17212b] shadow-2xl shadow-black/25 sm:rounded-2xl">
      <aside className={(visibleSidebar ? "flex" : "hidden") + " w-full shrink-0 flex-col border-r border-white/[0.055] bg-[#17212b] md:flex md:w-[340px] lg:w-[370px]"}>
        <div className="border-b border-white/[0.055] px-4 pb-4 pt-4 sm:px-5 sm:pt-5">
          <div className="mb-5 flex items-center justify-between"><div className="flex min-w-0 items-center gap-3"><div className="grid h-10 w-10 place-items-center rounded-[14px] bg-gradient-to-br from-[#36b8ef] to-[#2386c5] text-white"><MessageCircle size={19} fill="currentColor" /></div><div><p className="font-semibold">cipherchat</p><p className="text-[11px] text-slate-500">mensajes privados</p></div></div>
            <div className="flex items-center gap-1"><button onClick={() => setAddContactOpen(true)} title="Agregar @usuario" className="grid h-9 w-9 place-items-center rounded-xl text-slate-400 hover:bg-white/[0.06] hover:text-white"><UserPlus size={17} /></button><button onClick={() => setCreateRoomOpen(true)} title="Crear grupo" className="grid h-9 w-9 place-items-center rounded-xl text-slate-400 hover:bg-white/[0.06] hover:text-white"><UsersRound size={17} /></button><button onClick={() => setSettingsOpen(true)} title="Configuración" className="grid h-9 w-9 place-items-center rounded-xl text-slate-400 hover:bg-white/[0.06] hover:text-white"><Settings size={17} /></button><button onClick={() => void signOut()} title="Cerrar sesión" className="grid h-9 w-9 place-items-center rounded-xl text-slate-400 hover:bg-white/[0.06] hover:text-white"><LogOut size={17} /></button></div>
          </div>
          <div className="flex items-center gap-3 rounded-2xl border border-sky-300/[0.12] bg-[#1d2c39] px-3 py-3"><Avatar name={boot.profile.username} own /><div className="min-w-0 flex-1"><div className="flex items-center gap-1.5"><p className="truncate text-sm font-medium">@{boot.profile.username}</p><ShieldCheck size={13} className="text-emerald-400" /></div><p title={boot.fingerprint} className="mt-0.5 truncate font-mono text-[10px] text-slate-500">Clave · {boot.fingerprint}</p></div><button onClick={lockNow} title="Bloquear ahora" className="grid h-7 w-7 place-items-center rounded-full bg-emerald-400/[0.09] text-emerald-400"><LockKeyhole size={13} /></button></div>
          <label className="mt-4 flex h-10 items-center gap-2.5 rounded-xl bg-[#0e1823] px-3 text-slate-500 focus-within:ring-1 focus-within:ring-sky-400/40"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar chats" className="min-w-0 flex-1 bg-transparent text-[13px] text-slate-200 outline-none placeholder:text-slate-500" />{search && <button onClick={() => setSearch("")} aria-label="Limpiar" className="text-slate-500 hover:text-white"><X size={14} /></button>}</label>
          <div className="mt-3 flex gap-2"><button onClick={() => setAddContactOpen(true)} className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/[0.06] text-xs text-slate-300 hover:bg-white/[0.05]"><Plus size={14} /> Contacto</button><button onClick={() => setCreateRoomOpen(true)} className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/[0.06] text-xs text-slate-300 hover:bg-white/[0.05]"><UsersRound size={14} /> Grupo</button></div>
        </div>
        <div className="scrollbar-thin flex-1 overflow-y-auto"><div className="px-5 pb-2 pt-4 text-[10px] font-semibold uppercase tracking-[0.15em] text-slate-500">Chats <span className="ml-1 text-slate-600">{sortedTargets.length}</span></div>
          {loading ? <SkeletonList /> : sortedTargets.length ? sortedTargets.map((target) => {
            const latest = latestByTarget.get(target.key); const preview = latest ? latest.payload.type === "file" ? "📎 " + latest.payload.fileName : latest.payload.text : target.kind === "room" ? "Sala cifrada" : "Iniciá una conversación";
            return <button key={target.key} onClick={() => selectTarget(target)} className={"flex w-full items-center gap-3 px-4 py-3 text-left transition " + (activeChatKey === target.key ? "bg-[#233747]" : "hover:bg-white/[0.035]")}>
              <Avatar name={target.name} room={target.kind === "room"} large /><div className="min-w-0 flex-1 border-b border-white/[0.035] pb-3 pt-0.5"><div className="flex items-center justify-between gap-2"><p className="truncate text-[14px] font-medium text-slate-100">{target.name}</p><span className="shrink-0 text-[10px] text-slate-500">{latest ? formatTime(latest.created_at) : ""}</span></div><div className="mt-1 flex items-center gap-1.5"><LockKeyhole size={11} className="text-sky-500/80" /><p className="truncate text-[12px] text-slate-400">{preview}</p></div></div>
            </button>;
          }) : <div className="px-7 py-12 text-center"><div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-white/[0.04] text-slate-500"><MessageCircle size={20} /></div><p className="text-sm text-slate-300">{search ? "No encontramos chats" : "Todavía no hay chats"}</p><p className="mt-1.5 text-xs leading-5 text-slate-500">Agregá un @usuario exacto o creá un grupo cifrado.</p></div>}
        </div>
        <div className="flex items-center gap-2 border-t border-white/[0.055] px-5 py-3 text-[10px] text-slate-500"><ShieldEllipsis size={14} className="text-emerald-500" /><span>Claves privadas guardadas localmente</span></div>
      </aside>

      <section className={(visibleSidebar ? "hidden" : "flex") + " min-w-0 flex-1 flex-col md:flex"}>
        {activeTarget ? <>
          <header className="flex min-h-[68px] shrink-0 items-center gap-3 border-b border-white/[0.055] bg-[#17212b] px-3 sm:min-h-[76px] sm:px-5"><button onClick={() => setSidebarOpen(true)} aria-label="Volver" className="-ml-1 grid h-9 w-9 place-items-center rounded-xl text-slate-400 hover:bg-white/[0.06] md:hidden"><ArrowLeft size={19} /></button><Avatar name={activeTarget.name} room={activeTarget.kind === "room"} /><div className="min-w-0 flex-1"><p className="truncate text-[14px] font-medium">{activeTarget.name}</p><p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-emerald-400">{typingLabel || <><LockKeyhole size={11} /> Cifrado de extremo a extremo</>}</p></div>{activeRoom && <button onClick={() => setInviteRoom(activeRoom)} title="Invitar" className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 hover:bg-white/[0.06] hover:text-white"><Share2 size={16} /></button>}{activeRoom?.owner_id === initialUser.id && <button onClick={() => setDeleteKind("room")} title="Eliminar grupo para todos" className="grid h-9 w-9 place-items-center rounded-lg text-rose-300/80 hover:bg-rose-300/[0.08]"><Trash2 size={16} /></button>}{activePeer && <button onClick={() => setDeleteKind("chat")} title="Eliminar chat para todos" className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 hover:bg-rose-300/[0.08] hover:text-rose-200"><Trash2 size={16} /></button>}<button aria-label="Más opciones" className="grid h-9 w-9 place-items-center rounded-xl text-slate-400 hover:bg-white/[0.06]"><MoreHorizontal size={19} /></button></header>
          <div className="chat-wallpaper scrollbar-thin flex-1 overflow-y-auto px-3 py-5 sm:px-6 sm:py-7"><div className="mx-auto flex min-h-full max-w-[820px] flex-col justify-end"><div className="mx-auto mb-6 max-w-[320px] rounded-xl border border-sky-200/[0.06] bg-[#17212b]/85 px-4 py-2.5 text-center text-[11px] leading-[1.55] text-slate-400"><LockKeyhole size={12} className="mr-1 inline text-sky-400" /> El texto y los archivos se cifran antes de salir del dispositivo.</div>{activeRoom && !activeHasRoomKey && <div className="mx-auto mb-5 rounded-xl border border-amber-300/10 bg-amber-300/[0.05] px-4 py-3 text-center"><p className="text-xs text-amber-200">Desbloqueá esta sala en este dispositivo.</p><a href={"/join/" + activeRoom.id} className="mt-2 inline-flex items-center gap-1.5 text-xs text-sky-300"><LockKeyhole size={13} /> Ingresar el PIN</a></div>}{activeMessages.length === 0 && <div className="my-4 text-center"><span className="rounded-full border border-white/[0.06] bg-[#17212b]/70 px-3 py-1.5 text-[11px] text-slate-400">Hoy</span><p className="mt-5 text-sm text-slate-400">Empezá una conversación cifrada.</p></div>}<div className="space-y-1.5">{activeMessages.map((message, index) => {
            const outgoing = message.sender_id === initialUser.id; const prior = activeMessages[index - 1]; const grouped = prior?.sender_id === message.sender_id; const canDelete = outgoing || Boolean(activeRoom && activeRoom.owner_id === initialUser.id); const sender = profileMapRef.current.get(message.sender_id);
            return <div key={message.id} className={"group flex " + (outgoing ? "justify-end" : "justify-start") + " " + (grouped ? "mt-0.5" : "mt-2")}><div className={"relative max-w-[88%] rounded-[17px] px-3.5 py-2 sm:max-w-[78%] sm:px-4 " + (outgoing ? "rounded-br-[5px] bg-[#2b5278] text-white" : "rounded-bl-[5px] bg-[#182533] text-slate-100")}>{activeRoom && !outgoing && <p className="mb-1 text-[10px] font-medium text-sky-300">@{sender?.username ?? "miembro"}</p>}{message.payload.type === "file" ? <AttachmentView payload={message.payload} loadKey={loadActiveKey} /> : <p className="whitespace-pre-wrap break-words text-[13.5px] leading-[1.5]">{message.payload.text}</p>}{message.payload.type === "file" && message.payload.text && <p className="mt-2 whitespace-pre-wrap break-words text-[13px]">{message.payload.text}</p>}<div className={"mt-1 flex items-center justify-end gap-1.5 text-[9px] " + (outgoing ? "text-sky-100/65" : "text-slate-500")}><span>{formatTime(message.created_at)}</span>{outgoing && <CheckCheck size={13} className="text-sky-200/80" />}</div>{canDelete && <button onClick={() => void deleteOneMessage(message)} title="Borrar mensaje" className="absolute -top-2 right-1 hidden h-6 w-6 place-items-center rounded-full border border-white/[0.08] bg-[#17212b] text-slate-300 shadow group-hover:grid"><Trash2 size={12} /></button>}</div></div>;
          })}</div><div ref={messagesEndRef} /></div></div>
          {dataError && <div role="alert" className="mx-4 mb-2 rounded-lg border border-rose-300/15 bg-rose-300/[0.07] px-3 py-2 text-xs text-rose-200 sm:mx-6">{dataError}</div>}
          <div className="shrink-0 border-t border-white/[0.055] bg-[#17212b] px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 sm:px-6 sm:py-4"><div className="mx-auto flex max-w-[850px] items-end gap-2 rounded-2xl border border-white/[0.055] bg-[#0e1823] px-2 py-2 sm:gap-3 sm:px-3"><input ref={fileInputRef} type="file" accept="image/*,application/pdf,audio/*,*/*" onChange={(event) => { const file = event.target.files?.[0]; if (file) void sendFile(file); }} className="hidden" /><button onClick={() => fileInputRef.current?.click()} title="Adjuntar archivo (máximo 15 MB)" className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-slate-500 hover:bg-white/[0.05] hover:text-slate-200"><Paperclip size={18} /></button><textarea value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void sendText(); } }} rows={1} placeholder="Escribí un mensaje…" className="max-h-32 min-h-[38px] flex-1 resize-y bg-transparent px-1 py-2 text-[13px] leading-5 text-slate-100 outline-none placeholder:text-slate-500" /><button onClick={() => void sendText()} disabled={!draft.trim() || sending} aria-label="Enviar" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#2aabee] text-white transition hover:bg-[#36b4f6] disabled:cursor-not-allowed disabled:bg-white/[0.06] disabled:text-slate-600">{sending ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Send size={17} />}</button></div><p className="mx-auto mt-2 hidden max-w-[850px] text-center text-[10px] text-slate-600 sm:block">Enter para enviar · Shift + Enter para nueva línea · Archivos cifrados hasta 15 MB</p></div>
        </> : <div className="hidden flex-1 flex-col items-center justify-center bg-[#0e1621] text-center md:flex"><div className="grid h-16 w-16 place-items-center rounded-[22px] border border-white/[0.06] bg-[#17212b] text-sky-400"><MessageCircle size={27} /></div><h2 className="mt-5 text-base font-medium text-slate-200">Tus mensajes, en privado</h2><p className="mt-2 max-w-xs text-sm leading-6 text-slate-500">Agregá un @usuario o creá un grupo para empezar.</p></div>}
      </section>
    </div>
    {addContactOpen && <AddContactModal onClose={() => setAddContactOpen(false)} onAdd={addContact} />}
    {createRoomOpen && <CreateRoomModal onClose={() => setCreateRoomOpen(false)} onCreate={createGroup} />}
    {settingsOpen && <SettingsModal userId={initialUser.id} onClose={() => setSettingsOpen(false)} />}
    {inviteRoom && <RoomInviteModal room={inviteRoom} knownPin={knownPins[inviteRoom.id] ?? ""} onClose={() => setInviteRoom(null)} />}
    {deleteKind && <ConfirmModal title={deleteKind === "room" ? "Eliminar grupo para todos" : "Eliminar chat para todos"} detail={deleteKind === "room" ? "Se borrarán la sala, sus mensajes y los archivos cifrados. Los miembros conectados recibirán el aviso." : "Se borrarán los mensajes y archivos de este chat para ambas personas."} confirmLabel="Eliminar para todos" onCancel={() => setDeleteKind(null)} onConfirm={() => void deleteWholeChat()} />}
  </main>;
}

async function collectStoragePaths(supabase: SupabaseClient, prefix: string): Promise<string[]> {
  const paths: string[] = []; let offset = 0;
  while (true) {
    const { data, error } = await supabase.storage.from(BUCKET).list(prefix, { limit: 100, offset });
    if (error) throw error;
    const rows = data ?? [];
    for (const row of rows) { const path = prefix + "/" + row.name; if (row.id === null) paths.push(...await collectStoragePaths(supabase, path)); else paths.push(path); }
    if (rows.length < 100) break; offset += 100;
  }
  return paths;
}

function Avatar({ name, own = false, room = false, large = false }: { name: string; own?: boolean; room?: boolean; large?: boolean }) {
  const initials = name.replace(/^@/, "").split(/[\\s._-]+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "?";
  return <div className={"grid shrink-0 place-items-center rounded-full font-medium " + (large ? "h-11 w-11 text-[13px]" : "h-10 w-10 text-[12px]") + " " + (own ? "bg-gradient-to-br from-[#387da7] to-[#315779] text-sky-50" : room ? "bg-gradient-to-br from-[#635b8b] to-[#403b67] text-violet-50" : "bg-gradient-to-br from-[#395b74] to-[#263d52] text-sky-100")}>{room ? <UsersRound size={16} /> : initials}</div>;
}

function SkeletonList() {
  return <div className="space-y-1 px-3 py-2">{[0, 1, 2, 3].map((item) => <div key={item} className="flex animate-pulse gap-3 rounded-xl px-2 py-3"><div className="h-11 w-11 rounded-full bg-white/[0.05]" /><div className="flex-1 space-y-2 py-1"><div className="h-3 w-1/2 rounded bg-white/[0.05]" /><div className="h-2.5 w-3/4 rounded bg-white/[0.04]" /></div></div>)}</div>;
}
