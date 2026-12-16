"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Eye, EyeOff, LockKeyhole, ShieldCheck, Sparkles } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

function normalizeUsername(input: string): string {
  return input.trim().replace(/^@/, "").toLowerCase();
}

function validUsername(username: string): boolean {
  return /^[a-z0-9_]{3,24}$/.test(username);
}

function routeAfterAuth(router: ReturnType<typeof useRouter>) {
  const next = new URLSearchParams(window.location.search).get("next");
  router.replace(next?.startsWith("/") && !next.startsWith("//") ? next : "/");
  router.refresh();
}

export function AuthPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [usernameInput, setUsernameInput] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    const username = normalizeUsername(usernameInput);
    if (!validUsername(username)) {
      setError("Usá entre 3 y 24 caracteres: letras, números y guion bajo.");
      setBusy(false);
      return;
    }

    try {
      const supabase = createSupabaseBrowserClient();
      const email = `${username}@cipherchat.local`;
      if (mode === "signup") {
        const { data: claim, error: inviteError } = await supabase.rpc("consume_signup_invite", { invite_code: inviteCode.trim().toUpperCase() });
        if (inviteError) throw inviteError;
        if (!claim) throw new Error("El código de invitación no es válido o ya alcanzó su límite.");

        const { data, error: authError } = await supabase.auth.signUp({
          email,
          password,
          options: { data: { username, invite_claim: claim } },
        });
        if (authError) throw authError;
        if (!data.session) {
          setMessage("La cuenta se creó. Para usar nombres sin correo, desactivá la confirmación de email en Supabase Authentication → Providers.");
          return;
        }
      } else {
        const { error: authError } = await supabase.auth.signInWithPassword({ email, password });
        if (authError) throw authError;
      }
      routeAfterAuth(router);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No pudimos completar la autenticación.");
    } finally {
      setBusy(false);
    }
  }

  function changeMode(next: "login" | "signup") {
    setMode(next);
    setError("");
    setMessage("");
  }

  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-[#0e1621] px-5 py-12 text-white">
      <div className="pointer-events-none absolute -left-40 top-[-10rem] h-[28rem] w-[28rem] rounded-full bg-sky-500/[0.08] blur-[100px]" />
      <div className="pointer-events-none absolute -bottom-48 -right-32 h-[30rem] w-[30rem] rounded-full bg-blue-700/[0.12] blur-[110px]" />
      <div className="relative grid w-full max-w-[920px] overflow-hidden rounded-[28px] border border-white/[0.08] bg-[#121d29]/90 shadow-2xl shadow-black/30 lg:grid-cols-[1fr_1fr]">
        <section className="hidden flex-col justify-between border-r border-white/[0.07] bg-gradient-to-br from-[#172635] via-[#142230] to-[#111b26] p-10 lg:flex">
          <div className="flex items-center gap-3">
            <div className="grid h-11 w-11 place-items-center rounded-2xl bg-[#2aabee] text-white shadow-lg shadow-sky-950/40"><LockKeyhole size={20} /></div>
            <div><p className="text-lg font-semibold tracking-tight">cipherchat</p><p className="text-xs text-slate-400">mensajes privados</p></div>
          </div>
          <div className="my-10">
            <div className="mb-6 flex h-14 w-14 items-center justify-center rounded-2xl border border-sky-300/15 bg-sky-300/[0.08] text-sky-300"><ShieldCheck size={27} strokeWidth={1.7} /></div>
            <h1 className="max-w-sm text-[34px] font-semibold leading-[1.12] tracking-[-0.04em]">Tus conversaciones, solo tuyas.</h1>
            <p className="mt-4 max-w-sm text-[15px] leading-7 text-slate-400">Claves locales, mensajes cifrados y acceso solo con invitación.</p>
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-500"><Sparkles size={14} className="text-sky-400" /> Web Crypto API en tu dispositivo</div>
        </section>
        <section className="px-6 py-8 sm:px-10 sm:py-10">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-[#2aabee]"><LockKeyhole size={18} /></div>
            <div><p className="font-semibold">cipherchat</p><p className="text-xs text-slate-400">mensajes privados</p></div>
          </div>
          <div className="mb-8">
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-[#6ab2f2]">{mode === "login" ? "Qué bueno verte" : "Acceso con invitación"}</p>
            <h2 className="text-[28px] font-semibold tracking-[-0.035em]">{mode === "login" ? "Iniciá sesión" : "Creá tu cuenta"}</h2>
            <p className="mt-2 text-sm text-slate-400">{mode === "login" ? "Usá tu nombre de usuario y contraseña." : "Elegí tu @nombre y usá el código de invitación."}</p>
          </div>
          <form onSubmit={submit} className="space-y-4">
            <label className="block text-sm text-slate-300">Nombre de usuario
              <span className="mt-2 flex h-12 items-center rounded-xl border border-white/[0.09] bg-[#0e1823] px-4 text-slate-500 transition focus-within:border-sky-400/60 focus-within:shadow-glow"><span className="mr-1 text-slate-500">@</span><input autoComplete="username" required minLength={3} maxLength={25} value={usernameInput} onChange={(event) => setUsernameInput(event.target.value)} placeholder="luc" className="min-w-0 flex-1 bg-transparent text-[15px] text-white outline-none placeholder:text-slate-600" /></span>
            </label>
            {mode === "signup" && <label className="block text-sm text-slate-300">Código de invitación
              <input autoComplete="off" required value={inviteCode} onChange={(event) => setInviteCode(event.target.value.toUpperCase())} placeholder="VIP1337" className="mt-2 h-12 w-full rounded-xl border border-white/[0.09] bg-[#0e1823] px-4 font-mono text-[15px] tracking-wider text-white outline-none transition placeholder:text-slate-600 focus:border-sky-400/60 focus:shadow-glow" />
            </label>}
            <label className="block text-sm text-slate-300">Contraseña
              <span className="relative mt-2 block">
                <input autoComplete={mode === "login" ? "current-password" : "new-password"} type={showPassword ? "text" : "password"} required minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="••••••••" className="h-12 w-full rounded-xl border border-white/[0.09] bg-[#0e1823] px-4 pr-12 text-[15px] text-white outline-none transition placeholder:text-slate-600 focus:border-sky-400/60 focus:shadow-glow" />
                <button type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"} className="absolute right-3 top-1/2 -translate-y-1/2 p-2 text-slate-500 transition hover:text-slate-200">{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button>
              </span>
            </label>
            {error && <p role="alert" className="rounded-xl border border-rose-400/20 bg-rose-400/[0.08] px-4 py-3 text-sm leading-5 text-rose-200">{error}</p>}
            {message && <p role="status" className="rounded-xl border border-sky-400/20 bg-sky-400/[0.08] px-4 py-3 text-sm leading-5 text-sky-100">{message}</p>}
            <button disabled={busy} type="submit" className="group flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#2aabee] px-4 text-sm font-semibold text-white shadow-lg shadow-sky-950/30 transition hover:bg-[#36b4f6] disabled:cursor-wait disabled:opacity-60">
              {busy ? "Un momento…" : mode === "login" ? "Iniciar sesión" : "Crear cuenta"}
              {!busy && <ArrowRight size={16} className="transition group-hover:translate-x-0.5" />}
            </button>
          </form>
          <p className="mt-7 text-center text-sm text-slate-400">
            {mode === "login" ? "¿Todavía no tenés cuenta?" : "¿Ya tenés cuenta?"}{" "}
            <button onClick={() => changeMode(mode === "login" ? "signup" : "login")} className="font-medium text-[#6ab2f2] transition hover:text-sky-300">{mode === "login" ? "Registrate" : "Iniciá sesión"}</button>
          </p>
          <div className="mt-8 flex items-center justify-center gap-2 text-[11px] text-slate-600"><LockKeyhole size={12} /> La clave privada permanece en tu dispositivo</div>
        </section>
      </div>
    </main>
  );
}
