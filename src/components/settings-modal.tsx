"use client";

import { useRef, useState, type FormEvent } from "react";
import { Download, KeyRound, LockKeyhole, ShieldCheck, Upload, X } from "lucide-react";
import { createAppLockConfig, verifyAppLockPin } from "@/lib/app-lock";
import { createEncryptedKeyBackup, importEncryptedKeyBackup } from "@/lib/key-backup";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { useAppLock } from "@/components/app-lock-gate";

export function SettingsModal({ userId, onClose }: { userId: string; onClose: () => void }) {
  const { config, updateConfig, lockNow } = useAppLock();
  const fileRef = useRef<HTMLInputElement>(null);
  const [currentPin, setCurrentPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [exportPassword, setExportPassword] = useState("");
  const [confirmExportPassword, setConfirmExportPassword] = useState("");
  const [importPassword, setImportPassword] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function savePin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (config?.enabled && !(await verifyAppLockPin(currentPin, config))) {
      setError("El PIN actual no es correcto.");
      return;
    }
    if (newPin !== confirmPin) {
      setError("Los PIN nuevos no coinciden.");
      return;
    }
    try {
      const next = await createAppLockConfig(newPin, true);
      updateConfig(next);
      setCurrentPin("");
      setNewPin("");
      setConfirmPin("");
      setNotice("PIN actualizado. La app se bloqueará al volver a abrirla.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No pudimos guardar el PIN.");
    }
  }

  async function disablePin() {
    setError("");
    setNotice("");
    if (!config) return;
    if (config.enabled && !(await verifyAppLockPin(currentPin, config))) {
      setError("Ingresá el PIN actual para desactivar el bloqueo.");
      return;
    }
    updateConfig({ ...config, enabled: false });
    setCurrentPin("");
    setNotice("El bloqueo local quedó desactivado.");
  }

  async function exportBackup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (exportPassword !== confirmExportPassword) throw new Error("Las contraseñas del backup no coinciden.");
      const json = await createEncryptedKeyBackup(userId, exportPassword);
      const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "cipherchat-key-backup.json";
      anchor.click();
      URL.revokeObjectURL(url);
      setExportPassword("");
      setConfirmExportPassword("");
      setNotice("Backup cifrado descargado. Guardá la contraseña por separado.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No pudimos exportar las claves.");
    } finally { setBusy(false); }
  }

  async function importBackup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedFile) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { publicKey } = await importEncryptedKeyBackup(userId, await selectedFile.text(), importPassword);
      const { error: updateError } = await createSupabaseBrowserClient().from("profiles").update({ public_key: publicKey }).eq("id", userId);
      if (updateError) throw updateError;
      setNotice("Claves restauradas. Recargando la app…");
      window.setTimeout(() => window.location.reload(), 700);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No pudimos importar las claves.");
    } finally { setBusy(false); }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/65 p-3 backdrop-blur-sm sm:p-6" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <div className="my-auto w-full max-w-[640px] rounded-2xl border border-white/[0.08] bg-[#17212b] shadow-2xl">
        <header className="flex items-center justify-between border-b border-white/[0.06] px-5 py-4 sm:px-6"><div><p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-sky-300">Cuenta y dispositivo</p><h2 id="settings-title" className="mt-1 text-lg font-semibold">Configuración</h2></div><button onClick={onClose} aria-label="Cerrar" className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 hover:bg-white/[0.06] hover:text-white"><X size={18} /></button></header>
        <div className="max-h-[75dvh] space-y-5 overflow-y-auto p-5 sm:p-6">
          <section className="rounded-xl border border-white/[0.06] bg-[#111c27] p-4">
            <div className="mb-3 flex items-center gap-2 text-sm font-medium"><LockKeyhole size={16} className="text-sky-300" /> Bloqueo local con PIN</div>
            <p className="mb-4 text-xs leading-5 text-slate-400">{config?.enabled ? "Activo: se pide al abrir la app y al volver tras 30 segundos fuera de pantalla." : "Desactivado en este dispositivo."} El hash SHA-256 con salt se guarda en localStorage.</p>
            <form onSubmit={savePin} className="grid gap-2 sm:grid-cols-2">
              {config?.enabled && <input required inputMode="numeric" pattern="[0-9]{4,6}" maxLength={6} type="password" value={currentPin} onChange={(event) => setCurrentPin(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="PIN actual" className="h-10 rounded-lg border border-white/[0.08] bg-[#0e1823] px-3 text-sm outline-none focus:border-sky-400/50 sm:col-span-2" />}
              <input required inputMode="numeric" pattern="[0-9]{4,6}" minLength={4} maxLength={6} type="password" value={newPin} onChange={(event) => setNewPin(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="PIN nuevo" className="h-10 rounded-lg border border-white/[0.08] bg-[#0e1823] px-3 text-sm outline-none focus:border-sky-400/50" />
              <input required inputMode="numeric" pattern="[0-9]{4,6}" minLength={4} maxLength={6} type="password" value={confirmPin} onChange={(event) => setConfirmPin(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="Repetí el PIN" className="h-10 rounded-lg border border-white/[0.08] bg-[#0e1823] px-3 text-sm outline-none focus:border-sky-400/50" />
              <button className="h-10 rounded-lg bg-[#2aabee] px-3 text-sm font-medium text-white hover:bg-[#36b4f6] sm:col-span-2">Guardar PIN</button>
            </form>
            {config?.enabled && <button onClick={() => void disablePin()} className="mt-3 text-xs text-rose-300 hover:text-rose-200">Desactivar App Lock</button>}
            {!config?.enabled && <button onClick={lockNow} className="mt-3 text-xs text-sky-300 hover:text-sky-200">Bloquear ahora</button>}
          </section>

          <section className="rounded-xl border border-white/[0.06] bg-[#111c27] p-4">
            <div className="mb-2 flex items-center gap-2 text-sm font-medium"><KeyRound size={16} className="text-emerald-300" /> Backup cifrado de claves</div>
            <p className="mb-4 text-xs leading-5 text-slate-400">Incluye la clave ECDH de esta cuenta y las claves locales de grupos. Se cifra en el navegador con AES-GCM y una contraseña derivada con PBKDF2.</p>
            <form onSubmit={exportBackup} className="grid gap-2 sm:grid-cols-2">
              <input required minLength={12} type="password" autoComplete="new-password" value={exportPassword} onChange={(event) => setExportPassword(event.target.value)} placeholder="Contraseña del backup (12+)" className="h-10 rounded-lg border border-white/[0.08] bg-[#0e1823] px-3 text-sm outline-none focus:border-emerald-400/50" />
              <input required minLength={12} type="password" autoComplete="new-password" value={confirmExportPassword} onChange={(event) => setConfirmExportPassword(event.target.value)} placeholder="Repetí la contraseña" className="h-10 rounded-lg border border-white/[0.08] bg-[#0e1823] px-3 text-sm outline-none focus:border-emerald-400/50" />
              <button disabled={busy} className="flex h-10 items-center justify-center gap-2 rounded-lg border border-emerald-300/20 bg-emerald-300/[0.08] text-sm font-medium text-emerald-200 hover:bg-emerald-300/[0.13] disabled:opacity-50 sm:col-span-2"><Download size={15} /> Exportar backup</button>
            </form>
            <form onSubmit={(event) => void importBackup(event)} className="mt-3 grid gap-2 sm:grid-cols-2">
              <input ref={fileRef} required type="file" accept="application/json,.json" onChange={(event) => setSelectedFile(event.target.files?.[0] ?? null)} className="h-10 min-w-0 rounded-lg border border-white/[0.08] bg-[#0e1823] px-2 py-1.5 text-xs text-slate-400 file:mr-2 file:rounded file:border-0 file:bg-white/[0.08] file:px-2 file:py-1 file:text-xs file:text-slate-200 sm:col-span-2" />
              <input required minLength={12} type="password" autoComplete="current-password" value={importPassword} onChange={(event) => setImportPassword(event.target.value)} placeholder="Contraseña del backup" className="h-10 rounded-lg border border-white/[0.08] bg-[#0e1823] px-3 text-sm outline-none focus:border-sky-400/50" />
              <button disabled={busy || !selectedFile} className="flex h-10 items-center justify-center gap-2 rounded-lg border border-white/[0.08] text-sm text-slate-200 hover:bg-white/[0.05] disabled:opacity-50"><Upload size={15} /> Importar y restaurar</button>
            </form>
          </section>
          {error && <p role="alert" className="rounded-lg border border-rose-300/15 bg-rose-300/[0.07] px-3 py-2 text-sm text-rose-200">{error}</p>}
          {notice && <p role="status" className="rounded-lg border border-emerald-300/15 bg-emerald-300/[0.07] px-3 py-2 text-sm text-emerald-200">{notice}</p>}
          <p className="flex items-start gap-2 text-[11px] leading-5 text-slate-500"><ShieldCheck size={14} className="mt-0.5 shrink-0 text-emerald-400" /> Si importás otro bundle, reemplaza la clave de esta cuenta en este dispositivo. Guardá una copia antes de cambiar de identidad.</p>
        </div>
        <footer className="flex justify-end border-t border-white/[0.06] px-5 py-4"><button onClick={onClose} className="rounded-lg px-4 py-2 text-sm text-slate-300 hover:bg-white/[0.06]">Cerrar</button></footer>
      </div>
    </div>
  );
}
