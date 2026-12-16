"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, DoorOpen, LockKeyhole, ShieldCheck } from "lucide-react";
import { AppLockGate } from "@/components/app-lock-gate";
import { deriveRoomPinVerifier, unwrapRoomKey } from "@/lib/crypto";
import { saveRoomKey } from "@/lib/keystore";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

interface InviteData {
  id: string;
  name: string;
  owner_id: string;
  wrapped_room_key: string;
  wrap_iv: string;
  wrap_salt: string;
}

function JoinRoomForm({ roomId, userId }: { roomId: string; userId: string }) {
  const router = useRouter();
  const [invite, setInvite] = useState<InviteData | null>(null);
  const [pin, setPin] = useState("");
  const [loading, setLoading] = useState(true);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function loadInvite() {
      try {
        const { data, error: requestError } = await createSupabaseBrowserClient().rpc("get_room_invite", { requested_room_id: roomId });
        if (requestError) throw requestError;
        const row = (Array.isArray(data) ? data[0] : data) as InviteData | null;
        if (!row) throw new Error("No encontramos esta invitación.");
        if (active) setInvite(row);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "No pudimos cargar la invitación.");
      } finally { if (active) setLoading(false); }
    }
    loadInvite();
    return () => { active = false; };
  }, [roomId]);

  async function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!invite || !/^\d{4}$/.test(pin)) return;
    setJoining(true);
    setError("");
    try {
      const key = await unwrapRoomKey(invite.wrapped_room_key, invite.wrap_iv, invite.wrap_salt, pin);
      const verifier = await deriveRoomPinVerifier(pin, invite.wrap_salt, invite.id);
      const { data, error: rpcError } = await createSupabaseBrowserClient().rpc("join_room_with_pin", {
        requested_room_id: invite.id,
        supplied_pin_verifier: verifier,
      });
      if (rpcError) throw rpcError;
      if (!data) throw new Error("Invalid 4-digit PIN");
      await saveRoomKey(userId, invite.id, key);
      router.replace(`/?room=${encodeURIComponent(invite.id)}`);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error && cause.name === "OperationError" ? "Invalid 4-digit PIN" : cause instanceof Error ? cause.message : "No pudimos ingresar a la sala.");
    } finally { setJoining(false); }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-[#0e1621] px-5 text-white">
      <div className="w-full max-w-[420px] rounded-[26px] border border-white/[0.08] bg-[#17212b] p-7 shadow-2xl shadow-black/30 sm:p-9">
        <button onClick={() => router.push("/")} className="mb-7 flex items-center gap-2 text-xs text-slate-400 hover:text-white"><ArrowLeft size={14} /> Volver a CipherChat</button>
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-sky-300/[0.08] text-sky-300"><DoorOpen size={24} /></div>
        <p className="mt-5 text-center text-[11px] font-semibold uppercase tracking-[0.16em] text-sky-300">Invitación a grupo</p>
        <h1 className="mt-2 text-center text-xl font-semibold">{loading ? "Cargando…" : invite?.name ?? "Sala no disponible"}</h1>
        <p className="mx-auto mt-2 max-w-xs text-center text-sm leading-6 text-slate-400">Ingresá el PIN de 4 dígitos que te compartió un miembro para desenvolver la clave de la sala.</p>
        {invite && <form onSubmit={join} className="mt-6 space-y-3">
          <input autoFocus required inputMode="numeric" pattern="[0-9]{4}" maxLength={4} minLength={4} value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="••••" className="h-14 w-full rounded-xl border border-white/[0.08] bg-[#0e1823] text-center font-mono text-2xl tracking-[0.5em] outline-none focus:border-sky-400/50" />
          {error && <p role="alert" className="rounded-lg bg-rose-400/[0.08] px-3 py-2 text-center text-sm text-rose-200">{error}</p>}
          <button disabled={joining} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#2aabee] text-sm font-semibold hover:bg-[#36b4f6] disabled:opacity-50">{joining ? "Verificando…" : <><LockKeyhole size={16} /> Abrir sala cifrada</>}</button>
        </form>}
        {!invite && !loading && error && <p role="alert" className="mt-5 rounded-lg bg-rose-400/[0.08] px-3 py-2 text-center text-sm text-rose-200">{error}</p>}
        <p className="mt-6 flex items-center justify-center gap-1.5 text-[10px] text-slate-600"><ShieldCheck size={12} /> El PIN nunca se envía al servidor.</p>
      </div>
    </main>
  );
}

export function JoinRoom({ roomId, userId }: { roomId: string; userId: string }) {
  return <AppLockGate><JoinRoomForm roomId={roomId} userId={userId} /></AppLockGate>;
}
