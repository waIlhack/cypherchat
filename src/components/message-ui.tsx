"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Copy, Download, File, KeyRound, LockKeyhole, Paperclip, Share2, ShieldCheck, Trash2, UsersRound, X } from "lucide-react";
import { decryptBytes } from "@/lib/crypto";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

const BUCKET = "encrypted-attachments";

export function AddContactModal({ onClose, onAdd }: { onClose: () => void; onAdd: (username: string) => Promise<void> }) {
  const [username, setUsername] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    try { await onAdd(username); } catch (cause) { setError(cause instanceof Error ? cause.message : "No encontramos ese contacto."); }
    finally { setBusy(false); }
  }
  return <Modal title="Agregar contacto" subtitle="La búsqueda es exacta; no hay un directorio público." onClose={onClose}>
    <form onSubmit={(event) => void submit(event)} className="space-y-3">
      <label className="block text-xs text-slate-400">@usuario<input autoFocus required maxLength={25} value={username} onChange={(event) => setUsername(event.target.value)} placeholder="@luc" className="mt-2 h-11 w-full rounded-lg border border-white/[0.08] bg-[#0e1823] px-3 text-sm text-white outline-none focus:border-sky-400/50" /></label>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <ModalActions onClose={onClose} busy={busy} label="Buscar y agregar" />
    </form>
  </Modal>;
}

export function CreateRoomModal({ onClose, onCreate }: { onClose: () => void; onCreate: (name: string, pin: string) => Promise<void> }) {
  const [name, setName] = useState(""); const [pin, setPin] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    try { await onCreate(name, pin); } catch (cause) { setError(cause instanceof Error ? cause.message : "No pudimos crear la sala."); }
    finally { setBusy(false); }
  }
  return <Modal title="Crear grupo cifrado" subtitle="La clave de sala se envuelve con el PIN en tu navegador." onClose={onClose}>
    <form onSubmit={(event) => void submit(event)} className="space-y-3">
      <label className="block text-xs text-slate-400">Nombre del grupo<input autoFocus required minLength={1} maxLength={60} value={name} onChange={(event) => setName(event.target.value)} placeholder="Equipo cercano" className="mt-2 h-11 w-full rounded-lg border border-white/[0.08] bg-[#0e1823] px-3 text-sm text-white outline-none focus:border-sky-400/50" /></label>
      <label className="block text-xs text-slate-400">PIN numérico de 4 dígitos<input required inputMode="numeric" pattern="[0-9]{4}" maxLength={4} minLength={4} value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="4829" className="mt-2 h-11 w-full rounded-lg border border-white/[0.08] bg-[#0e1823] px-3 text-center font-mono text-lg tracking-[0.4em] text-white outline-none focus:border-sky-400/50" /></label>
      <p className="text-[11px] leading-5 text-slate-500">Compartí el enlace y el PIN por separado. Los miembros necesitan ambos para abrir la sala.</p>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <ModalActions onClose={onClose} busy={busy} label="Crear grupo" />
    </form>
  </Modal>;
}

export function RoomInviteModal({ room, knownPin, onClose }: { room: { id: string; name: string }; knownPin: string; onClose: () => void }) {
  const [pin, setPin] = useState(knownPin); const [notice, setNotice] = useState("");
  const link = typeof window === "undefined" ? "" : window.location.origin + "/join/" + room.id;
  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); setNotice("Copiado al portapapeles."); }
    catch { setNotice("No se pudo copiar. Seleccioná el texto y copialo."); }
  }
  return <Modal title="Invitar al grupo" subtitle={"Compartí la invitación de " + room.name + "."} onClose={onClose}>
    <div className="space-y-3">
      <label className="block text-xs text-slate-400">Enlace<input readOnly value={link} onFocus={(event) => event.currentTarget.select()} className="mt-2 h-10 w-full rounded-lg border border-white/[0.08] bg-[#0e1823] px-3 text-xs text-slate-200 outline-none" /></label>
      <button onClick={() => void copy(link)} className="flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-white/[0.08] text-sm text-slate-200 hover:bg-white/[0.05]"><Copy size={14} /> Copiar enlace</button>
      <label className="block text-xs text-slate-400">PIN de 4 dígitos<input inputMode="numeric" pattern="[0-9]{4}" maxLength={4} value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="Ingresá el PIN para incluirlo" className="mt-2 h-10 w-full rounded-lg border border-white/[0.08] bg-[#0e1823] px-3 text-center font-mono tracking-[0.4em] text-white outline-none" /></label>
      <div className="rounded-lg bg-[#0e1823] p-3"><p className="mb-1 text-[10px] uppercase tracking-wider text-slate-500">Texto para compartir</p><p className="break-all font-mono text-[11px] leading-5 text-slate-300">{link}<br />PIN: {pin || "••••"}</p></div>
      <button disabled={!/^\d{4}$/.test(pin)} onClick={() => void copy(link + "\nPIN: " + pin)} className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#2aabee] text-sm font-medium text-white disabled:opacity-40"><Share2 size={14} /> Copiar enlace + PIN</button>
      {notice && <p role="status" className="text-center text-xs text-emerald-300">{notice}</p>}
    </div>
  </Modal>;
}

export function ConfirmModal({ title, detail, confirmLabel, onCancel, onConfirm }: { title: string; detail: string; confirmLabel: string; onCancel: () => void; onConfirm: () => void }) {
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm" role="alertdialog" aria-modal="true"><div className="w-full max-w-[420px] rounded-2xl border border-white/[0.08] bg-[#17212b] p-6 shadow-2xl"><div className="mb-4 grid h-11 w-11 place-items-center rounded-xl bg-rose-300/[0.08] text-rose-300"><Trash2 size={19} /></div><h2 className="text-lg font-semibold">{title}</h2><p className="mt-2 text-sm leading-6 text-slate-400">{detail}</p><div className="mt-6 flex justify-end gap-2"><button onClick={onCancel} className="rounded-lg px-4 py-2 text-sm text-slate-300 hover:bg-white/[0.06]">Cancelar</button><button onClick={onConfirm} className="rounded-lg bg-rose-500/90 px-4 py-2 text-sm font-medium text-white hover:bg-rose-500">{confirmLabel}</button></div></div></div>;
}

export function AttachmentView({ payload, loadKey }: { payload: { filePath: string; fileIv: string; fileName: string; mimeType: string; fileSize: number }; loadKey: () => Promise<CryptoKey> }) {
  const [url, setUrl] = useState(""); const [error, setError] = useState(""); const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true; let objectUrl = "";
    async function decryptAttachment() {
      try {
        const { data, error: downloadError } = await createSupabaseBrowserClient().storage.from(BUCKET).download(payload.filePath);
        if (downloadError) throw downloadError;
        const key = await loadKey();
        const plaintext = await decryptBytes(new Uint8Array(await data.arrayBuffer()), payload.fileIv, key);
        objectUrl = URL.createObjectURL(new Blob([plaintext.buffer as ArrayBuffer], { type: payload.mimeType || "application/octet-stream" }));
        if (active) setUrl(objectUrl);
      } catch (cause) { if (active) setError(cause instanceof Error ? cause.message : "No pudimos abrir el archivo."); }
      finally { if (active) setLoading(false); }
    }
    void decryptAttachment();
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [loadKey, payload.fileIv, payload.filePath, payload.mimeType]);
  if (loading) return <div className="flex min-w-[180px] items-center gap-2 py-2 text-xs text-slate-400"><span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" /> Descifrando archivo…</div>;
  if (error || !url) return <p className="max-w-[240px] text-xs text-rose-200">{error || "No se pudo abrir el archivo."}</p>;
  const size = payload.fileSize < 1048576 ? Math.round(payload.fileSize / 1024) + " KB" : (payload.fileSize / 1048576).toFixed(1) + " MB";
  if (payload.mimeType.startsWith("image/")) return <a href={url} target="_blank" rel="noreferrer" className="block max-w-[320px]"><img src={url} alt={payload.fileName} className="max-h-[320px] max-w-full rounded-lg object-contain" /><p className="mt-1 truncate text-[10px] text-slate-300">{payload.fileName} · {size}</p></a>;
  if (payload.mimeType.startsWith("audio/")) return <div className="min-w-[220px]"><audio controls src={url} className="max-w-full" /><p className="mt-1 truncate text-[10px] text-slate-300">{payload.fileName}</p></div>;
  return <a href={url} target="_blank" rel="noreferrer" download={payload.fileName} className="flex min-w-[220px] items-center gap-3 rounded-lg bg-black/10 px-3 py-2.5 hover:bg-black/20"><div className="grid h-9 w-9 place-items-center rounded-lg bg-white/[0.08] text-sky-200"><File size={17} /></div><div className="min-w-0"><p className="truncate text-xs font-medium">{payload.fileName}</p><p className="text-[10px] text-slate-400">{payload.mimeType === "application/pdf" ? "PDF" : "Archivo"} · {size}</p></div><Download size={14} className="ml-auto shrink-0 text-slate-400" /></a>;
}

export function KeyRestoreGate({ file, password, busy, error, onFile, onPassword, onRestore, onFresh }: { file: File | null; password: string; busy: boolean; error: string; onFile: (file: File | null) => void; onPassword: (password: string) => void; onRestore: () => Promise<void>; onFresh: () => Promise<void> }) {
  return <main className="flex min-h-dvh items-center justify-center bg-[#0e1621] px-5 text-white"><div className="w-full max-w-[480px] rounded-[24px] border border-white/[0.08] bg-[#17212b] p-7 shadow-2xl"><div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-amber-300/[0.08] text-amber-200"><KeyRound size={22} /></div><h1 className="mt-5 text-center text-xl font-semibold">Restaurá tu clave local</h1><p className="mt-2 text-center text-sm leading-6 text-slate-400">Esta cuenta ya tiene una clave pública, pero este dispositivo no tiene su clave privada. Importá el backup cifrado para seguir leyendo los chats.</p><form onSubmit={(event) => { event.preventDefault(); void onRestore(); }} className="mt-5 space-y-3"><input required type="file" accept="application/json,.json" onChange={(event) => onFile(event.target.files?.[0] ?? null)} className="h-10 w-full rounded-lg border border-white/[0.08] bg-[#0e1823] px-2 py-1.5 text-xs text-slate-400" /><input required minLength={12} type="password" value={password} onChange={(event) => onPassword(event.target.value)} placeholder="Contraseña del backup (12+ caracteres)" className="h-11 w-full rounded-lg border border-white/[0.08] bg-[#0e1823] px-3 text-sm outline-none focus:border-sky-400/50" />{error && <ErrorMessage>{error}</ErrorMessage>}<button disabled={!file || busy} className="h-11 w-full rounded-lg bg-[#2aabee] text-sm font-medium disabled:opacity-50">{busy ? "Restaurando…" : "Importar backup"}</button></form><button disabled={busy} onClick={() => void onFresh()} className="mt-3 w-full text-xs text-rose-300 hover:text-rose-200 disabled:opacity-50">Crear una clave nueva (los chats antiguos no se podrán leer)</button></div></main>;
}

export function FullScreenState({ title, detail, error }: { title: string; detail: string; error: boolean }) {
  return <main className="flex min-h-dvh items-center justify-center bg-[#0e1621] px-6 text-center text-white"><div className="max-w-md"><div className={"mx-auto grid h-14 w-14 place-items-center rounded-2xl " + (error ? "bg-rose-400/[0.08] text-rose-300" : "bg-sky-400/[0.08] text-sky-300")}>{error ? <ShieldCheck size={25} /> : <span className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent" />}</div><h1 className="mt-5 text-lg font-semibold">{title}</h1><p className="mt-2 text-sm leading-6 text-slate-400">{detail}</p></div></main>;
}

function ModalActions({ onClose, busy, label }: { onClose: () => void; busy: boolean; label: string }) {
  return <div className="flex justify-end gap-2 pt-2"><button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm text-slate-300 hover:bg-white/[0.06]">Cancelar</button><button disabled={busy} className="rounded-lg bg-[#2aabee] px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{busy ? "Un momento…" : label}</button></div>;
}

function Modal({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: React.ReactNode }) {
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 backdrop-blur-sm sm:p-5" role="dialog" aria-modal="true"><div className="w-full max-w-[460px] rounded-2xl border border-white/[0.08] bg-[#17212b] p-5 shadow-2xl sm:p-6"><div className="mb-5 flex items-start justify-between"><div><h2 className="text-lg font-semibold">{title}</h2>{subtitle && <p className="mt-1 text-xs leading-5 text-slate-400">{subtitle}</p>}</div><button onClick={onClose} aria-label="Cerrar" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-white/[0.06] hover:text-white"><X size={17} /></button></div>{children}</div></div>;
}

function ErrorMessage({ children }: { children: React.ReactNode }) {
  return <p role="alert" className="rounded-lg border border-rose-300/15 bg-rose-300/[0.07] px-3 py-2 text-sm text-rose-200">{children}</p>;
}
