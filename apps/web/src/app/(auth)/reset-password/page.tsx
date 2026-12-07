"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabaseClient";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { ShieldCheck, LockKeyhole, Eye, EyeOff, AlertCircle, CheckCircle2, ArrowLeft, Loader2, Circle, KeyRound } from "lucide-react";
import Image from "next/image";
import Link from "next/link";

type Status = "loading" | "ready" | "invalid";

export default function ResetPasswordPage() {
  const supabase = useMemo(() => createClient(), []);
  const [status, setStatus] = useState<Status>("loading");
  const [email, setEmail] = useState<string>("");
  const [nextPwd, setNextPwd] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>("");
  const [ok, setOk] = useState<string>("");
  const [showPwd, setShowPwd] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const redirectWithSettledSession = useCallback(async () => {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const { data } = await supabase.auth.getSession();
      if (data.session?.user) break;
      await new Promise((resolve) => window.setTimeout(resolve, 250));
    }

    window.location.replace("/redirect");
  }, [supabase]);

  useEffect(() => {
    let unsub: (() => void) | null = null;
    let timeout: NodeJS.Timeout | null = null;

    const resolveSession = async () => {
      const { data } = await supabase.auth.getSession();
      if (data.session?.user) {
        setEmail(data.session.user.email || "");
        setStatus("ready");
        return;
      }

      const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
        if (session?.user) {
          setEmail(session.user.email || "");
          setStatus("ready");
        }
      });
      unsub = () => {
        try {
          sub.subscription.unsubscribe();
        } catch {}
      };

      timeout = setTimeout(() => {
        setStatus((current) => (current === "ready" ? current : "invalid"));
      }, 4000);
    };

    resolveSession().catch(() => setStatus("invalid"));

    return () => {
      if (timeout) clearTimeout(timeout);
      if (unsub) unsub();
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
      const rotationResponse = await fetch("/api/auth/password-rotation", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "recovery", next: nextPwd }), cache: "no-store",
      });
      const rotation = await rotationResponse.json();
      if (!rotationResponse.ok) { setError(rotation.error || "Não foi possível alterar a senha."); return; }
      if (!rotation.notRequired || rotation.sessionStale) {
        await fetch("/api/auth/logout", { method: "POST" });
        window.location.replace("/login");
        return;
      }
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
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const passwordsMatch = confirm.length > 0 && confirm === nextPwd;
  const busy = loading || Boolean(ok);

  return (
    <main className="min-h-dvh w-full bg-background text-foreground">
      <div className="mx-auto grid min-h-dvh max-w-screen-2xl lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <aside className="relative hidden flex-col justify-between overflow-hidden bg-klasse-green p-12 text-white lg:flex xl:p-16">
          <div className="relative flex items-center gap-3">
            <Image src="/logo-klasse-ui.png" width={48} height={48} alt="" className="object-contain" />
            <div>
              <p className="text-xl font-semibold tracking-tight">KLASSE</p>
              <p className="text-sm text-white/80">Gestão escolar</p>
            </div>
          </div>
          <div className="relative max-w-md space-y-6">
            <div className="flex h-16 w-16 items-center justify-center rounded-xl border border-white/25 bg-white/10">
              <ShieldCheck size={32} strokeWidth={1.5} aria-hidden="true" />
            </div>
            <h2 className="text-3xl font-semibold leading-tight xl:text-4xl">O seu acesso, protegido.</h2>
            <p className="max-w-sm text-sm leading-relaxed text-white/80">
              Defina uma nova senha para voltar a gerir a sua vida escolar com segurança.
            </p>
          </div>
          <p className="relative border-t border-white/20 pt-6 text-xs text-white/80">KLASSE · Tecnologia para a educação em Angola</p>
        </aside>

        <section aria-labelledby="reset-title" className="flex min-w-0 flex-col items-center justify-center px-4 py-8 sm:px-8 sm:py-12">
          <div className="mb-6 flex items-center gap-2 lg:hidden">
            <Image src="/logo-klasse-ui.png" width={36} height={36} alt="" className="object-contain" />
            <span className="text-lg font-semibold tracking-tight text-klasse-green dark:text-klasse-green-300">KLASSE</span>
          </div>
          <div className="w-full max-w-md space-y-5 rounded-xl border border-border bg-card p-5 shadow-sm sm:p-7">
            {status === "loading" ? (
              <div role="status" className="space-y-4 py-8 text-center">
                <Loader2 className="mx-auto h-7 w-7 animate-spin text-klasse-green dark:text-klasse-green-300" aria-hidden="true" />
                <h1 id="reset-title" className="text-lg font-semibold">A verificar o seu acesso</h1>
                <p className="text-sm text-muted-foreground">Estamos a validar o link de recuperação.</p>
              </div>
            ) : status === "invalid" ? (
              <div className="space-y-5">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
                  <AlertCircle size={24} aria-hidden="true" />
                </div>
                <div className="space-y-2">
                  <h1 id="reset-title" className="text-2xl font-semibold tracking-tight">Link inválido ou expirado</h1>
                  <p className="text-sm leading-relaxed text-muted-foreground">Solicite um novo link para definir a sua senha.</p>
                </div>
                <Button asChild fullWidth tone="gold" className="h-12 font-semibold">
                  <Link href="/forgot-password"><KeyRound size={16} /> Solicitar novo link</Link>
                </Button>
                <Link href="/login" className="flex min-h-10 items-center justify-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground">
                  <ArrowLeft size={16} /> Voltar ao login
                </Link>
              </div>
            ) : (
              <>
                <header className="space-y-2">
                  <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-klasse-green/10 text-klasse-green dark:text-klasse-green-300">
                    <LockKeyhole size={22} aria-hidden="true" />
                  </div>
                  <h1 id="reset-title" className="text-2xl font-semibold tracking-tight text-klasse-green dark:text-klasse-green-300">Definir nova senha</h1>
                  <p className="text-sm leading-relaxed text-muted-foreground">Crie uma senha segura para recuperar o acesso à sua conta.</p>
                </header>

                {email && (
                  <div className="min-w-0 rounded-xl border border-border bg-muted/40 px-3 py-2">
                    <p className="text-xs text-muted-foreground">Conta</p>
                    <p className="mt-1 break-all text-sm font-medium text-foreground">{email}</p>
                  </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-4" aria-busy={busy}>
                  <PasswordField id="new-password" label="Nova senha" value={nextPwd} onChange={setNextPwd}
                    visible={showPwd} onToggle={() => setShowPwd(value => !value)} disabled={busy} describedBy="password-requirements" />
                  <PasswordStrength score={strengthInfo.score} rules={strengthInfo.rules} />
                  <PasswordField id="confirm-password" label="Confirmar nova senha" value={confirm} onChange={setConfirm}
                    visible={showConfirm} onToggle={() => setShowConfirm(value => !value)} disabled={busy}
                    describedBy={confirm ? "password-match" : undefined} invalid={Boolean(confirm && !passwordsMatch)} />
                  {confirm && (
                    <p id="password-match" className={passwordsMatch ? "flex items-center gap-2 text-xs text-klasse-green dark:text-klasse-green-300" : "text-xs text-destructive"}>
                      {passwordsMatch ? <><CheckCircle2 size={14} aria-hidden="true" /> As senhas coincidem.</> : "As senhas ainda não coincidem."}
                    </p>
                  )}
                  {error && (
                    <div role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive">
                      <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> <span>{error}</span>
                    </div>
                  )}
                  {ok && (
                    <div role="status" className="flex items-start gap-2 rounded-xl border border-klasse-green/20 bg-klasse-green/10 p-3 text-sm text-klasse-green dark:text-klasse-green-300">
                      <CheckCircle2 size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> <span>{ok}</span>
                    </div>
                  )}
                  <Button type="submit" loading={loading} disabled={busy || strengthInfo.score !== 5 || !passwordsMatch}
                    fullWidth tone="gold" className="h-12 font-semibold">
                    {loading ? <><Loader2 size={16} className="animate-spin" /> A guardar...</> : <><ShieldCheck size={16} /> Guardar nova senha</>}
                  </Button>
                </form>
                <Link href="/login" className="flex min-h-10 items-center justify-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground">
                  <ArrowLeft size={16} /> Voltar ao login
                </Link>
              </>
            )}
          </div>
          <p className="mt-5 text-center text-xs text-muted-foreground">Precisa de ajuda? Contacte a secretaria da sua escola.</p>
        </section>
      </div>
    </main>
  );
}

function PasswordField({ id, label, value, onChange, visible, onToggle, disabled, describedBy, invalid }: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  visible: boolean;
  onToggle: () => void;
  disabled: boolean;
  describedBy?: string;
  invalid?: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-foreground">{label}</label>
      <div className="relative">
        <Input id={id} name={id} type={visible ? "text" : "password"} autoComplete="new-password"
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
  return (
    <div id="password-requirements" className="space-y-2 rounded-xl border border-border bg-muted/30 p-3">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-foreground">Requisitos da senha</span>
        <span className="tabular-nums text-muted-foreground">{score}/5</span>
      </div>
      <div className="flex gap-1" aria-hidden="true">
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className={"h-1 flex-1 rounded-full " + (index < score ? "bg-klasse-green dark:bg-klasse-green-400" : "bg-border")} />
        ))}
      </div>
      <ul className="grid grid-cols-1 gap-1.5 text-xs sm:grid-cols-2">
        {rules.map(rule => (
          <li key={rule.msg} className={"flex items-center gap-1.5 " + (rule.ok ? "text-klasse-green dark:text-klasse-green-300" : "text-muted-foreground")}>
            {rule.ok ? <CheckCircle2 size={13} className="shrink-0" aria-hidden="true" /> : <Circle size={13} className="shrink-0" aria-hidden="true" />}
            <span className="sr-only">{rule.ok ? "Cumprido: " : "Pendente: "}</span>{rule.msg}
          </li>
        ))}
      </ul>
    </div>
  );
}
