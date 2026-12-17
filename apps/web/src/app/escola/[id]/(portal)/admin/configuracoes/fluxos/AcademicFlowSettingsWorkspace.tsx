"use client";

import { useEffect, useRef, useState } from "react";
import { useParams, usePathname } from "next/navigation";
import Link from "next/link";
import { ArrowRight, BookOpen, CalendarClock, ClipboardList } from "lucide-react";
import ConfigSystemShell from "@/components/escola/settings/ConfigSystemShell";
import { buildConfigMenuItems } from "../_shared/menuItems";
import { useConfirm, useToast } from "@/components/feedback/FeedbackSystem";
import { ACADEMIC_WORKSPACE_ROUTES as academicRoutes } from "@/lib/academico/academic-workspace-routes";
import { buildContextualPortalHref, buildPortalHref } from "@/lib/navigation";
import { admissionLocalDay, type PublicAdmissionCutover, type ModoPortalAdmissoes } from "@/lib/admissoes/reserva";

type Rules = {
  ano_letivo_admissoes_efetivo: number | null;
  ano_letivo_admissoes_efetivo_label: string | null;
  ano_letivo_formais_aberto: number | null;
  public_admission_cutover: PublicAdmissionCutover | null;
  public_admissions_open: boolean;
  modo_portal_admissoes: ModoPortalAdmissoes;
  reserva_expiracao_horas: number;
  pendencia_sla_horas: number;
  documentos_admissao_catalogo: Array<{ id: string; label: string }>;
};
type Action = "save" | "open" | "schedule" | "cancel";

type PortalConfig = {
  escola_id: string;
  portal_publico_ativo: boolean;
  anos_letivos: Array<{ ano: number; ativo?: boolean }>;
  admissoes: Rules;
};

const inputClass = "mt-2 min-h-11 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring";
const linkClass = "inline-flex min-h-11 items-center gap-2 font-semibold text-foreground hover:underline underline-offset-4";

const MISSING_LABELS: Record<string, string> = {
  curriculo: "currículo publicado",
  curriculo_publicado: "currículo publicado",
  curriculo_published_ok: "currículo publicado",
  turmas: "turmas com disciplinas",
  turmas_com_disciplinas: "turmas com disciplinas",
  turmas_ok: "turmas com disciplinas",
  precos: "tabela de preços",
  tabela_de_precos: "tabela de preços",
  precos_ok: "tabela de preços",
  classes: "classes",
  cursos: "cursos",
  ano_letivo: "ano lectivo criado",
  ano_lectivo: "ano lectivo criado",
  proximo_ano_letivo: "próximo ano lectivo criado",
  proximo_ano_lectivo: "próximo ano lectivo criado",
  calendario: "calendário escolar",
  documentos: "documentos de matrícula",
  portal: "portal público activo",
  portal_publico: "portal público activo",
};

function joinList(items: string[]) {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} e ${items[items.length - 1]}`;
}

function describeMissing(missing: unknown): string | null {
  if (!Array.isArray(missing) || missing.length === 0) return null;
  const known: string[] = [];
  let hasUnknown = false;
  for (const item of missing) {
    const key = typeof item === "string"
      ? item.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "")
      : "";
    const label = MISSING_LABELS[key];
    if (label) { if (!known.includes(label)) known.push(label); }
    else hasUnknown = true;
  }
  if (known.length === 0) return "Ainda há preparações da escola por concluir antes de continuar.";
  return `Ainda falta preparar: ${joinList(known)}.${hasUnknown ? " Há também outra preparação por concluir na escola." : ""}`;
}

type MappedError = { message: string; retry: boolean };

function mapServerError(status: number, data: unknown, context: "load" | "action"): MappedError {
  const missing = describeMissing(
    data && typeof data === "object" ? (data as { missing?: unknown }).missing : undefined,
  );
  if (status === 401) return { message: "A sessão expirou. Inicie sessão novamente e volte a esta página.", retry: false };
  if (status === 403) return {
    message: context === "load"
      ? "Não tem permissão para ver as regras de matrícula nesta escola. Isto não é uma pendência da escola; peça acesso a quem gere os utilizadores."
      : "Não tem permissão para alterar as regras de matrícula nesta escola. Isto não é uma pendência da escola; peça acesso a quem gere os utilizadores.",
    retry: false,
  };
  if (missing) return { message: `${missing} Prepare o que falta e tente novamente.`, retry: false };
  if (status === 404 || status === 503) return {
    message: "As regras de matrícula estão indisponíveis de momento. Tente novamente dentro de instantes.",
    retry: status === 503,
  };
  if (status === 409) return {
    message: "As regras mudaram entretanto. Recarregue a página para ver o estado actual antes de tentar novamente.",
    retry: true,
  };
  if (status === 400) return { message: "Confirme as regras e as datas indicadas e tente novamente.", retry: false };
  return context === "load"
    ? { message: "Não foi possível carregar as regras de matrícula. Tente novamente.", retry: true }
    : { message: "Não foi possível guardar as alterações. Tente novamente; se continuar a falhar, recarregue a página para confirmar o estado actual.", retry: true };
}

function formatDay(iso: string) {
  const months = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return iso;
  const month = months[Number(match[2]) - 1];
  return month ? `${Number(match[3])} de ${month} de ${match[1]}` : iso;
}

function hoursLabel(hours: number) {
  return hours === 1 ? "1 hora" : `${hours} horas`;
}

function modeLabel(mode: ModoPortalAdmissoes) {
  return mode === "pre_candidatura_proximo_ano" ? "Pré-inscrições" : "Matrículas";
}

type AcademicFlowLinks = Partial<Record<"notas"|"fechos"|"calendario"|"avaliacao"|"reaberturas"|"virada",string>>;
export default function AcademicFlowSettingsWorkspace({ schoolId, academicLinks }: {schoolId?:string; academicLinks?:AcademicFlowLinks} = {}) {
  const params = useParams<{ id: string }>();
  const escolaParam = schoolId ?? params?.id ?? "";
  const academicOnly = academicLinks !== undefined;
  const pathname = usePathname();
  const href = (path: string) => buildContextualPortalHref(escolaParam, path, pathname);
  const base = academicOnly ? buildPortalHref(escolaParam, "/operacoes/configuracoes") : href("/admin/configuracoes");
  const { success } = useToast();
  const confirm = useConfirm();
  const confirmingRef = useRef(false);
  const [loaded, setLoaded] = useState<{ param: string; config: PortalConfig } | null>(null);
  const [draft, setDraft] = useState<Rules | null>(null);
  const [failed, setFailed] = useState<MappedError | null>(null);
  const [actionError, setActionError] = useState<{ action: Action; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [startDate, setStartDate] = useState("");
  const [busy, setBusy] = useState<Action | null>(null);
  const config = loaded && loaded.param === escolaParam ? loaded.config : null;
  const saved = config?.admissoes;
  const activeYear = config?.anos_letivos.find(year => year.ativo)?.ano ?? null;
  const year = saved?.ano_letivo_admissoes_efetivo ?? null;
  const pre = saved?.modo_portal_admissoes === "pre_candidatura_proximo_ano";
  const formalOpen = !!config?.portal_publico_ativo && saved?.public_admissions_open === true;
  const nextYear = activeYear === null ? null : activeYear + 1;
  const scheduled = saved?.public_admission_cutover?.year === nextYear ? saved?.public_admission_cutover ?? null : null;
  const receivingNext = formalOpen && nextYear !== null && year === nextYear;
  const preparingDate = !!config?.portal_publico_ativo && nextYear !== null && !receivingNext;
  const canOpenHere = !!config?.portal_publico_ativo && year !== null && year === activeYear && !formalOpen;
  const dirty = Boolean(config && draft && JSON.stringify(saved) !== JSON.stringify(draft));

  useEffect(() => {
    if (!escolaParam) return;
    const abort = new AbortController();
    setFailed(null);
    setActionError(null);
    async function load() {
      try {
        const res = await fetch(`/api/secretaria/admissoes/config?escolaId=${encodeURIComponent(escolaParam)}&contexto=regras`, {
          cache: "no-store", signal: abort.signal,
        });
        const data = await res.json().catch(() => null) as PortalConfig | null;
        if (abort.signal.aborted) return;
        if (!res.ok || !data?.admissoes) {
          setFailed(mapServerError(res.status, data, "load"));
          return;
        }
        setLoaded({ param: escolaParam, config: data });
        setDraft(data.admissoes);
        setStartDate(data.admissoes.public_admission_cutover?.starts_on || "");
      } catch {
        if (!abort.signal.aborted) setFailed({
          message: "Sem ligação ou sem resposta da escola. Verifique a ligação e tente novamente.",
          retry: true,
        });
      }
    }
    void load();
    return () => abort.abort();
  }, [escolaParam, attempt]);

  const editDraft = (patch: Partial<Rules>) => setDraft(prev => prev ? { ...prev, ...patch } : prev);

  async function applyRules(action: Action) {
    if (!config || !draft || busy || confirmingRef.current) return;
    const current = config.admissoes;
    const yearLabel = current.ano_letivo_admissoes_efetivo_label || (year ? String(year) : "");
    const nextYearLabel = nextYear === null ? "" : `${nextYear}/${nextYear + 1}`;
    const currentState = !config.portal_publico_ativo
      ? "o portal público está indisponível"
      : pre ? "as pré-inscrições estão abertas"
      : formalOpen ? `as matrículas estão abertas para ${yearLabel}`
      : "as matrículas ainda não estão abertas";
    const unsavedNote = dirty
      ? "As alterações por guardar nesta página não entram nesta acção e continuam por guardar."
      : null;
    let payload: Record<string, unknown> = { escolaId: config.escola_id };
    let confirmation: { title: string; message: string; details: string; confirmLabel: string; cancelLabel: string } | null = null;
    if (action === "open") {
      if (!canOpenHere || !year) return;
      payload = { ...payload, modo_portal_admissoes: "ingresso_imediato", abrir_admissoes_formais: true, ano_confirmado_abertura: year };
      confirmation = {
        title: `Abrir matrículas ${yearLabel}?`,
        message: `A escola passa a receber pedidos de matrícula para ${yearLabel}, com as regras já guardadas.`,
        details: [
          `Pedidos online: passam a entrar como matrículas para ${yearLabel}.`,
          `Prazo de reserva guardado: ${hoursLabel(current.reserva_expiracao_horas)}. Prazo de correcção guardado: ${hoursLabel(current.pendencia_sla_horas)}.`,
          `Documentos pedidos: ${joinList(current.documentos_admissao_catalogo.map(doc => doc.label))}.`,
          unsavedNote,
          "Os pedidos recebidos depois da abertura ficam registados. Fechar novamente não é uma acção desta página.",
        ].filter(Boolean).join("\n"),
        confirmLabel: "Abrir matrículas",
        cancelLabel: "Voltar",
      };
    } else if (action === "schedule" || action === "cancel") {
      if (!preparingDate || (action === "schedule" && !startDate)) return;
      payload = { ...payload, agendar_proximo_ano: action === "schedule" ? startDate : null };
      confirmation = action === "schedule" ? {
        title: `Agendar pedidos para ${nextYearLabel}?`,
        message: `A partir de ${formatDay(startDate)}, os pedidos online passam a ser para ${nextYearLabel}.`,
        details: [
          scheduled && scheduled.starts_on !== startDate
            ? `Substitui o agendamento actual de ${formatDay(scheduled.starts_on)}.`
            : `Até ${formatDay(startDate)}, mantém-se o estado actual: ${currentState}.`,
          "Não altera o ano operacional nem abre as rematrículas.",
          unsavedNote,
          "Pode cancelar ou mudar este agendamento nesta página antes dessa data.",
        ].filter(Boolean).join("\n"),
        confirmLabel: "Agendar mudança",
        cancelLabel: "Voltar",
      } : {
        title: "Cancelar o agendamento?",
        message: scheduled
          ? `Os pedidos online deixam de passar para ${nextYearLabel} a ${formatDay(scheduled.starts_on)}.`
          : `Os pedidos online deixam de passar para ${nextYearLabel} na data agendada.`,
        details: [
          `Volta a valer o estado actual: ${currentState}.`,
          "Não altera o ano operacional nem as rematrículas.",
          unsavedNote,
          "Pode agendar uma nova data depois, nesta página.",
        ].filter(Boolean).join("\n"),
        confirmLabel: "Cancelar agendamento",
        cancelLabel: "Manter agendamento",
      };
    } else {
      if (!dirty) return;
      if (pre && draft.modo_portal_admissoes === "ingresso_imediato") return;
      const catalog = draft.documentos_admissao_catalogo.map(doc => ({ ...doc, label: doc.label.trim() }));
      if (catalog.length < 1 || catalog.length > 30 || catalog.some(doc => doc.label.length < 2 || doc.label.length > 120)) {
        setActionError({ action, message: "Indique entre 1 e 30 documentos, cada um com um nome válido." });
        return;
      }
      if (!Number.isInteger(draft.reserva_expiracao_horas) || draft.reserva_expiracao_horas < 1 || draft.reserva_expiracao_horas > 168 ||
          !Number.isInteger(draft.pendencia_sla_horas) || draft.pendencia_sla_horas < 1 || draft.pendencia_sla_horas > 720) {
        setActionError({ action, message: "Indique entre 1 e 168 horas para a reserva e entre 1 e 720 horas para a correcção." });
        return;
      }
      payload = {
        ...payload,
        ...(!scheduled && !receivingNext ? { modo_portal_admissoes: draft.modo_portal_admissoes } : {}),
        reserva_expiracao_horas: draft.reserva_expiracao_horas,
        pendencia_sla_horas: draft.pendencia_sla_horas,
        documentos_admissao_catalogo: catalog,
      };
      const changes: string[] = [];
      if (!scheduled && !receivingNext && draft.modo_portal_admissoes !== current.modo_portal_admissoes) {
        changes.push(`Pedidos online: de ${modeLabel(current.modo_portal_admissoes)} para ${modeLabel(draft.modo_portal_admissoes)}. Os novos pedidos passam a entrar como ${modeLabel(draft.modo_portal_admissoes).toLowerCase()}; os pedidos já recebidos não mudam de tipo.`);
      } else if (draft.modo_portal_admissoes !== current.modo_portal_admissoes) {
        changes.push(`Pedidos online: mantém-se ${modeLabel(current.modo_portal_admissoes)}; esta alteração do modo não é guardada agora.`);
      }
      if (draft.reserva_expiracao_horas !== current.reserva_expiracao_horas) {
        const shorter = draft.reserva_expiracao_horas < current.reserva_expiracao_horas;
        changes.push(`Prazo de reserva: de ${hoursLabel(current.reserva_expiracao_horas)} para ${hoursLabel(draft.reserva_expiracao_horas)}. Quem tem reserva em curso fica com ${shorter ? "menos" : "mais"} tempo; confirme esses pedidos ${shorter ? "antes de guardar" : "depois de guardar"}.`);
      }
      if (draft.pendencia_sla_horas !== current.pendencia_sla_horas) {
        const shorter = draft.pendencia_sla_horas < current.pendencia_sla_horas;
        changes.push(`Prazo de correcção: de ${hoursLabel(current.pendencia_sla_horas)} para ${hoursLabel(draft.pendencia_sla_horas)}. As pendências abertas ficam com ${shorter ? "menos" : "mais"} tempo para corrigir; confirme as pendências ${shorter ? "antes de guardar" : "depois de guardar"}.`);
      }
      const savedById = new Map(current.documentos_admissao_catalogo.map(doc => [doc.id, doc.label.trim()]));
      const draftIds = new Set(catalog.map(doc => doc.id));
      const added = catalog.filter(doc => !savedById.has(doc.id)).map(doc => doc.label);
      const removed = current.documentos_admissao_catalogo.filter(doc => !draftIds.has(doc.id)).map(doc => doc.label.trim());
      const renamed = catalog
        .filter(doc => savedById.has(doc.id) && savedById.get(doc.id) !== doc.label)
        .map(doc => `${savedById.get(doc.id)} → ${doc.label}`);
      if (added.length) changes.push(`Documentos adicionados: ${joinList(added)}. Passam a ser pedidos nos novos pedidos; confirme se os pedidos pendentes também terão de os apresentar.`);
      if (removed.length) changes.push(`Documentos removidos: ${joinList(removed)}. Deixam de ser pedidos; os pedidos pendentes que ainda não os entregaram deixam de ter essa exigência.`);
      if (renamed.length) changes.push(`Documentos com nome alterado: ${joinList(renamed)}. Os pedidos pendentes passam a ver o novo nome.`);
      if (!added.length && !removed.length && !renamed.length &&
          catalog.map(doc => doc.id).join("|") !== current.documentos_admissao_catalogo.map(doc => doc.id).join("|")) {
        changes.push(`Ordem dos documentos: passa a ser ${joinList(catalog.map(doc => doc.label))}.`);
      }
      confirmation = {
        title: "Guardar regras de matrícula?",
        message: "As regras guardadas passam a valer para os pedidos de matrícula desta escola.",
        details: [
          ...(changes.length ? changes : ["Não há diferenças nas regras que serão guardadas."]),
          "Pode voltar a alterar estas regras nesta página. Alterações seguintes não desfazem pedidos já recebidos nem prazos já vencidos.",
        ].join("\n"),
        confirmLabel: "Guardar regras",
        cancelLabel: "Voltar",
      };
    }
    if (!confirmation) return;
    setActionError(null);
    confirmingRef.current = true;
    let accepted = false;
    try {
      accepted = Boolean(await confirm(confirmation));
    } finally {
      confirmingRef.current = false;
    }
    if (!accepted) return;
    setBusy(action);
    try {
      const res = await fetch("/api/secretaria/admissoes/config", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.admissoes) {
        setActionError({ action, message: mapServerError(res.status, data, "action").message });
        return;
      }
      setLoaded(prev => prev && prev.param === escolaParam ? { ...prev, config: { ...prev.config, admissoes: data.admissoes } } : prev);
      setDraft(previous => {
        if (action === "save" || !previous || !dirty) return data.admissoes;
        return {
          ...data.admissoes,
          reserva_expiracao_horas: previous.reserva_expiracao_horas,
          pendencia_sla_horas: previous.pendencia_sla_horas,
          documentos_admissao_catalogo: previous.documentos_admissao_catalogo,
          modo_portal_admissoes: previous.modo_portal_admissoes === saved?.modo_portal_admissoes
            ? data.admissoes.modo_portal_admissoes : previous.modo_portal_admissoes,
        };
      });
      if (action === "schedule" || action === "cancel") setStartDate(data.admissoes.public_admission_cutover?.starts_on || "");
      success(action === "schedule" ? "Mudança de ano agendada"
        : action === "cancel" ? "Agendamento cancelado"
        : action === "open" ? "Matrículas abertas" : "Regras de matrícula guardadas");
    } catch {
      setActionError({
        action,
        message: "Sem ligação ou sem resposta da escola. Não foi possível confirmar se a alteração foi guardada; recarregue a página para ver o estado actual antes de repetir.",
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <ConfigSystemShell escolaId={escolaParam} title="Fluxos académicos"
      subtitle=""
      menuItems={buildConfigMenuItems(base)} showInternalMenu={false} compact embedded backHref={base}>
      <section aria-labelledby="fluxos-matriculas" className="mb-6 space-y-4 rounded-xl border border-border bg-card p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="fluxos-matriculas" className="text-lg font-bold text-foreground">Matrículas</h2>
            <p className="text-sm text-muted-foreground">Regras aplicadas a novos pedidos, reservas e correcções.</p>
          </div>
          {!academicOnly && <Link prefetch={false} href={href("/secretaria/admissoes")} className={linkClass}>
            <ClipboardList size={16} /> Abrir pedidos de matrícula <ArrowRight size={16} />
          </Link>}
        </div>
        {failed ? (
          <div role="alert" aria-live="assertive" className="text-sm text-foreground">
            <p>{failed.message}</p>
            {failed.retry && <button type="button" className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4" onClick={() => setAttempt(v => v + 1)}>Tentar novamente</button>}
          </div>
        ) : !config || !draft ? (
          <div role="status" aria-busy="true" aria-label="A carregar regras de matrícula" className="space-y-3">
            <span className="sr-only">A carregar regras de matrícula...</span>
            <div aria-hidden="true" className="h-20 animate-pulse rounded-xl bg-muted" />
            <div aria-hidden="true" className="h-11 w-2/3 animate-pulse rounded-lg bg-muted" />
            <div aria-hidden="true" className="h-11 w-1/2 animate-pulse rounded-lg bg-muted" />
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted p-4">
              <div aria-live="polite">
                <p className="font-semibold text-foreground">{!config.portal_publico_ativo ? "Portal público indisponível" : pre ? "Pré-inscrições abertas" : formalOpen ? "Matrículas abertas" : "Matrículas ainda não abertas"}</p>
                <p className="text-sm text-muted-foreground">
                  {saved?.ano_letivo_admissoes_efetivo_label ? `Ano dos pedidos formais: ${saved.ano_letivo_admissoes_efetivo_label}` : "Ainda não há ano definido para os pedidos formais."}
                </p>
              </div>
              {canOpenHere && <button type="button" onClick={() => void applyRules("open")} disabled={!!busy}
                className="min-h-11 rounded-lg border border-border bg-card px-3 py-2 text-sm font-semibold text-foreground disabled:opacity-50">
                {busy === "open" ? "A abrir..." : `Abrir matrículas ${saved?.ano_letivo_admissoes_efetivo_label || year}`}
              </button>}
            </div>
            {actionError && actionError.action !== "save" && <p role="alert" aria-live="assertive" className="text-sm text-foreground">{actionError.message}</p>}
            {canOpenHere && dirty && <p className="text-xs text-muted-foreground">A abertura usa as regras guardadas.</p>}
            {preparingDate && (
              <form className="flex flex-wrap items-end gap-3 rounded-xl border border-border p-4" onSubmit={e => { e.preventDefault(); void applyRules("schedule"); }}>
                <label className="text-sm font-semibold text-foreground">
                  Começar a receber pedidos para {nextYear}/{(nextYear ?? 0) + 1}
                  <input type="date" min={admissionLocalDay()} value={startDate} required onChange={e => setStartDate(e.target.value)} className={inputClass} />
                </label>
                <button type="submit" disabled={!!busy || !startDate || startDate === scheduled?.starts_on}
                  className="min-h-11 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
                  {busy === "schedule" ? "A agendar..." : "Agendar mudança"}
                </button>
                {scheduled && <button type="button" disabled={!!busy} onClick={() => void applyRules("cancel")}
                  className="min-h-11 px-2 text-sm font-semibold text-muted-foreground hover:underline">Cancelar agendamento</button>}
              </form>
            )}
            <p className="text-xs text-muted-foreground">A mudança do ano dos pedidos não altera o ano operacional nem abre as rematrículas. As pendências são resolvidas nas áreas próprias.</p>
            <div className="flex flex-wrap gap-x-5 gap-y-1">
              {(!academicOnly || academicLinks?.virada) && <Link prefetch={false} href={academicLinks?.virada ?? buildPortalHref(escolaParam, academicRoutes.anual)} className={linkClass}>
                Preparar próximo ano <ArrowRight size={16} />
              </Link>}
              {!academicOnly && <Link prefetch={false} href={href("/secretaria/rematricula/janelas")} className={linkClass}>
                <CalendarClock size={16} /> Gerir janelas de rematrícula <ArrowRight size={16} />
              </Link>}
            </div>
            <form className="space-y-4 border-t border-border pt-4" onSubmit={event => { event.preventDefault(); void applyRules("save"); }}>
              <fieldset disabled={!!busy} className="space-y-4">
                <legend className="mb-3 text-sm font-bold text-foreground">Regras de matrícula</legend>
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="text-sm text-foreground">Pedidos online
                    <select className={inputClass} disabled={!!scheduled || receivingNext} value={draft.modo_portal_admissoes} onChange={e => editDraft({ modo_portal_admissoes: e.target.value as ModoPortalAdmissoes })}>
                      <option value="ingresso_imediato" disabled={pre}>Matrículas</option>
                      <option value="pre_candidatura_proximo_ano">Pré-inscrições</option>
                    </select>
                    {pre && <span className="mt-1 block text-xs text-muted-foreground">Para passar a matrículas, use a abertura do ano.</span>}
                  </label>
                  <label className="text-sm text-foreground">Prazo de reserva (horas)
                    <input type="number" required min={1} max={168} className={inputClass} value={draft.reserva_expiracao_horas || ""} onChange={e => editDraft({ reserva_expiracao_horas: Number(e.target.value) })} />
                  </label>
                  <label className="text-sm text-foreground">Prazo de correcção (horas)
                    <input type="number" required min={1} max={720} className={inputClass} value={draft.pendencia_sla_horas || ""} onChange={e => editDraft({ pendencia_sla_horas: Number(e.target.value) })} />
                  </label>
                </div>
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-foreground">Catálogo de documentos</h3>
                    <button type="button" disabled={draft.documentos_admissao_catalogo.length >= 30} className="inline-flex min-h-11 items-center text-sm font-semibold text-foreground underline underline-offset-4 disabled:opacity-50" onClick={() => editDraft({
                      documentos_admissao_catalogo: [...draft.documentos_admissao_catalogo, { id: `doc_${crypto.randomUUID()}`, label: "" }],
                    })}>Adicionar documento</button>
                  </div>
                  {draft.documentos_admissao_catalogo.map((doc, index) => (
                    <div key={doc.id} className="flex items-center gap-3">
                      <input required minLength={2} maxLength={120} aria-label={`Nome do documento ${index + 1}`} className={inputClass} value={doc.label}
                        onChange={e => editDraft({ documentos_admissao_catalogo: draft.documentos_admissao_catalogo.map(item => item.id === doc.id ? { ...item, label: e.target.value } : item) })} />
                      <button type="button" aria-label={`Remover ${doc.label || `documento ${index + 1}`}`} disabled={draft.documentos_admissao_catalogo.length <= 1}
                        className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-muted-foreground hover:underline underline-offset-4 disabled:opacity-50"
                        onClick={() => editDraft({ documentos_admissao_catalogo: draft.documentos_admissao_catalogo.filter(item => item.id !== doc.id) })}>Remover</button>
                    </div>
                  ))}
                </div>
              </fieldset>
              {actionError?.action === "save" && <p role="alert" aria-live="assertive" className="text-sm text-foreground">{actionError.message}</p>}
              <button type="submit" disabled={!dirty || !!busy} className="min-h-11 rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground disabled:opacity-50">
                {busy === "save" ? "A guardar..." : "Guardar regras"}
              </button>
            </form>
          </>
        )}
      </section>
      <section aria-labelledby="fluxos-notas" className="space-y-3 rounded-xl border border-border bg-card p-4 sm:p-6">
        <h2 id="fluxos-notas" className="text-lg font-bold text-foreground">Notas e fecho académico</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {(!academicOnly || academicLinks?.notas) && <Link prefetch={false} href={academicLinks?.notas ?? href("/admin/notas")} className={linkClass}><BookOpen size={16} /> Consultar notas lançadas <ArrowRight size={16} /></Link>}
          {(!academicOnly || academicLinks?.fechos) && <Link prefetch={false} href={academicLinks?.fechos ?? href("/admin/operacoes-academicas/fechamento-academico")} className={linkClass}><CalendarClock size={16} /> {academicOnly ? "Fechar trimestre" : "Fechar trimestre ou ano"} <ArrowRight size={16} /></Link>}
          {(!academicOnly || academicLinks?.calendario) && <Link prefetch={false} href={academicLinks?.calendario ?? href("/admin/configuracoes/calendario")} className={linkClass}><CalendarClock size={16} /> Calendário e prazos de notas <ArrowRight size={16} /></Link>}
          {(!academicOnly || academicLinks?.avaliacao) && <Link prefetch={false} href={academicLinks?.avaliacao ?? href("/admin/configuracoes/avaliacao")} className={linkClass}><BookOpen size={16} /> Modelos de avaliação <ArrowRight size={16} /></Link>}
          {(!academicOnly || academicLinks?.reaberturas) && <Link prefetch={false} href={academicLinks?.reaberturas ?? href("/admin/configuracoes/excecoes")} className={linkClass}><ClipboardList size={16} /> Gerir reaberturas <ArrowRight size={16} /></Link>}
        </div>
      </section>
    </ConfigSystemShell>
  );
}
