"use client";

import React, { useMemo, useState, useRef } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Plus, Copy, Check } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { INSTITUTIONAL_STAFF_ROLES, INSTITUTIONAL_STAFF_LABELS, isInstitutionalStaffRole, DIRECTOR_GENERAL_STAFF_ROLES, canDirectorGeneralManageRole, SCHOOL_STAFF_DISPLAY_LABELS, type InstitutionalStaffRole } from "@/lib/auth/institutional-staff";
import { useInstitutionalStaffAvailability } from "@/hooks/useInstitutionalStaffAvailability";
import { InstitutionalStaffAvailability } from "@/components/ui/InstitutionalStaffAvailability";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildPortalHref } from "@/lib/navigation";
import {
  ArrowLeftIcon,
  UserPlusIcon,
  CheckCircleIcon,
  ExclamationTriangleIcon,
  ClipboardDocumentCheckIcon,
} from "@heroicons/react/24/outline";

type Papel = InstitutionalStaffRole | "admin" | "staff_admin" | "secretaria" | "financeiro" | "secretaria_financeiro" | "admin_financeiro";

export default function NovoFuncionarioPage({ embedded = false, secretaryOnly = false, directorGeneral = false, onCreated, onClose, onBusyChange }: { embedded?: boolean; secretaryOnly?: boolean; directorGeneral?: boolean; onCreated?: () => void; onClose?: () => void; onBusyChange?: (busy: boolean) => void } = {}) {
  const router = useRouter();
  const p = useParams() as Record<string, string | string[] | undefined>;
  const escolaId = useMemo(() => (Array.isArray(p.id) ? p.id[0] : (p.id ?? "")), [p.id]);
  const { escolaSlug } = useEscolaId();
  const escolaParam = escolaSlug || escolaId;

  const [form, setForm] = useState({
    nome: "",
    email: "",
    telefone: "",
    papel: "secretaria" as Papel,
  });
  const { status: institutionalStatus, retry: retryInstitutional } = useInstitutionalStaffAvailability(escolaId, !secretaryOnly);
  const institutionalAvailable = institutionalStatus === "available";
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [msg, setMsg] = useState<null | { ok: boolean; text: string }>(null);
  const [credentials, setCredentials] = useState<null | {
    email: string;
    senha?: string | null;
    emailSent?: boolean;
  }>(null);
  const [copied, setCopied] = useState(false);

  const handleChange = (k: keyof typeof form, v: string) => setForm(prev => ({ ...prev, [k]: v }));

  const formatPhone = (value: string) => {
    const digits = value.replace(/\D/g, "").slice(0, 11);
    if (digits.length <= 2) return digits;
    if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
    if (digits.length <= 10) {
      return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
    }
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || (secretaryOnly && credentials)) return;
    setMsg(null);
    setCopied(false);
    setCredentials(null);
    if (directorGeneral && !canDirectorGeneralManageRole(form.papel)) return setMsg({ ok: false, text: "Cargo não autorizado." });
    if (!secretaryOnly && INSTITUTIONAL_STAFF_ROLES.some(role => role === form.papel) && !institutionalAvailable)
      return setMsg({ ok: false, text: "Perfil institucional indisponível nesta escola." });
    if (!form.nome.trim()) return setMsg({ ok: false, text: "Informe o nome." });
    if (!form.email.trim()) return setMsg({ ok: false, text: "Informe o email." });
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim())) {
      return setMsg({ ok: false, text: "Informe um email válido." });
    }
    try {
      submittingRef.current = true;
      setSubmitting(true);
      onBusyChange?.(true);
      const res = await fetch(`/api/escolas/${escolaId}/usuarios/invite`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nome: form.nome.trim(),
          email: form.email.trim().toLowerCase(),
          telefone: secretaryOnly ? form.telefone.trim() || null : form.telefone.replace(/\D/g, "") || null,
          papel: secretaryOnly ? "secretaria" : form.papel,
          ...(secretaryOnly ? { scope: "secretaria" } : {}),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) throw new Error(json?.error || "Falha ao criar funcionário");

      const { senha_temp } = json as { senha_temp?: string };

      setCredentials({
        email: form.email.trim().toLowerCase(),
        senha: senha_temp,
        emailSent: json.emailStatus?.ok === true,
      });
      setMsg({ ok: true, text: "Funcionário criado com sucesso!" });
      onCreated?.();
      // Não redireciona automaticamente para permitir copiar credenciais
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setMsg({ ok: false, text: message });
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
      onBusyChange?.(false);
    }
  };

  if (secretaryOnly) {
    const field = "w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
    if (credentials) return (
      <div className="space-y-4 text-sm">
        <div className="flex items-center gap-2 font-semibold text-klasse-green"><Check className="h-5 w-5" /> Secretário criado</div>
        <div className="space-y-2 rounded-xl border border-border p-4">
          <div><span className="text-muted-foreground">E-mail:</span> {credentials.email}</div>
          {credentials.senha && <div><span className="text-muted-foreground">Senha temporária:</span> <span className="font-mono break-all">{credentials.senha}</span></div>}
          <p role="status" className="text-muted-foreground">{credentials.emailSent ? "E-mail enviado." : "Não foi possível enviar o e-mail."}</p>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {credentials.senha && <Button tone="gray" variant="outline" onClick={async () => {
            try {
              await navigator.clipboard.writeText("E-mail: " + credentials.email + "\nSenha temporária: " + credentials.senha);
              setCopied(true);
            } catch { setMsg({ ok: false, text: "Não foi possível copiar." }); }
          }}><Copy className="h-4 w-4" /> {copied ? "Copiado" : "Copiar acesso"}</Button>}
          <Button tone="gold" onClick={onClose}>Concluir</Button>
        </div>
        {msg && !msg.ok && <p role="alert" className="text-red-600">{msg.text}</p>}
      </div>
    );
    return (
      <form onSubmit={onSubmit} className="space-y-4 text-sm">
        <label className="block space-y-1"><span className="font-medium">Nome completo</span><input className={field} required value={form.nome} onChange={e => handleChange("nome", e.target.value)} disabled={submitting} autoComplete="name" /></label>
        <label className="block space-y-1"><span className="font-medium">E-mail</span><input className={field} required type="email" value={form.email} onChange={e => handleChange("email", e.target.value)} disabled={submitting} autoComplete="email" /></label>
        <label className="block space-y-1"><span className="font-medium">Telefone (opcional)</span><input className={field} type="tel" placeholder="+244" value={form.telefone} onChange={e => handleChange("telefone", e.target.value)} disabled={submitting} autoComplete="tel" /></label>
        <div className="space-y-1"><span className="font-medium">Perfil</span><div className="rounded-xl border border-border bg-muted px-3 py-2.5">Secretaria</div></div>
        {msg && !msg.ok && <p role="alert" className="text-red-600">{msg.text}</p>}
        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <Button type="button" variant="outline" tone="gray" onClick={onClose} disabled={submitting}>Cancelar</Button>
          <Button type="submit" tone="gold" disabled={submitting}><Plus className="h-4 w-4" /> {submitting ? "A criar…" : "Criar secretário"}</Button>
        </div>
      </form>
    );
  }

  return (
    <div className={`${embedded ? "" : "min-h-screen bg-muted"}`}>
      <div className={`${embedded ? "" : "max-w-2xl mx-auto px-4 py-8"}`}>
        {!embedded && (
          <div className="flex border-b border-border mb-6">
            {["novo", "funcionarios"].map((tab) => (
              <Link
                key={tab}
                href={
                  tab === "funcionarios" ? buildPortalHref(escolaParam, "/funcionarios") : buildPortalHref(escolaParam, "/funcionarios/novo")
                }
                className={`px-6 py-3 font-medium relative ${
                  tab === "novo" ? "text-amber" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {tab === "novo" ? "Cadastrar" : "Funcionários"}
                {tab === "novo" && (
                  <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-amber" />
                )}
              </Link>
            ))}
          </div>
        )}
        {!embedded && (
          <div className="mb-4">
            <button
              type="button"
              onClick={() => router.back()}
              className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-emerald transition-colors"
            >
              <ArrowLeftIcon className="w-4 h-4" />
              Voltar
            </button>
          </div>
        )}

        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-14 h-14 bg-emerald rounded-full mb-3">
            <UserPlusIcon className="w-7 h-7 text-white" />
          </div>
          <h1 className="text-2xl font-bold text-foreground">Cadastrar Funcionário</h1>
          <p className="text-muted-foreground mt-1">Crie utilizadores da escola com o perfil adequado</p>
        </div>

        <form onSubmit={onSubmit} className="bg-card rounded-2xl shadow p-6 border border-border space-y-6">
          <div className="grid md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">Nome Completo *</label>
              <input
                value={form.nome}
                onChange={e => handleChange("nome", e.target.value)}
                placeholder="Ex: Maria Souza"
                className="w-full border border-border rounded-xl p-3 focus:ring-4 focus:ring-amber/20 focus:border-amber"
                disabled={submitting}
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">Email *</label>
              <input
                type="email"
                value={form.email}
                onChange={e => handleChange("email", e.target.value)}
                placeholder="Ex: maria@escola.com"
                className="w-full border border-border rounded-xl p-3 focus:ring-4 focus:ring-amber/20 focus:border-amber"
                disabled={submitting}
                required
              />
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">Telefone</label>
              <input
                value={form.telefone}
                onChange={e => handleChange("telefone", formatPhone(e.target.value))}
                placeholder="Ex: (11) 99999-9999"
                className="w-full border border-border rounded-xl p-3 focus:ring-4 focus:ring-amber/20 focus:border-amber"
                disabled={submitting}
                inputMode="tel"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">Papel *</label>
              <select
                value={form.papel}
                onChange={e => handleChange("papel", e.target.value)}
                className="w-full border border-border rounded-xl p-3 focus:ring-4 focus:ring-amber/20 focus:border-amber"
                disabled={submitting}
              >
                {directorGeneral ? DIRECTOR_GENERAL_STAFF_ROLES.map(role => (
                  <option key={role} value={role} disabled={isInstitutionalStaffRole(role) && !institutionalAvailable}>
                    {role === "financeiro" ? "Financeiro" : SCHOOL_STAFF_DISPLAY_LABELS[role]}
                    {isInstitutionalStaffRole(role) && !institutionalAvailable ? " — indisponível" : ""}
                  </option>
                )) : <>
                <option value="secretaria">Secretaria</option>
                <option value="financeiro">Financeiro</option>
                <option value="secretaria_financeiro">Secretaria + Financeiro</option>
                <option value="admin_financeiro">Director-Geral</option>
                <option value="staff_admin">Staff Admin</option>
                <option value="admin">Administrador</option>
                {INSTITUTIONAL_STAFF_ROLES.map(role => <option key={role} value={role} disabled={!institutionalAvailable}>{INSTITUTIONAL_STAFF_LABELS[role]}{!institutionalAvailable ? (institutionalStatus === "checking" ? " — a verificar" : " — indisponível") : ""}</option>)}
                </>}

              </select>
              <InstitutionalStaffAvailability status={institutionalStatus} retry={retryInstitutional} disabled={submitting} />
              <p className="text-xs text-muted-foreground mt-1">Para Secretaria, será gerado um número de login automático.</p>
            </div>
          </div>

          {msg && (
            <div className={`p-3 rounded-xl border text-sm ${msg.ok ? "bg-emerald/10 border-emerald/20 text-emerald" : "bg-red-50 border-red-200 text-red-800"}`}>
              <div className="flex items-center gap-2">
                {msg.ok ? <CheckCircleIcon className="w-5 h-5" /> : <ExclamationTriangleIcon className="w-5 h-5" />}
                <span>{msg.text}</span>
              </div>
            </div>
          )}

          {credentials && (
            <div className="rounded-xl border border-emerald/20 bg-emerald/10 p-4 text-sm text-emerald">
              <div className="flex items-center gap-2 font-semibold">
                <ClipboardDocumentCheckIcon className="h-4 w-4" />
                Credenciais geradas
              </div>
              <div className="mt-2 space-y-1">
                <div>Email: {credentials.email}</div>
                <div>Senha temporária: {credentials.senha || "—"}</div>
                <div>Número de login: —</div>
              </div>
              <button
                type="button"
                className="mt-3 rounded-lg border border-emerald/30 bg-card px-3 py-1 text-xs font-semibold text-emerald"
                onClick={async () => {
                  const payload = `Email: ${credentials.email}\nSenha temporária: ${credentials.senha || ""}`.trim();
                  try {
                    await navigator.clipboard.writeText(payload);
                    setCopied(true);
                  } catch {
                    setCopied(false);
                  }
                }}
              >
                {copied ? "Credenciais copiadas" : "Copiar credenciais"}
              </button>
            </div>
          )}

          <div className="flex items-center justify-between">
            <Button type="button" variant="outline" tone="gray" onClick={() => embedded && onClose ? onClose() : router.back()}>
              {embedded && onClose ? "Fechar" : "Voltar"}
            </Button>
            <Button type="submit" tone="gold" disabled={submitting || (isInstitutionalStaffRole(form.papel) && !institutionalAvailable)}>
              {submitting ? "Criando Funcionário..." : "Criar Funcionário"}
            </Button>
          </div>
        </form>

        <div className="mt-6 rounded-xl border border-amber/20 bg-amber/10 p-4 text-sm text-amber">
          • Após criar, copie o e-mail e a senha temporária exibidos acima. Para Secretaria, também exibimos o número de login.
        </div>
      </div>
    </div>
  );
}
