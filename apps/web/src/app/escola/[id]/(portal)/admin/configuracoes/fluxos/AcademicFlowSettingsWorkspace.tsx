"use client";

import { useEffect, useState } from "react";
import { useParams, usePathname } from "next/navigation";
import Link from "next/link";
import { ArrowRight, BookOpen, CalendarClock, ClipboardList } from "lucide-react";
import ConfigSystemShell from "@/components/escola/settings/ConfigSystemShell";
import { buildConfigMenuItems } from "../_shared/menuItems";
import { useToast } from "@/components/feedback/FeedbackSystem";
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
const linkClass = "inline-flex min-h-10 items-center gap-2 font-semibold text-foreground hover:underline underline-offset-4";

type AcademicFlowLinks = Partial<Record<"notas"|"fechos"|"calendario"|"avaliacao"|"reaberturas"|"virada",string>>;
export default function AcademicFlowSettingsWorkspace({ schoolId, academicLinks }: {schoolId?:string; academicLinks?:AcademicFlowLinks} = {}) {
  const params = useParams<{ id: string }>();
  const escolaParam = schoolId ?? params?.id ?? "";
  const academicOnly = academicLinks !== undefined;
  const pathname = usePathname();
  const href = (path: string) => buildContextualPortalHref(escolaParam, path, pathname);
  const base = academicOnly ? buildPortalHref(escolaParam, "/operacoes/configuracoes") : href("/admin/configuracoes");
  const { success } = useToast();
  const [loaded, setLoaded] = useState<{ param: string; config: PortalConfig } | null>(null);
  const [draft, setDraft] = useState<Rules | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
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
        if (!res.ok) throw new Error("Não foi possível carregar as regras de matrícula.");
        const data = await res.json() as PortalConfig;
        if (!abort.signal.aborted) {
          setLoaded({ param: escolaParam, config: data });
          setDraft(data.admissoes);
          setStartDate(data.admissoes.public_admission_cutover?.starts_on || "");
        }
      } catch (err) {
        if (!abort.signal.aborted) setFailed(err instanceof Error ? err.message : "Não foi possível carregar as regras.");
      }
    }
    void load();
    return () => abort.abort();
  }, [escolaParam, attempt]);

  const editDraft = (patch: Partial<Rules>) => setDraft(prev => prev ? { ...prev, ...patch } : prev);

  async function applyRules(action: Action) {
    if (!config || !draft || busy) return;
    let payload: Record<string, unknown> = { escolaId: config.escola_id };
    if (action === "open") {
      if (!canOpenHere || !year) return;
      payload = { ...payload, modo_portal_admissoes: "ingresso_imediato", abrir_admissoes_formais: true, ano_confirmado_abertura: year };
    } else if (action === "schedule" || action === "cancel") {
      if (!preparingDate || (action === "schedule" && !startDate)) return;
      payload = { ...payload, agendar_proximo_ano: action === "schedule" ? startDate : null };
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
    }
    setBusy(action);
    setActionError(null);
    try {
      const res = await fetch("/api/secretaria/admissoes/config", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.admissoes) {
        const hint = Array.isArray(data.missing) ? ` Falta: ${data.missing.join(", ")}.` : "";
        throw new Error((typeof data.error === "string" ? data.error : "Não foi possível guardar as alterações.") + hint);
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
    } catch (err) {
      const message = err instanceof Error ? err.message : "Não foi possível guardar as alterações.";
      setActionError({ action, message });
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
          <p role="alert" className="text-sm text-foreground">{failed}{" "}
            <button type="button" className="font-semibold underline" onClick={() => setAttempt(v => v + 1)}>Tentar novamente</button>
          </p>
        ) : !config || !draft ? <p role="status" className="text-sm text-muted-foreground">A carregar regras...</p> : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted p-4">
              <div>
                <p className="font-semibold text-foreground">{!config.portal_publico_ativo ? "Portal público indisponível" : pre ? "Pré-inscrições abertas" : formalOpen ? "Matrículas abertas" : "Matrículas ainda não abertas"}</p>
                <p className="text-sm text-muted-foreground">
                  {saved?.ano_letivo_admissoes_efetivo_label ? `Ano dos pedidos formais: ${saved.ano_letivo_admissoes_efetivo_label}` : "Ainda não há ano definido para os pedidos formais."}
                </p>
              </div>
              {canOpenHere && <button type="button" onClick={() => void applyRules("open")} disabled={!!busy}
                className="min-h-10 rounded-lg border border-border bg-card px-3 py-2 text-sm font-semibold text-foreground disabled:opacity-50">
                {busy === "open" ? "A abrir..." : `Abrir matrículas ${saved?.ano_letivo_admissoes_efetivo_label || year}`}
              </button>}
            </div>
            {actionError && actionError.action !== "save" && <p role="alert" className="text-sm text-foreground">{actionError.message}</p>}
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
                    <button type="button" disabled={draft.documentos_admissao_catalogo.length >= 30} className="min-h-10 text-sm font-semibold text-foreground underline disabled:opacity-50" onClick={() => editDraft({
                      documentos_admissao_catalogo: [...draft.documentos_admissao_catalogo, { id: `doc_${crypto.randomUUID()}`, label: "" }],
                    })}>Adicionar documento</button>
                  </div>
                  {draft.documentos_admissao_catalogo.map((doc, index) => (
                    <div key={doc.id} className="flex items-center gap-3">
                      <input required minLength={2} maxLength={120} aria-label={`Nome do documento ${index + 1}`} className={inputClass} value={doc.label}
                        onChange={e => editDraft({ documentos_admissao_catalogo: draft.documentos_admissao_catalogo.map(item => item.id === doc.id ? { ...item, label: e.target.value } : item) })} />
                      <button type="button" aria-label={`Remover ${doc.label || `documento ${index + 1}`}`} disabled={draft.documentos_admissao_catalogo.length <= 1}
                        className="min-h-10 text-sm font-semibold text-muted-foreground hover:underline disabled:opacity-50"
                        onClick={() => editDraft({ documentos_admissao_catalogo: draft.documentos_admissao_catalogo.filter(item => item.id !== doc.id) })}>Remover</button>
                    </div>
                  ))}
                </div>
              </fieldset>
              {actionError?.action === "save" && <p role="alert" className="text-sm text-foreground">{actionError.message}</p>}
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
