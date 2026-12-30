"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Loader2, Pencil } from "lucide-react";
import { ModalShell } from "@/components/ui/ModalShell";
import { useClassOrganizationReady } from "@/hooks/useClassOrganizationReady";
import { formatKwanza } from "@/lib/formatters";
import { formatTurmaNomeHumano, formatTurnoDisplay } from "@/utils/formatters";

type Kind = "individual" | "course" | "correction";
type Turma = { id: string; nome: string | null; turma_codigo: string | null; turno: string | null; curso_nome: string | null; classe_num: number | null; classe_nome: string | null; vagas: number; kind: Kind | "current" | "course_denied" };
type Options = { matricula_id: string; turma_atual_id: string; ano_letivo_id: string; items: Turma[] };
type Preview = {
  allow: boolean; revision?: string; blockers?: string[]; vagas_restantes?: number; mudanca_turno?: boolean; lotada?: boolean;
  matricula_id: string; turma_atual_id: string; ano_letivo_id: string;
  summary?: { notes_count: number; disciplines: string[]; reports_source: number; reports_target: number; fees_paid?: number; fees_open?: number; fees_review?: number; fee_old?: number | null; fee_new?: number | null };
  academic_reconciliation?: { equivalent_count: number; conclusions_count: number } | null;
  course_reconciliation?: { equivalent_count: number; history_only_count: number; conclusions_count: number };
};

const campo = "mt-1 block w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:outline-none focus:ring-4 focus:ring-klasse-gold/20";
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

function efeitos(kind: Kind, p: Preview): string[] {
  const linhas: string[] = [];
  if (kind === "correction" && p.summary) {
    const s = p.summary;
    linhas.push(s.notes_count
      ? `${plural(s.notes_count, "nota da turma actual sai", "notas da turma actual saem")} da pauta e ${s.notes_count === 1 ? "fica" : "ficam"} no histórico do aluno (${s.disciplines.join(", ")}). As notas da nova classe são lançadas de novo.`
      : "O aluno ainda não tem notas nesta turma.");
    if (s.reports_target) linhas.push(`${plural(s.reports_target, "mini-pauta concluída", "mini-pautas concluídas")} na nova turma ${s.reports_target === 1 ? "volta" : "voltam"} a ficar por concluir até o aluno ter notas.`);
    if (s.fees_open) linhas.push(s.fee_old === s.fee_new
      ? `${plural(s.fees_open, "propina por pagar mantém", "propinas por pagar mantêm")} o valor de ${formatKwanza(s.fee_new)}.`
      : `${plural(s.fees_open, "propina por pagar passa", "propinas por pagar passam")} de ${formatKwanza(s.fee_old)} para ${formatKwanza(s.fee_new)}.`);
    if (s.fees_paid) linhas.push(`${plural(s.fees_paid, "propina paga não muda", "propinas pagas não mudam")}.`);
    if (s.fees_review) linhas.push(`${plural(s.fees_review, "propina com pagamento parcial ou documento fica", "propinas com pagamento parcial ou documento ficam")} como está e o Financeiro revê.`);
  } else if (kind === "course" && p.course_reconciliation) {
    const c = p.course_reconciliation;
    linhas.push(`${plural(c.equivalent_count, "nota passa", "notas passam")} para o novo curso e ${c.history_only_count} ${c.history_only_count === 1 ? "fica" : "ficam"} no histórico do aluno.`);
    if (c.conclusions_count) linhas.push(`${plural(c.conclusions_count, "mini-pauta é revista", "mini-pautas são revistas")}.`);
    linhas.push("As propinas não mudam.");
  } else {
    linhas.push(p.academic_reconciliation?.equivalent_count
      ? `${plural(p.academic_reconciliation.equivalent_count, "nota passa", "notas passam")} com o aluno para a nova turma.`
      : "O aluno muda de turma na mesma classe e curso.");
    if (p.academic_reconciliation?.conclusions_count) linhas.push(`${plural(p.academic_reconciliation.conclusions_count, "mini-pauta é revista", "mini-pautas são revistas")}.`);
  }
  if (p.mudanca_turno) linhas.push("O turno também muda.");
  if (typeof p.vagas_restantes === "number") linhas.push(`Vagas na nova turma: ${p.vagas_restantes}.`);
  return linhas;
}

type FormProps = { schoolId: string; studentId: string; yearId?: string | null; onDone: () => void; onCancel: () => void; onBusy?: (busy: boolean) => void };

/** One list with every class of the year; each destination uses its own reviewed writer. */
export function CorrigirMatriculaForm({ schoolId, studentId, yearId, onDone, onCancel, onBusy }: FormProps) {
  const endpoint = "/api/escolas/" + encodeURIComponent(schoolId) + "/academico/organizacao-turmas";
  const [options, setOptions] = useState<Options | null>(null);
  const [target, setTarget] = useState("");
  const [preview, setPreview] = useState<{ target: string; data: Preview } | null>(null);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Destination of a save whose answer was lost: the next read tells whether it was applied.
  const pending = useRef<string | null>(null);
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; });

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ kind: "correction", student: studentId });
    if (yearId) query.set("year", yearId);
    void fetch(endpoint + "?" + query, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (controller.signal.aborted) return;
        if (!response.ok || body.ok !== true || !Array.isArray(body.items)) throw new Error(body.error || "Não foi possível consultar as turmas.");
        if (pending.current && body.turma_atual_id === pending.current) { pending.current = null; done.current(); return; }
        pending.current = null;
        setOptions(body);
      })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Não foi possível consultar as turmas."); });
    return () => controller.abort();
  }, [endpoint, studentId, yearId, attempt]);

  const atual = options?.items.find((item) => item.id === options.turma_atual_id);
  const destino = options?.items.find((item) => item.id === target);
  const kind = destino && destino.kind !== "current" && destino.kind !== "course_denied" ? destino.kind : null;
  const impacto = preview?.target === target ? preview.data : null;

  useEffect(() => {
    if (!options || !target || !kind) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ kind, student: studentId, year: options.ano_letivo_id, target });
    void fetch(endpoint + "?" + query, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (controller.signal.aborted) return;
        if (!response.ok || typeof body.allow !== "boolean") throw new Error(body.error || "Não foi possível verificar esta turma.");
        if (body.matricula_id !== options.matricula_id || body.turma_atual_id !== options.turma_atual_id || body.ano_letivo_id !== options.ano_letivo_id) {
          throw new Error("A matrícula mudou entretanto. Actualize e tente de novo.");
        }
        setPreview({ target, data: body });
      })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Não foi possível verificar esta turma."); });
    return () => controller.abort();
  }, [endpoint, options, target, kind, studentId]);

  const reload = () => { setPreview(null); setConfirmed(false); setError(null); setAttempt((n) => n + 1); };
  const motivo = reason.trim();
  const pronto = Boolean(kind && impacto?.allow && impacto.revision && confirmed && motivo.length >= 10 && !saving);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!pronto || !options || !impacto || !kind) return;
    setSaving(true); onBusy?.(true); setError(null);
    let falha = "Não recebemos a resposta. Se a matrícula continuar na turma antiga, confirme de novo.";
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "transfer", kind, year: options.ano_letivo_id, student: studentId, source: options.turma_atual_id, target, revision: impacto.revision, reason: motivo, confirm: true }),
      });
      const body = await response.json();
      if (response.ok && body.ok === true) { onDone(); return; }
      if (body.error) falha = body.error;
    } catch { /* the reload below finds out whether it was applied */ } finally { setSaving(false); onBusy?.(false); }
    pending.current = target;
    reload();
    setError(falha);
  }

  const grupos = new Map<string, Turma[]>();
  for (const item of options?.items ?? []) {
    if (item.kind === "current") continue;
    const nome = item.classe_nome ?? (item.classe_num ? item.classe_num + ".ª classe" : "Outras");
    grupos.set(nome, [...(grupos.get(nome) ?? []), item]);
  }

  if (!options) return error
    ? <div className="space-y-2"><p role="alert" className="text-sm text-red-700">{error}</p><button type="button" onClick={reload} className="text-sm font-semibold text-klasse-green underline">Tentar novamente</button></div>
    : <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 size={16} className="animate-spin" aria-hidden />A consultar turmas…</p>;

  return (
    <form onSubmit={save} className="space-y-4">
      <p className="text-sm text-foreground">Turma actual: <strong>{atual ? formatTurmaNomeHumano(atual) : "—"}</strong></p>
      <label className="block text-sm font-medium text-foreground">Turma certa
        <select value={target} disabled={saving} required className={campo}
          onChange={(event) => { setTarget(event.target.value); setPreview(null); setConfirmed(false); setError(null); }}>
          <option value="">Escolha a turma</option>
          {[...grupos].map(([classe, turmas]) => (
            <optgroup key={classe} label={classe}>
              {turmas.map((item) => {
                const nome = formatTurmaNomeHumano(item);
                const extra = [item.curso_nome, formatTurnoDisplay(item.turno)].filter((parte) => parte && !nome.toLocaleLowerCase("pt").includes(parte.toLocaleLowerCase("pt")));
                return <option key={item.id} value={item.id}>{[nome, ...extra, item.vagas ? plural(item.vagas, "vaga", "vagas") : "sem vagas"].join(" · ")}</option>;
              })}
            </optgroup>
          ))}
        </select>
      </label>
      {grupos.size === 0 && <p className="text-sm text-muted-foreground">Não há outra turma aberta neste ano lectivo.</p>}
      {destino?.kind === "course_denied" && <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">O aluno já tem notas e esta turma é de outro curso. A mudança de curso é feita pela Direcção.</p>}
      {kind && !impacto && !error && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 size={16} className="animate-spin" aria-hidden />A verificar o que muda…</p>}
      {kind && impacto && !impacto.allow && (
        <div role="alert" className="space-y-1 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-semibold">Ainda não é possível mudar para esta turma</p>
          {(impacto.blockers?.length ? impacto.blockers : [impacto.lotada ? "A nova turma não tem vagas." : "Esta alteração precisa de revisão da Direcção."]).map((item) => <p key={item}>{item}</p>)}
        </div>
      )}
      {kind && impacto?.allow && <>
        <section aria-label="O que muda" className="rounded-xl border border-border bg-muted p-3 text-sm text-foreground">
          <p className="font-semibold">O que muda</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">{efeitos(kind, impacto).map((linha) => <li key={linha}>{linha}</li>)}</ul>
        </section>
        <label className="block text-sm font-medium text-foreground">Motivo
          <textarea value={reason} disabled={saving} required minLength={10} maxLength={300} rows={2} placeholder="Ex.: matriculado na classe errada" onChange={(event) => setReason(event.target.value)} className={campo} />
        </label>
        <label className="flex items-start gap-2 text-sm text-foreground">
          <input type="checkbox" checked={confirmed} disabled={saving} onChange={(event) => setConfirmed(event.target.checked)} className="mt-1" />
          <span>Confirmo a mudança para {destino ? formatTurmaNomeHumano(destino) : "a nova turma"}.</span>
        </label>
      </>}
      {error && <div className="space-y-1"><p role="alert" className="text-sm text-red-700">{error}</p>{kind && !impacto && <button type="button" onClick={reload} className="text-sm font-semibold text-klasse-green underline">Verificar de novo</button>}</div>}
      <div className="flex justify-end gap-2">
        <button type="button" disabled={saving} onClick={onCancel} className="min-h-10 rounded-xl border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground disabled:opacity-50">Cancelar</button>
        <button type="submit" disabled={!pronto} className="min-h-10 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50">{saving ? "A corrigir…" : "Corrigir matrícula"}</button>
      </div>
    </form>
  );
}

/** Button and panel. `fallback` is the previous path, for schools without class organization. */
export function CorrigirMatriculaAction({ schoolId, studentId, yearId, onChanged, ready, organization, fallback = null }: { schoolId: string; studentId: string; yearId?: string | null; onChanged?: () => void; ready?: boolean; organization?: ReturnType<typeof useClassOrganizationReady>; fallback?: ReactNode }) {
  const own = useClassOrganizationReady(ready || organization ? null : schoolId);
  const readiness = organization ?? own;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(false);
  if (!ready && readiness.state === "disabled") return fallback;
  if (!ready && readiness.state === "error") return <button type="button" onClick={readiness.retry} className="text-sm font-semibold text-klasse-green underline">Verificar opções de matrícula</button>;
  const close = () => { if (!busy) setOpen(false); };
  return <>
    <button type="button" aria-expanded={open} disabled={!ready && readiness.state === "loading"} onClick={() => { setNotice(false); setOpen(true); }}
      className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-semibold text-foreground hover:border-klasse-gold disabled:opacity-50">
      <Pencil size={16} aria-hidden />Corrigir matrícula
    </button>
    {notice && <p role="status" className="text-sm font-medium text-klasse-green">Matrícula corrigida.</p>}
    <ModalShell open={open} title="Corrigir matrícula" onClose={close} closeDisabled={busy}>
      <CorrigirMatriculaForm schoolId={schoolId} studentId={studentId} yearId={yearId} onBusy={setBusy} onCancel={close}
        onDone={() => { setBusy(false); setOpen(false); setNotice(true); onChanged?.(); }} />
    </ModalShell>
  </>;
}
