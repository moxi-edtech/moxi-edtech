"use client";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import React, { useEffect, useState, useCallback, useRef } from "react";
import { normalizeSmsGuardianPhone, smsFinanceContactVersion } from "@/lib/klasse-connect/communication-view";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ModalShell } from "@/components/ui/ModalShell";
import { useToast } from "@/components/feedback/FeedbackSystem";
import RadarInadimplenciaActive, {
  type RadarEntry,
} from "@/app/financeiro/_components/RadarInadimplenciaActive";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import Link from "next/link";
import { useParams, usePathname, useSearchParams } from "next/navigation";
import { buildFinancialWorkspaceHref, buildContextualPortalHref } from "@/lib/navigation";
import { ACADEMIC_YEAR_PARAM } from "@/lib/academic-year/context";

// --- TIPAGENS ---
type Campanha = {
  id: string;
  nome: string;
  canal: "whatsapp" | "sms" | "email" | "push";
  template_id?: string | null;
  agendada_em?: string | null;
  status: "rascunho" | "agendada" | "enviando" | "concluida" | "pausada";
  criado_por?: string;
  created_at?: string | null;
};

type TemplateMensagem = {
  id: string;
  nome: string;
  canal: string;
  corpo: string;
};

const ESTADO_AVISO: Record<string, string> = {
  rascunho: "Rascunho", agendada: "Agendado", enviando: "A enviar", concluida: "Concluído", pausada: "Em pausa",
};

// --- HELPERS ESTÁTICOS (Fora do render) ---
const getCanalNome = (canal: string) => {
  const canais: Record<string, string> = {
    whatsapp: "WhatsApp",
    sms: "SMS",
    email: "Email",
    push: "Portal do aluno",
  };
  return canais[canal] || canal;
};

export default function SistemaCobrancas() {
  const params = useParams();
  const pathname = usePathname();
  const escolaId = params?.id as string;
  const secretaria = /^\/(?:escola\/[^/]+\/)?secretaria(?:\/|$)/.test(pathname ?? "");
  const searchParams = useSearchParams();
  const academicYearId = searchParams?.get(ACADEMIC_YEAR_PARAM);
  const [writeBlockedByAcademicYear, setWriteBlockedByAcademicYear] = useState(true);
  const [resolvedYear, setResolvedYear] = useState<string | null>(null);
  const campaignRequest = useRef<{identity:string;key:string}|null>(null);
  const sending = useRef(false);
  const hasFetched = useRef(false);
  const { success, error } = useToast();

  // --- ESTADOS ---
  const [campanhas, setCampanhas] = useState<Campanha[]>([]);
  const [templates, setTemplates] = useState<TemplateMensagem[]>([]);
  const [selecionadosRadar, setSelecionadosRadar] = useState<RadarEntry[]>([]);
  
  const [loadingCampanhas, setLoadingCampanhas] = useState(true);
  const [loadingTemplates, setLoadingTemplates] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [mostrarCriarCampanha, setMostrarCriarCampanha] = useState(false);

  const [novaCampanha, setNovaCampanha] = useState<Partial<Campanha>>({
    nome: "",
    canal: "whatsapp",
    template_id: undefined,
  });

  useEffect(() => {
    const query = "?" + new URLSearchParams({ escola_id: escolaId, ...(academicYearId ? { [ACADEMIC_YEAR_PARAM]: academicYearId } : {}) });
    setWriteBlockedByAcademicYear(true);
    const controller = new AbortController();
    setResolvedYear(null);
    fetch(`/api/academic-context${query}`, { cache: "no-store", signal: controller.signal })
      .then((response) => response.json())
      .then((json) => {
        if (controller.signal.aborted) return;
        setResolvedYear(json?.ok ? json.context?.anoLetivoId ?? null : null);
        setWriteBlockedByAcademicYear(!json?.ok || json.context?.mode !== "CURRENT");
      })
      .catch(() => { if (!controller.signal.aborted) setWriteBlockedByAcademicYear(true); });
    return () => controller.abort();
  }, [academicYearId, escolaId]);

  // --- FETCHING ---
  const fetchCampanhas = useCallback(async () => {
    if (!escolaId) return;
    setLoadingCampanhas(true);
    try {
      const res = await fetch(`/api/financeiro/cobrancas/campanhas?escolaId=${encodeURIComponent(escolaId)}`, { cache: "no-store" });
      if (!res.ok) throw new Error("Falha ao buscar campanhas.");
      const json = await res.json();
      setCampanhas(Array.isArray(json) ? json : json.data ?? []);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Erro desconhecido";
      error(message);
    } finally {
      setLoadingCampanhas(false);
    }
  }, [escolaId, error]);

  const fetchTemplates = useCallback(async () => {
    if (!escolaId) return;
    setLoadingTemplates(true);
    try {
      const res = await fetch(`/api/financeiro/cobrancas/templates?escolaId=${encodeURIComponent(escolaId)}`, { cache: "no-store" });
      if (!res.ok) throw new Error("Falha ao buscar templates.");
      const json = await res.json();
      setTemplates(Array.isArray(json) ? json : json.data ?? []);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Erro desconhecido";
      error(message);
    } finally {
      setLoadingTemplates(false);
    }
  }, [escolaId, error]);

  useEffect(() => {
    if (hasFetched.current || !escolaId) return;
    hasFetched.current = true;
    fetchCampanhas();
    fetchTemplates();
  }, [escolaId, fetchCampanhas, fetchTemplates]);

  // --- ACTIONS ---
  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (writeBlockedByAcademicYear) {
      error("Ano letivo em modo de consulta", "Só pode enviar avisos no ano lectivo actual.");
      return;
    }
    
    if (!novaCampanha.nome || !novaCampanha.canal) {
      error("Indique o nome e o canal.");
      return;
    }
    
    if (selecionadosRadar.length === 0) {
      error("Seleccione pelo menos um aluno.");
      return;
    }

    if(sending.current)return;
    sending.current=true;
    setSubmitting(true);
    try {
      const alunosSelecionados = Array.from(
        new Set(selecionadosRadar.map((entry) => entry.aluno_id))
      );
      
      let sms;
      if(novaCampanha.canal==="sms"){
        const targets = await Promise.all(selecionadosRadar.map(async entry=>{
          const phone=normalizeSmsGuardianPhone(entry.telefone);
          if(!entry.smsTarget || !phone) throw new Error("A selecção inclui um aluno sem contacto ou matrícula elegível.");
          const {school,matricula}=entry.smsTarget;
          return {matricula,version:await smsFinanceContactVersion(school,matricula,phone)};
        }));
        targets.sort((a,b)=>a.matricula.localeCompare(b.matricula));
        const school=selecionadosRadar[0].smsTarget!.school;
        const identity=JSON.stringify([school,academicYearId,novaCampanha.nome,targets]);
        if(campaignRequest.current?.identity!==identity)campaignRequest.current={identity,key:crypto.randomUUID()};
        sms={school,key:campaignRequest.current.key,consent:true,targets};
      }
      const payload = {
        sms,
        escolaId,
        nome: novaCampanha.nome,
        canal: novaCampanha.canal,
        templateId: sms ? null : novaCampanha.template_id ?? null,
        destinatariosTipo: "selecionados",
        destinatariosIds: alunosSelecionados,
        dataAgendamento: new Date().toISOString(),
        ano_letivo_id: resolvedYear,
      };

      const res = await fetch("/api/financeiro/cobrancas/campanhas/nova", {
        method: "POST",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify(payload),
      });
      
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || json?.message || "Erro ao criar campanha.");
      }

      success(sms ? "Cobranças registadas na fila de SMS." : "Aviso registado. O envio ainda não foi confirmado.");
      campaignRequest.current=null;
      setMostrarCriarCampanha(false);
      
      const created = json.campaign ?? json.data;
      if (created) {
        setCampanhas((prev) => [created, ...prev]);
      } else {
        fetchCampanhas(); // Fallback
      }
      
      // Reset form
      setNovaCampanha({ nome: "", canal: "whatsapp", template_id: undefined });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Erro desconhecido";
      error(message);
    } finally {
      sending.current=false;
      setSubmitting(false);
    }
  };

  return (
    <div className="font-sora text-foreground">
      {/* Sem `<main>` próprio: o AppShell já abre um e soma `p-4 md:p-6`. Dois
          `<main>` aninhados são HTML inválido e duplicam a goteira. A largura e
          a goteira seguem o `AlunosListClient`. */}
      <div className={`${PORTAL_PAGE_INSET} space-y-6`}>
        
        {/* HEADER */}
        <DashboardHeader
          title="Avisos de cobrança"
          largeDesktopTitle
          contextualFinancialNavigation
          breadcrumbs={[
            { label: secretaria ? "Secretaria" : "Financeiro", href: buildContextualPortalHref(escolaId, secretaria ? "/secretaria" : "/financeiro", pathname) },
            { label: "Avisos de cobrança" },
          ]}
          actions={
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline" size="lg">
                <Link href={buildFinancialWorkspaceHref(escolaId, "cobrancas", pathname, academicYearId)}>Cobranças</Link>
              </Button>
              <Button asChild variant="outline" size="lg">
                <Link href={buildFinancialWorkspaceHref(escolaId, "turmas-alunos", pathname, academicYearId)}>Ver por turma</Link>
              </Button>
              <Button
                type="button"
                size="lg"
                onClick={() => setMostrarCriarCampanha(true)}
                disabled={writeBlockedByAcademicYear || selecionadosRadar.length === 0}
                title={writeBlockedByAcademicYear ? "Só no ano lectivo actual" : selecionadosRadar.length === 0 ? "Seleccione os alunos a avisar" : undefined}
              >
                <Send /> {selecionadosRadar.length > 0 ? `Avisar ${selecionadosRadar.length} ${selecionadosRadar.length === 1 ? "aluno" : "alunos"}` : "Avisar alunos"}
              </Button>
            </div>
          }
        />

        <section aria-label="Alunos em atraso">
          <RadarInadimplenciaActive
            onSelectionChange={setSelecionadosRadar}
            disableActions={writeBlockedByAcademicYear}
            schoolId={escolaId}
          />
        </section>

        {!loadingCampanhas && campanhas.length > 0 && (
          <section aria-label="Últimos avisos" className="rounded-xl border border-border bg-card shadow-sm">
            <h2 className="border-b border-border px-5 py-4 text-base font-semibold text-foreground">Últimos avisos</h2>
            <ul className="divide-y divide-border">
              {campanhas.slice(0, 5).map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-4 px-5 py-3 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-foreground">{c.nome}</span>
                    <span className="text-xs text-muted-foreground">
                      {getCanalNome(c.canal)}{c.created_at ? ` · ${new Date(c.created_at).toLocaleDateString("pt-AO")}` : ""}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{ESTADO_AVISO[c.status] ?? "Em preparação"}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* MODAL NOVA CAMPANHA */}
        {mostrarCriarCampanha && (
          <ModalShell open title="Avisar encarregados" onClose={() => setMostrarCriarCampanha(false)} closeDisabled={submitting}>
              <form onSubmit={handleCreateSubmit} className="space-y-5">
                <div>
                  <label className="block text-sm font-semibold text-foreground mb-1.5">Nome do aviso</label>
                  <input
                    type="text"
                    value={novaCampanha.nome}
                    onChange={(e) => setNovaCampanha({ ...novaCampanha, nome: e.target.value })}
                    className="w-full rounded-xl border border-border bg-card px-4 py-2.5 text-sm outline-none transition-all focus:border-amber focus:ring-4 focus:ring-amber/20"
                    placeholder="Ex.: Propina de Março"
                    required
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-semibold text-foreground mb-1.5">Canal</label>
                    <select
                      value={novaCampanha.canal}
                      onChange={(e) => setNovaCampanha({ ...novaCampanha, canal: e.target.value as Campanha['canal'] })}
                      className="w-full rounded-xl border border-border bg-card px-4 py-2.5 text-sm outline-none transition-all focus:border-amber focus:ring-4 focus:ring-amber/20"
                      required
                    >
                      <option value="whatsapp">WhatsApp</option>
                      <option value="sms" disabled={!selecionadosRadar.length || selecionadosRadar.some(entry=>!entry.smsTarget || !normalizeSmsGuardianPhone(entry.telefone))}>SMS</option>
                      <option value="email">Email</option>
                      <option value="push">Portal do aluno</option>
                    </select>
                  </div>

                  {novaCampanha.canal==="sms" ? <p className="text-sm">KLASSE: consulte a situação financeira no portal da escola.</p> : <div>
                    <label className="block text-sm font-semibold text-foreground mb-1.5">Mensagem</label>
                    <select
                      value={novaCampanha.template_id ?? ""}
                      onChange={(e) => setNovaCampanha({ ...novaCampanha, template_id: e.target.value })}
                      className="w-full rounded-xl border border-border bg-card px-4 py-2.5 text-sm outline-none transition-all focus:border-amber focus:ring-4 focus:ring-amber/20"
                    >
                      <option value="">Seleccione</option>
                      {templates.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.nome}
                        </option>
                      ))}
                    </select>
                  </div>}
                </div>

                {novaCampanha.canal==="sms" && <p className="text-xs text-muted-foreground">{selecionadosRadar.length} {selecionadosRadar.length === 1 ? "aluno" : "alunos"}</p>}
                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={submitting || writeBlockedByAcademicYear}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {submitting ? "A registar…" : novaCampanha.canal==="sms" ? "Enviar SMS" : "Enviar aviso"}
                  </button>
                </div>
              </form>
          </ModalShell>
        )}
      </div>
    </div>
  );
}
