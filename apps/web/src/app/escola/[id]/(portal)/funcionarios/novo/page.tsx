"use client";

import React, { useMemo, useState, useRef } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Plus, Copy, Check, ArrowLeft, CircleCheck, TriangleAlert } from "lucide-react";
import { AngolanPhoneInput } from "@/components/ui/AngolanPhoneInput";
import { normalizeAngolanPhone } from "@/lib/phone/angola";
import { Button } from "@/components/ui/Button";
import { INSTITUTIONAL_STAFF_ROLES, INSTITUTIONAL_STAFF_LABELS, isInstitutionalStaffRole, DIRECTOR_GENERAL_STAFF_ROLES, canDirectorGeneralManageRole, SCHOOL_STAFF_DISPLAY_LABELS, type InstitutionalStaffRole } from "@/lib/auth/institutional-staff";
import { useInstitutionalStaffAvailability } from "@/hooks/useInstitutionalStaffAvailability";
import { InstitutionalStaffAvailability } from "@/components/ui/InstitutionalStaffAvailability";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildPortalHref } from "@/lib/navigation";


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

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || credentials) return;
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
    const telefone = normalizeAngolanPhone(form.telefone);
    if (telefone === undefined) return setMsg({ ok: false, text: "Introduza um telefone com 9 dígitos." });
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
          telefone,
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
      const message = e instanceof Error ? e.message : "Não foi possível criar o funcionário.";
      setMsg({ ok: false, text: message === "Failed to fetch" ? "Sem ligação. Tente novamente." : message });
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
      onBusyChange?.(false);
    }
  };

  const field = "w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
  if (credentials) return (
      <div className="space-y-4 text-sm">
        <div className="flex items-center gap-2 font-semibold text-klasse-green"><Check className="h-5 w-5" /> Funcionário criado</div>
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
          <Button tone="gold" onClick={() => { if (onClose) onClose(); else { setCredentials(null); setMsg(null); setForm({ nome: "", email: "", telefone: "", papel: "secretaria" }); } }}>Concluir</Button>
        </div>
        {msg && !msg.ok && <p role="alert" className="text-red-600">{msg.text}</p>}
      </div>
    );
  if (secretaryOnly) {
    return (
      <form onSubmit={onSubmit} className="space-y-4 text-sm">
        <label className="block space-y-1"><span className="font-medium">Nome completo</span><input className={field} required value={form.nome} onChange={e => handleChange("nome", e.target.value)} disabled={submitting} autoComplete="name" /></label>
        <label className="block space-y-1"><span className="font-medium">E-mail</span><input className={field} required type="email" value={form.email} onChange={e => handleChange("email", e.target.value)} disabled={submitting} autoComplete="email" /></label>
        <AngolanPhoneInput value={form.telefone} onChange={value => handleChange("telefone", value)} disabled={submitting} />
        <div className="space-y-1"><span className="font-medium">Perfil</span><div className="rounded-xl border border-border bg-muted px-3 py-2.5">Secretaria</div></div>
        {msg && !msg.ok && <p role="alert" className="text-red-600">{msg.text}</p>}
        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <Button type="button" variant="outline" tone="gray" onClick={onClose} disabled={submitting}>Cancelar</Button>
          <Button type="submit" tone="gold" disabled={submitting||!!credentials}><Plus className="h-4 w-4" /> {submitting ? "A criar…" : "Criar secretário"}</Button>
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
              <ArrowLeft className="w-4 h-4" />
              Voltar
            </button>
          </div>
        )}

        {!embedded && <h1 className="mb-4 text-xl font-semibold text-klasse-green">Novo funcionário</h1>}
        <form onSubmit={onSubmit} className={embedded ? "space-y-4 text-sm" : "rounded-xl border border-border bg-card p-5 space-y-4 text-sm"}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">Nome completo *</label>
              <input
                value={form.nome}
                onChange={e => handleChange("nome", e.target.value)}
                placeholder="Nome do funcionário"
                className={field}
                disabled={submitting}
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">E-mail *</label>
              <input
                type="email"
                value={form.email}
                onChange={e => handleChange("email", e.target.value)}
                placeholder="nome@exemplo.ao"
                className={field}
                disabled={submitting}
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <AngolanPhoneInput value={form.telefone} onChange={value => handleChange("telefone", value)} disabled={submitting} />
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">Cargo *</label>
              <select
                value={form.papel}
                onChange={e => handleChange("papel", e.target.value)}
                className={field}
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
                <option value="admin">{SCHOOL_STAFF_DISPLAY_LABELS.admin}</option>
                {INSTITUTIONAL_STAFF_ROLES.map(role => <option key={role} value={role} disabled={!institutionalAvailable}>{INSTITUTIONAL_STAFF_LABELS[role]}{!institutionalAvailable ? (institutionalStatus === "checking" ? " — a verificar" : " — indisponível") : ""}</option>)}
                </>}

              </select>
              <InstitutionalStaffAvailability status={institutionalStatus} retry={retryInstitutional} disabled={submitting} />

            </div>
          </div>

          {msg && (
            <div className={`p-3 rounded-xl border text-sm ${msg.ok ? "bg-emerald/10 border-emerald/20 text-emerald" : "bg-red-50 border-red-200 text-red-800"}`}>
              <div className="flex items-center gap-2">
                {msg.ok ? <CircleCheck className="w-5 h-5" /> : <TriangleAlert className="w-5 h-5" />}
                <span>{msg.text}</span>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" tone="gray" disabled={submitting} onClick={() => embedded && onClose ? onClose() : router.back()}>
              {embedded && onClose ? "Cancelar" : "Voltar"}
            </Button>
            <Button type="submit" tone="gold" disabled={submitting || (isInstitutionalStaffRole(form.papel) && !institutionalAvailable)}>
              <Plus className="h-4 w-4" /> {submitting ? "A criar…" : "Criar funcionário"}
            </Button>
          </div>
        </form>

      </div>
    </div>
  );
}
