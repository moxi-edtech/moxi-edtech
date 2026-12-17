"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabaseClient";
import { readPasswordRotationStatus } from "@moxi/auth-middleware";
import { readRecoveryFragment, RECOVERY_TOKEN_HASH_PATTERN, hasRecoveryLinkError } from "@/lib/auth/recovery-fragment";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Check, Eye, EyeOff, AlertCircle, CheckCircle2, ArrowLeft, Loader2 } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import RecoveryRequestForm from "@/components/auth/RecoveryRequestForm";

type Status = "loading" | "ready" | "invalid" | "unavailable";

export default function ResetPasswordPage() {
  const supabase = useMemo(() => {
    if (typeof window === "undefined") return null;
    const { hash, search } = window.location;
    // New recovery links do not initialise or read the existing browser identity.
    if (readRecoveryFragment(hash).present || new URLSearchParams(search).has("recovery") || hasRecoveryLinkError(search, hash)) return null;
    return createClient();
  }, []);
  const [status, setStatus] = useState<Status>("loading");
  const recoveryToken = useRef<string | null>(null);
  const [email, setEmail] = useState<string>("");
  const [mode, setMode] = useState<"temporary" | "recovery">("recovery");
  const [currentPwd, setCurrentPwd] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [nextPwd, setNextPwd] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>("");
  const [ok, setOk] = useState<string>("");
  const [showPwd, setShowPwd] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const redirectWithSettledSession = useCallback(async () => {
    if (!supabase) return;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const { data } = await supabase.auth.getSession();
      if (data.session?.user) break;
      await new Promise((resolve) => window.setTimeout(resolve, 250));
    }

    window.location.replace("/redirect");
  }, [supabase]);

  useEffect(() => {
    // Fragments are not sent in HTTP requests. A scanner visiting the page cannot redeem this token.
    if (hasRecoveryLinkError(window.location.search, window.location.hash)) {
      recoveryToken.current = "";
      window.history.replaceState(window.history.state, "", "/reset-password?recovery=1");
      setStatus("invalid");
      return;
    }
    const fragment = readRecoveryFragment(window.location.hash);
    if (fragment.present) {
      recoveryToken.current = fragment.token ?? "";
      window.history.replaceState(window.history.state, "", "/reset-password?recovery=1");
    }
    if (recoveryToken.current !== null || new URLSearchParams(window.location.search).has("recovery")) {
      setStatus(recoveryToken.current && RECOVERY_TOKEN_HASH_PATTERN.test(recoveryToken.current) ? "ready" : "invalid");
      return;
    }
    if (!supabase) { setStatus("invalid"); return; }
    let active = true;
    let unsub: (() => void) | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let scheduled: ReturnType<typeof setTimeout> | undefined;
    let resolving = false;

    const resolveSession = async () => {
      if (!active || resolving) return;
      resolving = true;
      try {
        const { data, error } = await supabase.auth.getSession();
        if (!active) return;
        if (error) { setStatus("unavailable"); return; }
        if (!data.session?.user) return;
        if (timeout) clearTimeout(timeout);
        // Use the same live database authority as middleware, not user metadata.
        const rotation = await readPasswordRotationStatus(supabase);
        if (!active) return;
        if (rotation.session_stale) { setStatus("invalid"); return; }
        setEmail(data.session.user.email || "");
        setMode(rotation.required && !rotation.can_recover ? "temporary" : "recovery");
        setStatus("ready");
        unsub?.();
      } catch {
        if (active) setStatus("unavailable");
      } finally {
        resolving = false;
      }
    };

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      // Avoid awaiting Supabase calls inside its auth callback.
      if (session?.user && active && !resolving) {
        if (scheduled) clearTimeout(scheduled);
        scheduled = setTimeout(() => { void resolveSession(); }, 0);
      }
    });
    unsub = () => sub.subscription.unsubscribe();
    timeout = setTimeout(() => {
      if (active && !resolving) setStatus(value => value === "loading" ? "invalid" : value);
    }, 4000);
    void resolveSession();

    return () => {
      active = false;
      if (timeout) clearTimeout(timeout);
      if (scheduled) clearTimeout(scheduled);
      unsub?.();
    };
  }, [supabase]);

  const passwordRules = (pwd: string) => [
    { ok: pwd.length >= 8, msg: "Pelo menos 8 caracteres" },
    { ok: /[A-Z]/.test(pwd), msg: "1 letra maiúscula" },
    { ok: /[a-z]/.test(pwd), msg: "1 letra minúscula" },
    { ok: /\d/.test(pwd), msg: "1 número" },
    { ok: /[^A-Za-z0-9]/.test(pwd), msg: "1 carácter especial" },
  ];

  const validatePassword = (pwd: string) => {
    const fail = passwordRules(pwd).find((r) => !r.ok);
    return fail?.msg || null;
  };

  const strengthInfo = useMemo(() => {
    const rules = passwordRules(nextPwd);
    const score = rules.filter(rule => rule.ok).length;
    return { score, rules };
  }, [nextPwd]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setOk("");

    if (status !== "ready" || loading) return;
    if (mode === "temporary" && !currentPwd) { setError("Informe a senha temporária."); return; }
    const complexity = validatePassword(nextPwd);
    if (complexity) {
      setError(complexity);
      return;
    }
    if (nextPwd !== confirm) {
      setError("As senhas não coincidem.");
      return;
    }

    try {
      setLoading(true);
      const token = recoveryToken.current;
      if (!token && !supabase) { setStatus("invalid"); return; }
      const rotationResponse = await fetch("/api/auth/password-rotation", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(token ? { mode: "recovery", next: nextPwd, tokenHash: token } : mode === "temporary" ? { mode: "temporary", current: currentPwd, next: nextPwd } : { mode: "recovery", next: nextPwd }), cache: "no-store",
      });
      const rotation = await rotationResponse.json();
      if (!rotationResponse.ok) {
        if (token && rotation.code === "RECOVERY_LINK_UNUSABLE") {
          recoveryToken.current = null;
          setNextPwd(""); setConfirm("");
          setStatus("invalid");
          return;
        }
        setError(rotation.error || "Não foi possível alterar a senha.");
        return;
      }
      if (token) {
        if (rotation.reauthenticate !== true) { setError("Não foi possível confirmar a alteração."); return; }
        recoveryToken.current = null;
        // Clear browser cookies only; the server revokes the recovered account, not any unrelated browser identity.
        setOk(rotation.revocationConfirmed ? "Senha definida com sucesso." : "Senha alterada. Entre novamente para confirmar o acesso.");
        await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
        window.location.replace("/login");
        return;
      }
      if (mode === "temporary" && rotation.notRequired && !rotation.sessionStale) {
        window.location.replace("/redirect");
        return;
      }
      if (!rotation.notRequired || rotation.sessionStale) {
        await fetch("/api/auth/logout", { method: "POST" });
        window.location.replace("/login");
        return;
      }
      if (!supabase) { setStatus("invalid"); return; }
      const { error: updErr } = await supabase.auth.updateUser({ password: nextPwd });
      if (updErr) {
        setError(updErr.message);
        return;
      }

      setOk("Senha definida com sucesso.");
      window.setTimeout(() => {
        void redirectWithSettledSession();
      }, 400);
    } catch (err) {
      setError("Não foi possível alterar a senha. Tente novamente.");
    } finally {
      setLoading(false);
    }
  };

  const passwordsMatch = confirm.length > 0 && confirm === nextPwd;
  const busy = loading || Boolean(ok);

  return (
    <main className="min-h-dvh w-full bg-background text-foreground">
      <section aria-labelledby="reset-title" className="mx-auto flex min-h-dvh w-full max-w-lg flex-col items-center justify-center px-4 py-8 sm:px-8">
          <div className="mb-6 flex items-center gap-2">
            <Image src="/logo-klasse-ui.png" width={40} height={40} alt="" className="object-contain" />
            <span className="text-xl font-semibold tracking-tight text-klasse-green dark:text-klasse-green-300">KLASSE</span>
          </div>
          <div className="w-full max-w-md space-y-5 rounded-xl border border-border bg-card p-5 shadow-sm sm:p-7">
            {status === "loading" ? (
              <div role="status" className="space-y-4 py-8 text-center">
                <Loader2 className="mx-auto h-7 w-7 animate-spin text-klasse-green dark:text-klasse-green-300" aria-hidden="true" />
                <h1 id="reset-title" className="text-lg font-semibold">A verificar o acesso...</h1>
              </div>
            ) : status === "unavailable" ? (
              <div role="alert" className="space-y-4">
                <h1 id="reset-title" className="text-xl font-semibold">Não foi possível verificar o acesso</h1>
                <p className="text-sm text-muted-foreground">Tente novamente ou volte ao login.</p>
                <Button fullWidth tone="gold" onClick={() => window.location.reload()}>Tentar novamente</Button>
                <Link href="/login" className="block text-center text-sm text-muted-foreground">Voltar ao login</Link>
              </div>
            ) : status === "invalid" ? (
              <div className="space-y-5">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
                  <AlertCircle size={24} aria-hidden="true" />
                </div>
                <div className="space-y-2">
                  <h1 id="reset-title" className="text-2xl font-semibold tracking-tight">Este link já não está disponível</h1>
                  <p className="text-sm text-muted-foreground">Utilize o link mais recente do seu e-mail ou solicite outro abaixo.</p>
                </div>
                <RecoveryRequestForm />
                <Link href="/login" className="flex min-h-10 items-center justify-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground">
                  <ArrowLeft size={16} /> Voltar ao login
                </Link>
              </div>
            ) : (
              <>
                <header className="space-y-2">
                  <h1 id="reset-title" className="text-2xl font-semibold tracking-tight text-klasse-green dark:text-klasse-green-300">Definir nova senha</h1>
                  {mode === "recovery" && <p className="text-sm text-muted-foreground">Utilize apenas o link mais recente enviado para o seu e-mail.</p>}
                </header>

                {email && (
                  <p className="break-all text-sm text-muted-foreground">{email}</p>
                )}

                <form onSubmit={handleSubmit} className="space-y-4" aria-busy={busy}>
                  {mode === "temporary" && (
                    <>
                      <p className="text-sm text-muted-foreground">Por segurança, confirme a senha temporária que utilizou para entrar.</p>
                      <PasswordField id="current-password" label="Senha temporária" value={currentPwd} onChange={setCurrentPwd}
                        visible={showCurrent} onToggle={() => setShowCurrent(value => !value)} disabled={busy} autoComplete="current-password" />
                      <Link href="/forgot-password" className="block text-sm font-medium text-klasse-green dark:text-klasse-green-300">Esqueci a minha senha</Link>
                    </>
                  )}
                  <PasswordField id="new-password" label="Nova senha" value={nextPwd} onChange={setNextPwd}
                    visible={showPwd} onToggle={() => setShowPwd(value => !value)} disabled={busy} describedBy="password-requirements" />
                  <PasswordStrength score={strengthInfo.score} rules={strengthInfo.rules} />
                  <PasswordField id="confirm-password" label="Confirmar nova senha" value={confirm} onChange={setConfirm}
                    visible={showConfirm} onToggle={() => setShowConfirm(value => !value)} disabled={busy}
                    describedBy={confirm ? "password-match" : undefined} invalid={Boolean(confirm && !passwordsMatch)} />
                  {confirm && (
                    <p id="password-match" className={passwordsMatch ? "flex items-center gap-2 text-xs text-klasse-green dark:text-klasse-green-300" : "text-xs text-destructive"}>
                      {passwordsMatch ? <><CheckCircle2 size={14} aria-hidden="true" /> As senhas coincidem.</> : "As senhas não coincidem."}
                    </p>
                  )}
                  {error && (
                    <div role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive">
                      <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> <span>{error}{mode === "recovery" && <button type="button" className="mt-1 block font-medium underline" onClick={() => { recoveryToken.current = null; setNextPwd(""); setConfirm(""); setStatus("invalid"); }}>Solicitar novo link</button>}</span>
                    </div>
                  )}
                  {ok && (
                    <div role="status" className="flex items-start gap-2 rounded-xl border border-klasse-green/20 bg-klasse-green/10 p-3 text-sm text-klasse-green dark:text-klasse-green-300">
                      <CheckCircle2 size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> <span>{ok}</span>
                    </div>
                  )}
                  <Button type="submit" loading={loading} disabled={busy || strengthInfo.score !== 5 || !passwordsMatch || (mode === "temporary" && !currentPwd)}
                    fullWidth tone="gold" className="h-12 font-semibold">
                    {loading ? <><Loader2 size={16} className="animate-spin" /> A guardar...</> : <><Check size={16} /> Guardar nova senha</>}
                  </Button>
                </form>
                <Link href="/login" className="flex min-h-10 items-center justify-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground">
                  <ArrowLeft size={16} /> Voltar ao login
                </Link>
              </>
            )}
          </div>
      </section>
    </main>
  );
}

function PasswordField({ id, label, value, onChange, visible, onToggle, disabled, describedBy, invalid, autoComplete = "new-password" }: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  visible: boolean;
  onToggle: () => void;
  disabled: boolean;
  describedBy?: string;
  invalid?: boolean;
  autoComplete?: "new-password" | "current-password";
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-foreground">{label}</label>
      <div className="relative">
        <Input id={id} name={id} type={visible ? "text" : "password"} autoComplete={autoComplete}
          value={value} onChange={event => onChange(event.target.value)} required disabled={disabled}
          aria-describedby={describedBy} aria-invalid={invalid} className="h-12 pr-12" />
        <button type="button" disabled={disabled} onClick={onToggle}
          aria-label={visible ? "Ocultar " + label.toLowerCase() : "Mostrar " + label.toLowerCase()}
          aria-pressed={visible} className="absolute inset-y-0 right-0 flex w-12 items-center justify-center rounded-xl text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-klasse-gold">
          {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
}

function PasswordStrength({ score, rules }: {
  score: number;
  rules: Array<{ ok: boolean; msg: string }>;
}) {
  const remaining = rules.filter(rule => !rule.ok).map(rule => rule.msg.toLowerCase());
  return (
    <p id="password-requirements" className="text-xs leading-relaxed text-muted-foreground">
      {score === 5 ? (
        <span className="flex items-center gap-1.5 text-klasse-green dark:text-klasse-green-300">
          <CheckCircle2 size={14} aria-hidden="true" /> Requisitos cumpridos.
        </span>
      ) : (
        (score === 0 ? "Use " : "Falta: ") + remaining.join(", ") + "."
      )}
    </p>
  );
}
