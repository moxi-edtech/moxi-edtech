"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, Eye, EyeOff, KeyRound } from "lucide-react";
import { ModalShell } from "@/components/ui/ModalShell";
import { createClient } from "@/lib/supabaseClient";
import SignOutButton from "@/components/auth/SignOutButton";

export function ChangePasswordMenuItem({ onClick }: { onClick: () => void }) {
  return <button type="button" onClick={onClick} className="flex min-h-11 w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left text-sm text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20">
    <KeyRound size={16} className="shrink-0 text-muted-foreground" aria-hidden="true" /> Alterar senha
  </button>;
}

export function ChangePasswordDrawer({ onClose, onRestoreFocus }: { onClose: () => void; onRestoreFocus?: () => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [identity, setIdentity] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [changed, setChanged] = useState(false);
  const [revoked, setRevoked] = useState(false);
  const flight = useRef(false);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    const client = createClient();
    void client.auth.getUser().then(({data, error}) => {
      if (!alive.current) return;
      if (error || !data.user) setError("Sessão inválida. Entre novamente.");
      else setIdentity(data.user.id);
    }).catch(() => { if (alive.current) setError("Não foi possível confirmar a sessão."); });
    return () => { alive.current = false; };
  }, []);
  const valid = next.length >= 8 && new TextEncoder().encode(next).length <= 72 &&
    /[A-Z]/.test(next) && /[a-z]/.test(next) && /\d/.test(next) && /[^A-Za-z0-9]/.test(next);
  const canSave = Boolean(identity && current && valid && next === confirmation && current !== next && !busy && !changed);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave || flight.current || !identity) return;
    flight.current = true; setBusy(true); setError("");
    try {
      const response = await fetch("/api/auth/password-rotation", {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "voluntary", current, next, expectedUserId: identity }),
      });
      const result = await response.json().catch(() => null);
      if (!alive.current) return;
      if (!response.ok || result?.changed !== true || result?.reauthenticate !== true) {
        setError(result?.error || "Não foi possível confirmar a alteração. Tente novamente.");
        return;
      }
      setCurrent(""); setNext(""); setConfirmation(""); setVisible(false);
      setRevoked(result.revocationConfirmed === true); setChanged(true);
    } catch {
      if (alive.current) setError("Não foi possível confirmar a alteração. Verifique a ligação antes de tentar novamente.");
    } finally {
      flight.current = false;
      if (alive.current) setBusy(false);
    }
  }

  const field = "min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20 disabled:opacity-60";
  const close = () => { if (!flight.current && !changed) onClose(); };
  return <ModalShell open title="Alterar senha" description="Conta pessoal" presentation="drawer"
    surfaceClassName="sm:max-w-md" mobileFullscreen keyboardAware closeDisabled={busy || changed}
    onClose={close} onRestoreFocus={onRestoreFocus}>
    {changed ? <div className="space-y-4">
      <p role="status" className="flex items-center gap-2 text-sm font-semibold"><Check size={20} className="text-klasse-green" /> Senha alterada.</p>
      <p className="text-sm text-muted-foreground">{revoked ? "Entre novamente com a nova senha." : "A senha foi alterada, mas não foi possível confirmar o encerramento de todas as sessões. Entre novamente."}</p>
      <SignOutButton label="Entrar novamente" redirectTo="/login" variant="solid" size="lg" className="min-h-11 w-full" />
    </div> : <form onSubmit={save} className="space-y-4" aria-busy={busy}>
      <label className="block space-y-1.5 text-sm font-medium">Senha actual
        <input type={visible ? "text" : "password"} value={current} onChange={e => setCurrent(e.target.value)} autoComplete="current-password" maxLength={1024} required disabled={busy} className={field} />
      </label>
      <label className="block space-y-1.5 text-sm font-medium">Nova senha
        <input type={visible ? "text" : "password"} value={next} onChange={e => setNext(e.target.value)} autoComplete="new-password" maxLength={72} required disabled={busy} className={field} />
      </label>
      <p className="text-xs text-muted-foreground">8 ou mais caracteres, com maiúscula, minúscula, número e símbolo.</p>
      <label className="block space-y-1.5 text-sm font-medium">Confirmar nova senha
        <input type={visible ? "text" : "password"} value={confirmation} onChange={e => setConfirmation(e.target.value)} autoComplete="new-password" maxLength={72} required disabled={busy} className={field} />
      </label>
      {confirmation && confirmation !== next && <p className="text-xs text-destructive">As senhas não coincidem.</p>}
      {next && next === current && <p className="text-xs text-destructive">Escolha uma senha diferente da actual.</p>}
      <button type="button" aria-pressed={visible} disabled={busy} onClick={() => setVisible(v => !v)} className="flex min-h-10 items-center gap-2 rounded-xl px-2 text-sm text-muted-foreground hover:bg-muted">
        {visible ? <EyeOff size={16} /> : <Eye size={16} />} {visible ? "Ocultar senhas" : "Mostrar senhas"}
      </button>
      {error && <p role="alert" className="rounded-xl border border-destructive/20 bg-destructive/10 p-3 text-sm text-foreground">{error}</p>}
      <p className="text-xs text-muted-foreground">Depois de guardar, terá de entrar novamente.</p>
      <button type="submit" disabled={!canSave} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-klasse-gold px-4 text-sm font-semibold text-klasse-gold-900 hover:brightness-95 disabled:opacity-50">
        <Check size={16} aria-hidden="true" /> {busy ? "A guardar..." : "Guardar nova senha"}
      </button>
    </form>}
  </ModalShell>;
}
