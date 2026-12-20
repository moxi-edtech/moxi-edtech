"use client";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import React, { useEffect, useState, useCallback, useRef } from "react";
import { normalizeSmsGuardianPhone, smsFinanceContactVersion } from "@/lib/klasse-connect/communication-view";
import { Plus, X } from "lucide-react";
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

// --- HELPERS ESTÁTICOS (Fora do render) ---
const getCanalNome = (canal: string) => {
  const canais: Record<string, string> = {
    whatsapp: "WhatsApp",
    sms: "SMS",
    email: "Email",
    push: "Push",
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
      error("Ano letivo em modo de consulta", "As campanhas de cobrança estão bloqueadas neste ano.");
      return;
    }
    
    if (!novaCampanha.nome || !novaCampanha.canal) {
      error("Título e canal são obrigatórios.");
      return;
    }
    
    if (selecionadosRadar.length === 0) {
      error("Selecione pelo menos um aluno no radar para criar a campanha.");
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

      success(sms ? "Cobranças registadas na fila de SMS." : "Campanha registada. O envio ainda não foi confirmado.");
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
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <DashboardHeader
              title="Sistema de Cobranças"
              description="Acompanhe cobranças, prepare lembretes e campanhas."
              breadcrumbs={[
                { label: "Início", href: `/escola/${escolaId}` },
                { label: secretaria ? "Secretaria" : "Financeiro", href: buildContextualPortalHref(escolaId, secretaria ? "/secretaria" : "/financeiro", pathname) },
                { label: "Radar" },
              ]}
            />
          </div>
          <button
            onClick={() => setMostrarCriarCampanha(true)}
            disabled={writeBlockedByAcademicYear}
            title={writeBlockedByAcademicYear ? "Edição bloqueada no ano histórico" : undefined}
            className="flex items-center gap-2 rounded-xl bg-emerald px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:bg-emerald/90 hover:shadow-md disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            Nova Campanha
          </button>
        </div>

        <nav
          aria-label="Vistas de cobranças"
          className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-2 shadow-sm"
        >
          <Link href={buildFinancialWorkspaceHref(escolaId, "cobrancas", pathname, academicYearId)} className="rounded-xl px-3 py-2 text-sm font-semibold text-muted-foreground hover:bg-muted">Cobranças</Link>
          <span
            aria-current="page"
            className="rounded-xl bg-klasse-gold px-3 py-2 text-sm font-semibold text-klasse-gold-900 hover:brightness-95"
          >
            Inadimplência
          </span>
          <Link
            href={buildFinancialWorkspaceHref(escolaId, "turmas-alunos", pathname, academicYearId)}
            className="rounded-xl px-3 py-2 text-sm font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            Alunos e turmas
          </Link>
        </nav>

        {/* CONTEÚDO */}
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          
          {/* COLUNA ESQUERDA - Radar (Ocupa 2/3 em telas grandes) */}
          <div className="lg:col-span-2 space-y-6">
            <div className="rounded-xl border border-border bg-card p-6 shadow-sm">
              <div className="mb-4">
                <h2 className="font-semibold text-lg text-foreground">Radar de Inadimplência</h2>
                <p className="text-sm text-muted-foreground">
                  Selecione alunos em atraso para criar campanhas de cobrança.
                </p>
              </div>
            <RadarInadimplenciaActive
              onSelectionChange={setSelecionadosRadar}
              disableActions={writeBlockedByAcademicYear}
              schoolId={escolaId}
            />
            </div>
          </div>

          {/* COLUNA DIREITA - Sidebar de Status */}
          <div className="space-y-6">
            
            {/* Box de Seleção Atual */}
            <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
              <h3 className="font-semibold text-sm text-foreground mb-2 uppercase tracking-wide">
                Público Alvo
              </h3>
              <p className="text-sm text-muted-foreground">
                {selecionadosRadar.length > 0 ? (
                  <span className="font-medium text-emerald">
                    {selecionadosRadar.length} aluno(s) selecionado(s)
                  </span>
                ) : (
                  "Nenhum aluno selecionado."
                )}
              </p>
            </div>

            {/* Lista de Campanhas */}
            <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
              <h3 className="font-semibold text-sm text-foreground mb-4 uppercase tracking-wide">
                Últimas Campanhas
              </h3>
              {loadingCampanhas ? (
                <p className="text-sm text-muted-foreground">A carregar...</p>
              ) : campanhas.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhuma campanha encontrada.</p>
              ) : (
                <ul className="space-y-3">
                  {campanhas.slice(0, 5).map((c) => (
                    <li key={c.id} className="flex flex-col p-3 rounded-xl border border-border bg-muted">
                      <div className="flex justify-between items-start mb-1">
                        <span className="font-semibold text-sm truncate">{c.nome}</span>
                        <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-muted-foreground/15 text-muted-foreground">
                          {c.status}
                        </span>
                      </div>
                      <div className="flex justify-between items-center text-xs text-muted-foreground">
                        <span>{getCanalNome(c.canal)}</span>
                        <span>{c.created_at ? new Date(c.created_at).toLocaleDateString() : "-"}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>

        {/* MODAL NOVA CAMPANHA */}
        {mostrarCriarCampanha && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-klasse-dark/40 backdrop-blur-sm p-4">
            <div className="bg-card rounded-xl w-full max-w-md overflow-hidden animate-in fade-in zoom-in-95 duration-200 border border-border shadow-xl">
              <div className="flex justify-between items-center p-5 border-b border-border bg-muted/50">
                <h2 className="text-lg font-bold text-foreground">Nova Campanha</h2>
                <button 
                  onClick={() => setMostrarCriarCampanha(false)}
                  className="text-muted-foreground hover:text-foreground transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleCreateSubmit} className="p-5 space-y-5">
                <div>
                  <label className="block text-sm font-semibold text-foreground mb-1.5">Título da Campanha</label>
                  <input
                    type="text"
                    value={novaCampanha.nome}
                    onChange={(e) => setNovaCampanha({ ...novaCampanha, nome: e.target.value })}
                    className="w-full rounded-xl border border-border bg-card px-4 py-2.5 text-sm outline-none transition-all focus:border-amber focus:ring-4 focus:ring-amber/20"
                    placeholder="Ex: Cobrança Mensalidade Março"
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
                      <option value="push">Push</option>
                    </select>
                  </div>

                  {novaCampanha.canal==="sms" ? <p className="text-sm">KLASSE: consulte a situação financeira no portal da escola.</p> : <div>
                    <label className="block text-sm font-semibold text-foreground mb-1.5">Template</label>
                    <select
                      value={novaCampanha.template_id ?? ""}
                      onChange={(e) => setNovaCampanha({ ...novaCampanha, template_id: e.target.value })}
                      className="w-full rounded-xl border border-border bg-card px-4 py-2.5 text-sm outline-none transition-all focus:border-amber focus:ring-4 focus:ring-amber/20"
                    >
                      <option value="">Selecione...</option>
                      {templates.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.nome}
                        </option>
                      ))}
                    </select>
                  </div>}
                </div>

                {novaCampanha.canal==="sms" && <p className="text-xs text-muted-foreground">{selecionadosRadar.length} {selecionadosRadar.length === 1 ? "aluno" : "alunos"} · contactos autorizados</p>}
                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={submitting || writeBlockedByAcademicYear}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald px-4 py-3 text-sm font-bold text-white transition-all hover:bg-emerald/90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {submitting ? "A registar…" : novaCampanha.canal==="sms" ? "Enviar SMS" : "Criar campanha"}
                  </button>
                  {selecionadosRadar.length === 0 && (
                    <p className="text-center text-xs text-rose-600 mt-2 font-medium">
                      Aviso: Selecione alunos no radar antes de disparar.
                    </p>
                  )}
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
