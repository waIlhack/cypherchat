"use client";

import { createContext, useContext, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { LockKeyhole, ShieldCheck } from "lucide-react";
import { createAppLockConfig, readAppLockConfig, storeAppLockConfig, verifyAppLockPin, type AppLockConfig } from "@/lib/app-lock";

interface LockContextValue {
  config: AppLockConfig | null;
  updateConfig: (config: AppLockConfig) => void;
  lockNow: () => void;
}

const AppLockContext = createContext<LockContextValue | null>(null);

export function useAppLock() {
  const value = useContext(AppLockContext);
  if (!value) throw new Error("useAppLock must be used within AppLockGate.");
  return value;
}

export function AppLockGate({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<AppLockConfig | null>(null);
  const [mode, setMode] = useState<"loading" | "setup" | "locked" | "open">("loading");
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [hiddenAt, setHiddenAt] = useState<number | null>(null);

  useEffect(() => {
    const existing = readAppLockConfig();
    setConfig(existing);
    setMode(existing ? (existing.enabled ? "locked" : "open") : "setup");
  }, []);

  useEffect(() => {
    function visibilityChanged() {
      if (document.visibilityState === "hidden") {
        setHiddenAt(Date.now());
        return;
      }
      if (document.visibilityState === "visible" && hiddenAt !== null) {
        const elapsed = Date.now() - hiddenAt;
        setHiddenAt(null);
        if (elapsed >= 30_000 && config?.enabled) setMode("locked");
      }
    }
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => document.removeEventListener("visibilitychange", visibilityChanged);
  }, [config?.enabled, hiddenAt]);

  const contextValue = useMemo<LockContextValue>(() => ({
    config,
    updateConfig(next) {
      storeAppLockConfig(next);
      setConfig(next);
      if (!next.enabled) setMode("open");
    },
    lockNow() {
      if (config) setMode("locked");
    },
  }), [config]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (mode === "setup") {
        if (pin !== confirmPin) throw new Error("Los PIN no coinciden.");
        const next = await createAppLockConfig(pin, true);
        storeAppLockConfig(next);
        setConfig(next);
        setMode("open");
      } else if (config && await verifyAppLockPin(pin, config)) {
        setMode("open");
      } else {
        throw new Error("PIN incorrecto.");
      }
      setPin("");
      setConfirmPin("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No pudimos validar el PIN.");
    } finally {
      setBusy(false);
    }
  }

  if (mode === "loading") return <div className="min-h-dvh bg-[#0e1621]" />;
  if (mode === "open") {
    return <AppLockContext.Provider value={contextValue}>{children}</AppLockContext.Provider>;
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-[#0e1621] px-5 text-white">
      <div className="w-full max-w-[390px] rounded-[26px] border border-white/[0.08] bg-[#17212b] p-7 shadow-2xl shadow-black/30 sm:p-9">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-sky-300/10 bg-sky-300/[0.08] text-sky-300">{mode === "setup" ? <ShieldCheck size={25} /> : <LockKeyhole size={24} />}</div>
        <p className="mt-5 text-center text-[11px] font-semibold uppercase tracking-[0.18em] text-sky-300">{mode === "setup" ? "Protección local" : "Aplicación bloqueada"}</p>
        <h1 className="mt-2 text-center text-xl font-semibold tracking-tight">{mode === "setup" ? "Creá tu PIN de acceso" : "Ingresá tu PIN"}</h1>
        <p className="mx-auto mt-2 max-w-xs text-center text-sm leading-6 text-slate-400">{mode === "setup" ? "Este PIN bloquea la app en este dispositivo. No se envía a ningún servidor." : "La app se bloquea al abrirse y después de 30 segundos fuera de pantalla."}</p>
        <form onSubmit={submit} className="mt-6 space-y-3">
          <input autoFocus inputMode="numeric" pattern="[0-9]{4,6}" maxLength={6} minLength={4} required type="password" value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="PIN de 4 a 6 dígitos" className="h-12 w-full rounded-xl border border-white/[0.08] bg-[#0e1823] px-4 text-center font-mono text-lg tracking-[0.35em] outline-none focus:border-sky-400/50" />
          {mode === "setup" && <input inputMode="numeric" pattern="[0-9]{4,6}" maxLength={6} minLength={4} required type="password" value={confirmPin} onChange={(event) => setConfirmPin(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="Repetí el PIN" className="h-12 w-full rounded-xl border border-white/[0.08] bg-[#0e1823] px-4 text-center font-mono text-lg tracking-[0.35em] outline-none focus:border-sky-400/50" />}
          {error && <p role="alert" className="rounded-lg bg-rose-400/[0.08] px-3 py-2 text-center text-sm text-rose-200">{error}</p>}
          <button disabled={busy} className="h-12 w-full rounded-xl bg-[#2aabee] text-sm font-semibold text-white transition hover:bg-[#36b4f6] disabled:opacity-50">{busy ? "Un momento…" : mode === "setup" ? "Guardar y entrar" : "Desbloquear"}</button>
        </form>
        <p className="mt-5 text-center text-[10px] text-slate-600">PIN hasheado con SHA-256 y salt aleatorio en este dispositivo.</p>
      </div>
    </main>
  );
}
