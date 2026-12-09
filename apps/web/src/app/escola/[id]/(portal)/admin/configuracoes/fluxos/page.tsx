"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams, usePathname } from "next/navigation";
import Link from "next/link";
import { 
  FileText, // Ícone de validação (papel)
  User,     // Ícone de professor
  Users,    // Ícone de conselho
  ShieldCheck, // Ícone de sistema
  Clock, 
  CalendarClock,




  CheckCircle2,
} from "lucide-react";
import ConfigSystemShell from "@/components/escola/settings/ConfigSystemShell";
import { buildConfigMenuItems } from "../_shared/menuItems";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildContextualPortalHref, buildPortalHref } from "@/lib/navigation";

// --- TYPES ---
type WorkflowStep = {
  id: string;
  title: string;
  description: string;
  role: string;
  icon: any;
  mandatory: boolean;
  active: boolean;
  sla_hours?: number;
};

type DocumentoAdmissao = {
  id: string;
  label: string;
};

type AnoLetivoOption = {
  id: string;
  ano: number;
  ativo?: boolean | null;
  label?: string | null;
};

type ModoPortalAdmissoes = "ingresso_imediato" | "pre_candidatura_proximo_ano";

type AdmissionReadiness = {
  ano_letivo?: number | null;
  operational_readiness?: {
    badges?: Record<string, boolean>;
    blockers?: Array<{ code?: string; title?: string; detail?: string; severity?: string }>;
  };
};

function normalizeDocumentoId(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 120);
}

function parseOptionalAcademicYear(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 2000 && parsed <= 2100 ? parsed : null;
}

function formatApiError(value: unknown, fallback: string) {
  if (typeof value === "string" && value.trim()) return value;
  if (value && typeof value === "object") {
    const flattened = Object.values(value as Record<string, unknown>)
      .flatMap((entry) => (entry && typeof entry === "object" ? Object.values(entry as Record<string, unknown>) : [entry]))
      .flatMap((entry) => Array.isArray(entry) ? entry : [entry])
      .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0);
    if (flattened.length > 0) return flattened.join("; ");
  }
  return fallback;
}

export default function FluxosConfiguracaoPage() {
  const params = useParams() as { id?: string };
  const escolaId = params?.id;
  const { escolaSlug } = useEscolaId();
  const escolaParam = escolaSlug || escolaId;
  const pathname = usePathname();
  const base = buildContextualPortalHref(escolaParam, "/admin/configuracoes", pathname);
  const { success, error: toastError } = useToast();
  
  const menuItems = buildConfigMenuItems(base);

  const [saving, setSaving] = useState(false);
  const [reservaExpiracaoHoras, setReservaExpiracaoHoras] = useState(48);
  const [pendenciaSlaHoras, setPendenciaSlaHoras] = useState(72);
  const [anoLetivoAdmissoes, setAnoLetivoAdmissoes] = useState<number | null>(null);
  const [anoLetivoAdmissoesEfetivoLabel, setAnoLetivoAdmissoesEfetivoLabel] = useState<string | null>(null);
  const [modoPortalAdmissoes, setModoPortalAdmissoes] = useState<ModoPortalAdmissoes>("ingresso_imediato");
  const [anosLetivos, setAnosLetivos] = useState<AnoLetivoOption[]>([]);
  const [documentosAdmissao, setDocumentosAdmissao] = useState<DocumentoAdmissao[]>([]);
  const [loadingAdmissoes, setLoadingAdmissoes] = useState(true);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [admissionReadiness, setAdmissionReadiness] = useState<AdmissionReadiness | null>(null);
  const [formalAdmissionsYear, setFormalAdmissionsYear] = useState<number | null>(null);
  const [readinessError, setReadinessError] = useState("");
  const [readinessLoading, setReadinessLoading] = useState(false);
  const [reloadConfig, setReloadConfig] = useState(0);
  const [configError, setConfigError] = useState("");
  const [intakeStart, setIntakeStart] = useState("");
  const [intakeEnd, setIntakeEnd] = useState("");
  const selectedYear = anoLetivoAdmissoes ?? anosLetivos.find(ano=>ano.ativo)?.ano ?? null;
  const [nextIntake, setNextIntake] = useState<{year:number; status:string; formal:boolean} | null>(null);
  const activeYear = anosLetivos.find(ano=>ano.ativo)?.ano ?? null;
  const futureIntake = activeYear !== null && selectedYear === activeYear + 1;
  const formalAdmissionsOpen = selectedYear !== null && (futureIntake ? nextIntake?.year === selectedYear && nextIntake.formal && ["ABERTA","AGENDADA"].includes(nextIntake.status) : formalAdmissionsYear === selectedYear);
  
  // Estado inicial fiel à imagem do print
  const [steps, setSteps] = useState<WorkflowStep[]>([
    {
      id: "step_1",
      title: "Lançamento de Notas",
      description: "O professor insere as notas e fecha o diário.",
      role: "PROFESSOR",
      icon: User,
      mandatory: true,
      active: true,
      sla_hours: 48
    },
    {
      id: "step_2",
      title: "Validação Pedagógica",
      description: "Coordenação verifica conformidade e médias.",
      role: "COORDENADOR",
      icon: FileText,
      mandatory: false,
      active: true,
      sla_hours: 24
    },
    {
      id: "step_3",
      title: "Conselho de Classe",
      description: "Deliberação sobre casos especiais e aprovação final.",
      role: "SECRETARIA (ATA)",
      icon: Users,
      mandatory: false,
      active: false, // Desativado na imagem (Cinza)
      sla_hours: 0
    },
    {
      id: "step_4",
      title: "Publicação Oficial",
      description: "Boletins são liberados no portal e app dos pais.",
      role: "SISTEMA (AUTO)",
      icon: ShieldCheck,
      mandatory: true,
      active: true, // Ativo na imagem (Escudo verde)
      sla_hours: 0
    }
  ]);


  useEffect(() => {
    if (!escolaId) return;
    let cancelled = false;

    async function loadAdmissoesConfig() {
      setLoadingAdmissoes(true);
      setConfigLoaded(false);
      setConfigError("");
      try {
        const [res, workflowRes] = await Promise.all([
          fetch(`/api/secretaria/admissoes/config?escolaId=${encodeURIComponent(escolaId as string)}`, { cache: "no-store" }),
          fetch(`/api/escola/${encodeURIComponent(escolaId as string)}/admin/configuracoes/fluxos`, { cache: "no-store" }),
        ]);
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error || "Falha ao carregar configuração de admissões");
        const workflowJson = await workflowRes.json();
        if (!workflowRes.ok) throw new Error(workflowJson?.error || "Falha ao carregar pipeline de notas");
        if (!cancelled) {
          setReservaExpiracaoHoras(Number(json?.admissoes?.reserva_expiracao_horas) || 48);
          setPendenciaSlaHoras(Number(json?.admissoes?.pendencia_sla_horas) || 72);
          setAnoLetivoAdmissoes(parseOptionalAcademicYear(json?.admissoes?.ano_letivo_admissoes));
          setAnoLetivoAdmissoesEfetivoLabel(typeof json?.admissoes?.ano_letivo_admissoes_efetivo_label === "string" ? json.admissoes.ano_letivo_admissoes_efetivo_label : null);
          setModoPortalAdmissoes(json?.admissoes?.modo_portal_admissoes === "pre_candidatura_proximo_ano" ? "pre_candidatura_proximo_ano" : "ingresso_imediato");
          setAnosLetivos(Array.isArray(json?.anos_letivos) ? json.anos_letivos : []);
          setDocumentosAdmissao(Array.isArray(json?.admissoes?.documentos_admissao_catalogo) ? json.admissoes.documentos_admissao_catalogo : []);
          setFormalAdmissionsYear(parseOptionalAcademicYear(json?.admissoes?.ano_letivo_formais_aberto));
          setConfigLoaded(true);
          if (Array.isArray(workflowJson?.config?.grade_workflow)) {
            setSteps((current) => current.map((step) => {
              const saved = workflowJson.config.grade_workflow.find((item: { id?: string }) => item?.id === step.id);
              return saved ? { ...step, ...saved, icon: step.icon } : step;
            }));
          }
        }
      } catch (err) {
        if (!cancelled) {
          setConfigError(err instanceof Error ? err.message : "Não foi possível carregar a configuração.");
        }
      } finally {
        if (!cancelled) setLoadingAdmissoes(false);
      }
    }

    loadAdmissoesConfig();
    return () => {
      cancelled = true;
    };
  }, [escolaId, reloadConfig]);

  useEffect(() => {
    setAdmissionReadiness(null);
    setNextIntake(null);
    setReadinessError("");
    setReadinessLoading(false);
    if (!escolaId || !selectedYear || !configLoaded) return;
    const controller = new AbortController();
    setReadinessLoading(true);
    const read = async (url: string) => { const response = await fetch(url,{cache:"no-store",signal:controller.signal}); const result = await response.json(); if (!response.ok || !result?.ok) throw new Error(result?.error || "Não foi possível verificar o estado do ano seleccionado."); return result; };
    Promise.all([read(`/api/escola/${encodeURIComponent(escolaId)}/admin/setup/status?ano=${selectedYear}`), futureIntake ? read(`/api/secretaria/operacoes-academicas/proximo-ano?escolaId=${encodeURIComponent(escolaId)}`) : Promise.resolve(null)])
      .then(([readiness,intake]) => {if (!controller.signal.aborted) {setAdmissionReadiness(readiness.data); if (intake && intake.next_year === selectedYear) setNextIntake({year:selectedYear,status:intake.window_status,formal:Boolean(intake.steps?.formal_admissions_open)});}})
      .catch(err => {if (!controller.signal.aborted) setReadinessError(err instanceof Error ? err.message : "Falha na consulta.");})
      .finally(() => {if (!controller.signal.aborted) setReadinessLoading(false);});
    return () => controller.abort();
  }, [escolaId, selectedYear, configLoaded, reloadConfig, futureIntake]);


  const handleSave = async () => {
    if (!configLoaded || loadingAdmissoes || !escolaId) return;
    setSaving(true);
    try {
      if (escolaId) {
        const normalizedReservaExpiracaoHoras = Math.min(168, Math.max(1, Math.trunc(reservaExpiracaoHoras || 48)));
        const normalizedPendenciaSlaHoras = Math.min(720, Math.max(1, Math.trunc(pendenciaSlaHoras || 72)));
        const normalizedDocumentos = documentosAdmissao
          .map((doc) => ({
            id: normalizeDocumentoId(doc.id || doc.label),
            label: doc.label.trim(),
          }))
          .filter((doc) => doc.id && doc.label.length >= 2);
        const res = await fetch("/api/secretaria/admissoes/config", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            escolaId,
            reserva_expiracao_horas: normalizedReservaExpiracaoHoras,
            pendencia_sla_horas: normalizedPendenciaSlaHoras,
            ano_letivo_admissoes: anoLetivoAdmissoes,
            modo_portal_admissoes: modoPortalAdmissoes,
            documentos_admissao_catalogo: normalizedDocumentos,
          }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(formatApiError(json?.error, "Falha ao guardar configuração"));
        setReservaExpiracaoHoras(Number(json?.admissoes?.reserva_expiracao_horas) || normalizedReservaExpiracaoHoras);
        setPendenciaSlaHoras(Number(json?.admissoes?.pendencia_sla_horas) || normalizedPendenciaSlaHoras);
        setAnoLetivoAdmissoes(parseOptionalAcademicYear(json?.admissoes?.ano_letivo_admissoes));
        setAnoLetivoAdmissoesEfetivoLabel(typeof json?.admissoes?.ano_letivo_admissoes_efetivo_label === "string" ? json.admissoes.ano_letivo_admissoes_efetivo_label : anoLetivoAdmissoesEfetivoLabel);
        setModoPortalAdmissoes(json?.admissoes?.modo_portal_admissoes === "pre_candidatura_proximo_ano" ? "pre_candidatura_proximo_ano" : modoPortalAdmissoes);
        setDocumentosAdmissao(Array.isArray(json?.admissoes?.documentos_admissao_catalogo) ? json.admissoes.documentos_admissao_catalogo : normalizedDocumentos);
      }
      setReloadConfig(value=>value+1);
      success("Configuração de candidaturas guardada.");
    } catch (err) {
      toastError("Não foi possível guardar", err instanceof Error ? formatApiError(err.message, "Erro desconhecido") : formatApiError(err, "Erro desconhecido"));
    } finally {
      setSaving(false);
    }
  };

  const handleOpenFormalAdmissions = async () => {
    const targetYear = admissionReadiness?.ano_letivo ?? anoLetivoAdmissoes;
    if (!escolaId || !configLoaded || loadingAdmissoes || !formalAdmissionsReady || !targetYear) return;
    setSaving(true);
    try {
      const currentYear = anosLetivos.find((ano) => ano.ativo)?.ano ?? null;
      const isCurrentYear = currentYear !== null && targetYear === currentYear;
      const start = new Date(`${intakeStart}T00:00:00+01:00`);
      const end = new Date(`${intakeEnd}T23:59:59+01:00`);
      if (!isCurrentYear && (!intakeStart || !intakeEnd || !Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start || end.getTime() <= Date.now())) {
        toastError("Datas da janela", "Escolha as datas de início e fim da janela, com término futuro.");
        return;
      }
      const res = isCurrentYear
        ? await fetch("/api/secretaria/admissoes/config", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              escolaId,
              ano_letivo_admissoes: targetYear,
              modo_portal_admissoes: "ingresso_imediato",
              abrir_admissoes_formais: true,
            }),
          })
        : await fetch(`/api/secretaria/operacoes-academicas/proximo-ano?escolaId=${encodeURIComponent(escolaId)}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              ano_letivo: targetYear,
              data_inicio: start.toISOString(),
              data_fim: end.toISOString(),
            }),
          });
      const json = await res.json();
      if (!res.ok) throw new Error(formatApiError(json?.error, "Não foi possível abrir inscrições e rematrículas"));
      if (isCurrentYear) setModoPortalAdmissoes("ingresso_imediato");
      setFormalAdmissionsYear(targetYear);
      setReloadConfig(value=>value+1);
      success(isCurrentYear ? "Candidaturas formais abertas para o ano activo." : json.janela_agendada ? "Candidaturas configuradas; janela de rematrículas agendada." : "Candidaturas e rematrículas abertas para o próximo ano.");
    } catch (err) {
      setReloadConfig(value=>value+1);
      toastError("Não foi possível abrir inscrições", err instanceof Error ? err.message : "Resolva os requisitos pendentes e tente novamente.");
    } finally {
      setSaving(false);
    }
  };

  const anoLetivoAdmissoesLabel = useMemo(() => {
    if (modoPortalAdmissoes === "pre_candidatura_proximo_ano") return "pré-candidatura sem ano letivo operacional definido";

    if (anoLetivoAdmissoes) {
      const selected = anosLetivos.find((ano) => ano.ano === anoLetivoAdmissoes);
      return selected?.label ?? `${anoLetivoAdmissoes}/${anoLetivoAdmissoes + 1}`;
    }

    return anoLetivoAdmissoesEfetivoLabel ?? "ano operacional ativo";
  }, [anoLetivoAdmissoes, anoLetivoAdmissoesEfetivoLabel, anosLetivos, modoPortalAdmissoes]);

  const anoLetivoOperacional = anosLetivos.find((ano) => ano.ativo)?.ano ?? null;
  const admissionChecks = useMemo(() => {
    const badges = admissionReadiness?.operational_readiness?.badges ?? {};
    return [
      { label: "Ano letivo criado", ok: Boolean(admissionReadiness?.ano_letivo) },
      { label: "Currículo publicado", ok: Boolean(badges.curriculo_published_ok) },
      { label: "Turmas com disciplinas", ok: Boolean(badges.turmas_ok) },
      { label: "Preços configurados", ok: Boolean(badges.precos_ok) },
    ];
  }, [admissionReadiness]);
  const formalAdmissionsReady = configLoaded && !loadingAdmissoes && !readinessLoading && (selectedYear === activeYear || (futureIntake && nextIntake?.year === selectedYear)) && admissionReadiness?.ano_letivo === (anoLetivoAdmissoes ?? anoLetivoOperacional) && admissionChecks.every((check) => check.ok);
  const targetYear = admissionReadiness?.ano_letivo ?? anoLetivoAdmissoes;
  const targetYearIsCurrent = targetYear !== null && targetYear === anoLetivoOperacional;

  return (
    <>
      <ConfigSystemShell
        escolaId={escolaParam ?? ""}
        title="Fluxos"
        subtitle=""
        menuItems={menuItems}
        showInternalMenu={false} compact
        embedded
        backHref={base}
        prevHref={`${base}/financeiro`}
        nextHref={`${base}/avancado`}

        onSave={handleSave}
        saveDisabled={saving || loadingAdmissoes || !configLoaded}
      >
        {configError && <div role="alert" className="mb-4 rounded-xl border border-destructive/30 p-4 text-sm"><p>{configError}</p><button type="button" onClick={()=>setReloadConfig(value=>value+1)} className="mt-2 font-semibold underline">Tentar novamente</button></div>}
        <div className="mb-3 border-b border-border pb-3">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-foreground">Ano lectivo dos fluxos: {anoLetivoAdmissoesLabel}</p>
            </div>
            <Link
              href={buildPortalHref(escolaParam, "/admin/operacoes-academicas/wizard")}
              className="inline-flex shrink-0 items-center justify-center rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium text-foreground hover:bg-muted"
            >
              Ver virada e calendário
            </Link>
          </div>
          {modoPortalAdmissoes === "ingresso_imediato" && anoLetivoAdmissoes !== null && (
            <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
              Atenção: as admissões estão fixadas manualmente em {anoLetivoAdmissoesLabel}. Altere para “Automático” para acompanhar a virada do ano.
            </p>
          )}
        </div>
        <div className="mb-6 rounded-xl border border-border bg-card p-5 shadow-sm">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Prontidão de candidaturas</p>
              <h3 className="mt-1 text-sm font-bold text-foreground">
                {loadingAdmissoes || readinessLoading ? "A consultar requisitos…" : readinessError || configError ? "Estado indisponível" : formalAdmissionsReady ? "Pronta para candidaturas formais" : "Ainda existem requisitos para candidaturas formais"}
              </h3>
              <p className="mt-1 text-xs text-muted-foreground">
                Ano consultado: {admissionReadiness?.ano_letivo ?? anoLetivoAdmissoesLabel}.
              </p>
            </div>
            <span className={`rounded-full px-3 py-1 text-[10px] font-bold uppercase tracking-wide ${formalAdmissionsReady ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
              {formalAdmissionsReady ? "Pronta" : "Pendente"}
            </span>
          </div>
          <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {admissionChecks.map((check) => (
              <div key={check.label} className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold ${check.ok ? "border-emerald-100 bg-emerald-50 text-emerald-800" : "border-amber-100 bg-amber-50 text-amber-800"}`}>
                <CheckCircle2 className={`h-4 w-4 shrink-0 ${check.ok ? "text-emerald-600" : "text-amber-500"}`} />
                <span>{check.label}</span>
              </div>
            ))}
          </div>
          {!formalAdmissionsReady && (
            <div className="mt-4 flex flex-col gap-3 rounded-lg border border-blue-100 bg-blue-50/70 px-3 py-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs leading-relaxed text-blue-900">
                Resolva os requisitos no wizard. Ao criar o ano, o KLASSE aplica os calendários oficiais compatíveis com cada oferta educativa.
              </p>
              <Link
                href={buildPortalHref(escolaParam, "/admin/operacoes-academicas/wizard")}
                className="inline-flex shrink-0 items-center justify-center rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white hover:bg-blue-700"
              >
                Criar ano com calendário oficial
              </Link>
            </div>
          )}
          {readinessError && <div role="alert" className="mt-3 text-sm text-destructive">{readinessError} <button type="button" className="underline" onClick={()=>setReloadConfig(value=>value+1)}>Tentar novamente</button></div>}
          {futureIntake && nextIntake && <p className="mt-3 rounded-xl border border-border p-3 text-sm">Candidaturas: {nextIntake.formal ? "Abertas" : "Fechadas"} · Rematrículas: {nextIntake.status === "ABERTA" ? "Abertas" : nextIntake.status === "AGENDADA" ? "Agendadas" : nextIntake.status === "ENCERRADA" ? "Encerradas" : "Sem janela"}. {nextIntake.formal && !["ABERTA","AGENDADA"].includes(nextIntake.status) ? "Configure a janela para concluir a abertura." : ""}</p>}
          {formalAdmissionsReady && !formalAdmissionsOpen && !targetYearIsCurrent && <div className="mt-4 grid gap-3 sm:grid-cols-2"><label className="text-sm">Início da janela (Luanda)<input type="date" value={intakeStart} onChange={e=>setIntakeStart(e.target.value)} className="mt-1 block w-full rounded-xl border-border text-sm" /></label><label className="text-sm">Fim da janela (Luanda)<input type="date" value={intakeEnd} onChange={e=>setIntakeEnd(e.target.value)} className="mt-1 block w-full rounded-xl border-border text-sm" /></label></div>}
          {formalAdmissionsReady && !formalAdmissionsOpen && (
            <div className="mt-4 flex flex-col gap-3 rounded-lg border border-emerald-100 bg-emerald-50/70 px-3 py-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs leading-relaxed text-emerald-900">
                {targetYearIsCurrent
                  ? "O ano está pronto. Abra as candidaturas formais para novas entradas neste ano letivo."
                  : "O ano está pronto. Abra uma única janela para publicar candidaturas e permitir rematrículas pelo portal do aluno."}
              </p>
              <button
                type="button"
                onClick={() => void handleOpenFormalAdmissions()}
                disabled={saving || (!targetYearIsCurrent && (!intakeStart || !intakeEnd))}
                className="inline-flex shrink-0 items-center justify-center rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                {saving ? "A abrir..." : targetYearIsCurrent ? "Abrir candidaturas formais" : "Abrir inscrições e rematrículas"}
              </button>
            </div>
          )}
          {formalAdmissionsReady && formalAdmissionsOpen && modoPortalAdmissoes === "ingresso_imediato" && (
            <p className="mt-4 rounded-lg border border-emerald-100 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
              {targetYearIsCurrent
                ? `Candidaturas formais abertas para ${admissionReadiness?.ano_letivo ?? anoLetivoAdmissoesLabel}.`
                : nextIntake?.status === "AGENDADA" ? `Candidaturas abertas; rematrículas agendadas para ${selectedYear}.` : `Inscrições e rematrículas abertas para ${selectedYear}.`}
            </p>
          )}
          {modoPortalAdmissoes === "pre_candidatura_proximo_ano" && (
            <p className="mt-3 text-xs font-medium text-blue-700">
              O modo actual permite recolher pré-candidaturas mesmo antes de concluir todos os requisitos operacionais.
            </p>
          )}
        </div>
        <div className="mb-6 flex flex-col gap-4 rounded-xl border border-amber-200 bg-amber-50/50 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <CalendarClock className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-amber-700">Rematrículas pelo portal</p>
              <h3 className="mt-1 text-sm font-bold text-foreground">Gerir ou reabrir janela de rematrícula</h3>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Defina o período em que os alunos podem confirmar a rematrícula. Uma janela desativada pode ser reaberta nessa área.</p>
            </div>
          </div>
          <Link
            href={buildPortalHref(escolaParam, "/secretaria/rematricula/janelas")}
            className="inline-flex shrink-0 items-center justify-center rounded-lg bg-amber-600 px-3 py-2 text-xs font-bold text-white hover:bg-amber-700"
          >
            Gerir janelas
          </Link>
        </div>
        <div className="flex items-center justify-between mb-6">
            <h3 className="text-sm font-bold text-foreground">Configuração do fluxo de notas</h3>
            
        </div>
        <div className="grid grid-cols-1 gap-6">
          
          {/* COLUNA DA ESQUERDA: PIPELINE */}
          <div className="space-y-6">
            <div className="rounded-xl border border-border bg-card p-6 shadow-sm">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <h3 className="text-sm font-bold text-foreground">Administração de Candidaturas</h3>
                  <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted-foreground">
                    Defina o prazo padrão de reserva mostrado no Cofre e usado quando a secretaria aprova uma candidatura para pagamento.
                  </p>
                </div>
                <div className="rounded-full border border-amber-100 bg-amber-50 px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-amber-700">
                  Prazo de reserva: {reservaExpiracaoHoras}h
                </div>
              </div>

              <div className="mt-5 grid gap-4 sm:grid-cols-3">
                <label className="block sm:col-span-3">
                  <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                    Modo do portal público
                  </span>
                  <select
                    disabled={loadingAdmissoes}
                    value={modoPortalAdmissoes}
                    onChange={(event) => setModoPortalAdmissoes(event.target.value === "pre_candidatura_proximo_ano" ? "pre_candidatura_proximo_ano" : "ingresso_imediato")}
                    className="mt-2 h-10 w-full rounded-lg border border-border px-3 text-sm font-bold text-foreground outline-none focus:border-klasse-green focus:ring-2 focus:ring-klasse-green/10"
                  >
                    <option value="ingresso_imediato">Ingresso imediato no ano letivo ativo</option>
                    <option value="pre_candidatura_proximo_ano">Pré-candidaturas para o próximo ano</option>
                  </select>
                  <p className="mt-2 text-xs font-medium leading-relaxed text-muted-foreground">
                    {modoPortalAdmissoes === "pre_candidatura_proximo_ano"
                      ? "O candidato demonstra interesse. O sistema não cria reserva, cobrança ou matrícula até a escola preparar o próximo ano."
                      : "O candidato entra no fluxo formal de candidatura, reserva, pagamento e matrícula."}
                  </p>
                </label>
                <label className="block">
                  <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                    Ano de admissões
                  </span>
                  <select
                    disabled={loadingAdmissoes}
                    value={anoLetivoAdmissoes ?? ""}
                    onChange={(event) => {
                      setAnoLetivoAdmissoes(parseOptionalAcademicYear(event.target.value));
                    }}
                    className="mt-2 h-10 w-full rounded-lg border border-border px-3 text-sm font-bold text-foreground outline-none focus:border-klasse-green focus:ring-2 focus:ring-klasse-green/10"
                  >
                    <option value="">Automático: ano operacional ativo</option>
                    {anosLetivos.map((ano) => (
                      <option key={ano.id} value={ano.ano}>
                        {ano.label ?? `${ano.ano}/${ano.ano + 1}`}
                        {ano.ativo ? " · operacional ativo" : anoLetivoOperacional !== null && ano.ano > anoLetivoOperacional ? " · próximo ano disponível" : ""}
                      </option>
                    ))}
                  </select>
                  <p className="mt-2 text-xs font-medium leading-relaxed text-muted-foreground">
                    As novas candidaturas públicas entram em {anoLetivoAdmissoesLabel}.
                  </p>
                </label>
                <label className="block">
                  <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                    Expiração da reserva
                  </span>
                  <div className="mt-2 flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={168}
                      disabled={loadingAdmissoes}
                      value={reservaExpiracaoHoras}
                      onChange={(event) => {
                        const nextValue = Number(event.target.value);
                        setReservaExpiracaoHoras(Number.isFinite(nextValue) ? nextValue : 48);
                      }}
                      className="h-10 w-24 rounded-lg border border-border px-3 text-sm font-bold text-foreground outline-none focus:border-klasse-green focus:ring-2 focus:ring-klasse-green/10"
                    />
                    <span className="text-sm font-semibold text-muted-foreground">horas</span>
                  </div>
                </label>
                <label className="block">
                  <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                    Prazo para corrigir pendência
                  </span>
                  <div className="mt-2 flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={720}
                      disabled={loadingAdmissoes}
                      value={pendenciaSlaHoras}
                      onChange={(event) => {
                        const nextValue = Number(event.target.value);
                        setPendenciaSlaHoras(Number.isFinite(nextValue) ? nextValue : 72);
                      }}
                      className="h-10 w-24 rounded-lg border border-border px-3 text-sm font-bold text-foreground outline-none focus:border-klasse-green focus:ring-2 focus:ring-klasse-green/10"
                    />
                    <span className="text-sm font-semibold text-muted-foreground">horas</span>
                  </div>
                </label>
              </div>

              <div className="mt-6 border-t border-border pt-5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h4 className="text-xs font-black uppercase tracking-widest text-muted-foreground">Documentos do catálogo</h4>
                    <p className="mt-1 text-xs text-muted-foreground">A secretaria deve usar estes nomes ao solicitar correções.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDocumentosAdmissao((prev) => [...prev, { id: `documento_${prev.length + 1}`, label: "Novo documento" }])}
                    className="rounded-lg border border-border px-3 py-2 text-xs font-bold text-muted-foreground hover:bg-muted"
                  >
                    Adicionar
                  </button>
                </div>
                <div className="mt-4 grid gap-3">
                  {documentosAdmissao.map((doc, index) => (
                    <div key={`${doc.id}-${index}`} className="grid gap-2 sm:grid-cols-[180px_1fr_auto]">
                      <input
                        value={doc.id}
                        onChange={(event) => {
                          const id = normalizeDocumentoId(event.target.value);
                          setDocumentosAdmissao((prev) => prev.map((item, itemIndex) => itemIndex === index ? { ...item, id } : item));
                        }}
                        className="h-10 rounded-lg border border-border px-3 text-xs font-mono text-foreground outline-none focus:border-klasse-green"
                      />
                      <input
                        value={doc.label}
                        onChange={(event) => {
                          const label = event.target.value;
                          setDocumentosAdmissao((prev) => prev.map((item, itemIndex) => itemIndex === index ? { ...item, label, id: item.id || normalizeDocumentoId(label) } : item));
                        }}
                        className="h-10 rounded-lg border border-border px-3 text-sm font-semibold text-foreground outline-none focus:border-klasse-green"
                      />
                      <button
                        type="button"
                        onClick={() => setDocumentosAdmissao((prev) => prev.filter((_, itemIndex) => itemIndex !== index))}
                        className="h-10 rounded-lg border border-rose-100 px-3 text-xs font-bold text-rose-600 hover:bg-rose-50"
                      >
                        Remover
                      </button>
                    </div>
                  ))}
                </div>
              </div>
              <div className="mt-4">
                <p className="text-xs leading-relaxed text-muted-foreground">
                  O padrão atual é aplicado em novas reservas e novas pendências. Registos já emitidos mantêm as datas gravadas.
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-card p-6 shadow-sm">
              
              <p className="mb-4 text-sm text-muted-foreground">Configuração guardada do fluxo. A execução das etapas deve ser validada nos módulos académicos antes de disponibilizar alterações operacionais.</p>
              <div className="relative space-y-0">
                {steps.map((step, index) => (
                  <div key={step.id} className="relative flex gap-4 pb-6 last:pb-0">
                    
                    {/* Linha Conectora */}
                    {index !== steps.length - 1 && (
                      <div className={`absolute left-[19px] top-10 h-full w-[2px] border-l-2 border-dashed z-0 ${step.active ? 'border-border' : 'border-border'}`} />
                    )}

                    {/* Ícone Redondo */}
                    <div className={`relative z-10 flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${
                      step.active 
                        ? 'border-klasse-green bg-card text-klasse-green dark:text-klasse-green-300'
                        : 'border-border bg-muted text-muted-foreground'
                    }`}>
                      <step.icon className="h-5 w-5" strokeWidth={1.5} />
                    </div>

                    {/* Card do Passo */}
                    <div className={`flex flex-1 flex-col justify-between gap-4 rounded-xl border p-4 sm:flex-row sm:items-center transition-all ${
                      step.active 
                        ? 'border-border bg-card'
                        : 'border-border bg-muted/50 opacity-70'
                    }`}>
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-1">
                          <span className="text-sm font-bold text-foreground">{step.title}</span>
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-bold text-muted-foreground uppercase tracking-wide">
                            {step.role}
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground leading-relaxed">{step.description}</p>
                      </div>

                      {/* Controles (Badge Horas + Toggle) */}
                      <div className="flex items-center gap-4">
                        {step.sla_hours && step.sla_hours > 0 && step.active && (
                          <div className="flex items-center gap-1 text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-100 px-2 py-1 rounded-full">
                            <Clock className="h-3 w-3" />
                            {step.sla_hours}h
                          </div>
                        )}
                        
                        <label className={`relative inline-flex cursor-pointer items-center ${step.mandatory ? 'opacity-50 cursor-not-allowed' : ''}`}>
                          <input 
                            type="checkbox" 
                            className="peer sr-only"
                            checked={step.active} readOnly
                            
                            disabled
                          />
                          <div className="peer h-6 w-11 rounded-full bg-muted-foreground/15
                            peer-focus:outline-none 
                            peer-checked:bg-klasse-green
                            after:content-[''] 
                            after:absolute after:top-[2px] after:left-[2px] 
                            after:bg-card after:border-border after:border
                            after:rounded-full after:h-5 after:w-5 
                            after:transition-all 
                            peer-checked:after:translate-x-full peer-checked:after:border-border">
                          </div>
                        </label>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          

        </div>
      </ConfigSystemShell>

    </>
  );
}
