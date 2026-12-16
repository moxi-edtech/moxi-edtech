"use client";
import { PortalPullToRefresh } from "@/components/portal/ui/PortalPullToRefresh";


import type { ProfessorAssignment } from "./ProfessorTurmaWorkspace";
import { usePortalDrawerGuard, usePortalDrawerNavigation, usePortalResourceRevalidation } from "@/components/portal/ui/PortalDrawerNavigator";
import { usePortalLatestRead } from "@/components/portal/ui/usePortalLatestRead";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { LESSON_PLAN_FIELDS as planFields } from "@/lib/professor/lesson-plan-fields";
import { PlanSchema } from "@/lib/professor/lesson-plan-schema";
import { FileText, Send, Save, Pencil } from "lucide-react";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import { Button } from "@/components/ui/Button";
import { fieldControlClass, fieldFocusClass, fieldLabelClass } from "@/components/ui/fieldStyles";
import { ProfessorPlanosAulaSkeleton, ProfessorPlanosListSkeleton } from "@/components/professor/ProfessorLoadingSkeletons";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import { materialLinkError, planStatusLabel } from "@/lib/academico/experience-presentation";

type Assignment = { turma_id: string; disciplina_id: string; turma_nome: string; disciplina_nome: string };
type Plan = { id: string; updated_at: string; data: string; status: string; returned_reason?: string | null; tema: string; subtema: string | null; objetivos: string | null; competencias: string | null; conteudos: string | null; metodologia: string | null; recursos: string | null; atividades: string | null; avaliacao: string | null; tarefa_casa: string | null; anotacoes_alunos_avaliados: string | null; observacoes: string | null; arquivo_url: string | null; turma_disciplina_id: string; turma_id: string | null; disciplina_id: string | null };

const newEmptyForm = () => ({ turma_id: "", disciplina_id: "", data: new Date().toISOString().slice(0, 10), tema: "", subtema: "", objetivos: "", competencias: "", conteudos: "", metodologia: "", recursos: "", atividades: "", avaliacao: "", tarefa_casa: "", anotacoes_alunos_avaliados: "", observacoes: "", arquivo_url: "" });


export function ProfessorPlanosWorkspace({ embedded = false, requestedTurmaId = "", requestedDisciplinaId = "", requestedAcademicYearId = "", canonicalAssignments }: { embedded?: boolean; requestedTurmaId?: string; requestedDisciplinaId?: string; requestedAcademicYearId?: string; canonicalAssignments?: readonly ProfessorAssignment[] }) {
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [form, setForm] = useState(newEmptyForm);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const navigation = usePortalDrawerNavigation();
  const { begin, cancel, isCurrent, finish } = usePortalLatestRead();
  const read = navigation?.read;
  usePortalDrawerGuard(dirty, saving);
  const [message, setMessage] = useState<string | null>(null);
  const [messageIsError, setMessageIsError] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[] | undefined>>({});
  const [editingVersion,setEditingVersion] = useState<string|undefined>();
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async (fresh = false) => {
    const controller = begin();
    if (!controller) return;
    setLoading(true); setLoadError(null);
    try {
      const query = requestedAcademicYearId ? "?" + new URLSearchParams({ ano_letivo_id: requestedAcademicYearId }) : "";
      // Only the validated current-year class drawer supplies canonical links.
      // Standalone, unverified context and explicit refresh use the authoritative reader.
      const useProvided = embedded && Boolean(requestedAcademicYearId) && canonicalAssignments !== undefined && !fresh;
      const assignmentRead = async (): Promise<readonly ProfessorAssignment[]> => {
        if (useProvided) return canonicalAssignments!;
        const assignmentRes = await fetch("/api/professor/atribuicoes" + query, { cache: "no-store", signal: controller.signal });
        const assignmentData = await assignmentRes.json().catch(() => null);
        if (!assignmentRes.ok || !assignmentData?.ok || !Array.isArray(assignmentData.items)) throw new Error(assignmentData?.message ?? assignmentData?.error ?? "Não foi possível carregar as atribuições docentes.");
        if (assignmentData.context?.status !== "ACTIVE" || assignmentData.context?.mode !== "CURRENT" || assignmentData.context?.warnings?.includes("MULTIPLE_ACTIVE_ACADEMIC_YEARS") || (requestedAcademicYearId && assignmentData.context?.anoLetivoId !== requestedAcademicYearId)) throw new Error("Não foi possível confirmar o ano lectivo activo.");
        return assignmentData.items;
      };
      const [assignmentItems, plansRes] = await Promise.all([assignmentRead(), (read ? read("/api/professor/planos-aula", { fresh, signal: controller.signal }) : fetch("/api/professor/planos-aula", { cache: "no-store", signal: controller.signal }))]);
      const planData = await plansRes.json().catch(() => null);
      if (!isCurrent(controller)) return;
      if (!plansRes.ok || !planData?.ok) throw new Error(planData?.error ?? "Não foi possível carregar os planos.");
      const map = new Map<string, Assignment>();
      for (const item of assignmentItems) {
        if (!item.turma?.id || !item.disciplina?.id) continue;
        const key = `${item.turma.id}:${item.disciplina.id}`;
        if (!map.has(key)) map.set(key, { turma_id: item.turma.id, disciplina_id: item.disciplina.id, turma_nome: item.turma.nome ?? "Turma", disciplina_nome: item.disciplina.nome ?? "Disciplina" });
      }
      const nextAssignments = Array.from(map.values()).filter(item => !embedded || ((!requestedTurmaId || item.turma_id === requestedTurmaId) && (!requestedDisciplinaId || item.disciplina_id === requestedDisciplinaId)));
      setAssignments(nextAssignments);
      setPlans((planData.items as Plan[] ?? []).filter(item => !embedded || ((!requestedTurmaId || item.turma_id === requestedTurmaId) && (!requestedDisciplinaId || item.disciplina_id === requestedDisciplinaId))));
      const matching = nextAssignments.filter((item) => item.turma_id === requestedTurmaId && (!requestedDisciplinaId || item.disciplina_id === requestedDisciplinaId));
      const requestedAssignment = matching.length === 1 ? matching[0] : undefined;
      if (requestedAssignment) setForm((current) => current.turma_id ? current : { ...current, turma_id: requestedAssignment.turma_id, disciplina_id: requestedAssignment.disciplina_id });
    } catch (cause) { if (isCurrent(controller)) { setAssignments([]); setLoadError(cause instanceof Error ? cause.message : "Não foi possível carregar os planos."); } }
    finally { if (finish(controller)) setLoading(false); }
  }, [embedded, requestedTurmaId, requestedDisciplinaId, requestedAcademicYearId, canonicalAssignments, read, begin, isCurrent, finish]);

  useEffect(() => { void load(); return cancel; }, [load, cancel]);
  usePortalResourceRevalidation("/api/professor/planos-aula", () => { void load(false); }, loading || dirty || saving, Boolean(embedded && requestedTurmaId && requestedDisciplinaId));

  const editingPlan = plans.find(plan => plan.id === editingPlanId);
  const selectedAssignment = useMemo(() => assignments.find((item) => item.turma_id === form.turma_id && item.disciplina_id === form.disciplina_id), [assignments, form.disciplina_id, form.turma_id]);
  const clearFieldErrors = (...keys: string[]) => setFieldErrors((current) => {
    const next = { ...current };
    for (const key of keys) delete next[key];
    return next;
  });
  const update = (key: keyof ReturnType<typeof newEmptyForm>, value: string) => { setDirty(true); clearFieldErrors(key); setForm((current) => ({ ...current, [key]: value })); };
  const assignmentError = fieldErrors.turma_id?.[0] ?? fieldErrors.disciplina_id?.[0];
  const materialError = fieldErrors.arquivo_url?.[0] ?? materialLinkError(form.arquivo_url) ?? undefined;

  const save = async (status: "rascunho" | "enviado") => {
    if (loading || saving || loadError || !selectedAssignment) return;
    const linkError = materialLinkError(form.arquivo_url);
    if (linkError) { setFieldErrors({ arquivo_url: [linkError] }); setMessageIsError(true); setMessage("Verifique o link do material. O plano ainda não foi enviado."); return; }
    setSaving(true); setMessage(null); setMessageIsError(false); setFieldErrors({});
    try {
      const parsed = PlanSchema.safeParse({ ...form, id: editingPlanId ?? undefined, expected_updated_at:editingPlanId ? editingVersion : undefined, status });
      if (!parsed.success) {
        setFieldErrors(parsed.error.flatten().fieldErrors);
        throw new Error("Verifique os campos assinalados. O plano ainda não foi enviado.");
      }
      const response = await fetch("/api/professor/planos-aula", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(parsed.data) });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) {
        if (response.status === 400 && payload?.fieldErrors && typeof payload.fieldErrors === "object") setFieldErrors(payload.fieldErrors);
        throw new Error(payload?.error ?? "Não foi possível guardar o plano.");
      }
      navigation?.notifyChanged("/api/professor/planos-aula");
      setMessage(status === "enviado" ? "Plano enviado para revisão." : "Rascunho guardado.");
      setForm(newEmptyForm()); setEditingPlanId(null); setEditingVersion(undefined); setDirty(false); await load(true);
    } catch (error) { setMessageIsError(true); setMessage(error instanceof Error ? error.message : "Não foi possível guardar o plano."); }
    finally { setSaving(false); }
  };

  return <PortalPullToRefresh onRefresh={() => load(true)} busy={loading || saving} disabled={embedded || dirty || editingPlanId !== null} className={embedded ? "min-w-0" : "min-h-screen bg-background pb-20"}><div className={embedded ? "space-y-4" : `${PORTAL_PAGE_INSET} max-md:px-0 max-md:py-0 space-y-6`}>

    {!embedded && <DashboardHeader title="Planos de aula" description="Prepare, envie e acompanhe os seus planos por turma e disciplina." breadcrumbs={[{ label: "Início", href: "/professor" }, { label: "Planos de aula" }]} />}
    {loading && assignments.length === 0 && plans.length === 0 && !loadError ? <ProfessorPlanosAulaSkeleton /> : <div className={embedded ? "grid gap-4" : "grid gap-4 lg:grid-cols-[1.4fr_0.8fr] lg:gap-6"}>
      <section className="rounded-xl border border-border bg-card p-4 sm:p-6 max-md:p-3">
        <fieldset disabled={saving}>
        <div className="mb-5 flex items-center gap-3"><FileText className="h-5 w-5 text-primary" /><div><h2 className="font-semibold text-foreground">{editingPlanId ? "Editar plano" : "Novo plano"}</h2><p className="text-xs text-muted-foreground">Preenche o plano para esta turma.</p></div></div>
        {editingPlan?.status === "devolvido" && editingPlan.returned_reason?.trim() && <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"><p className="font-semibold">Motivo da devolução</p><p className="mt-1 whitespace-pre-wrap break-words">{editingPlan.returned_reason}</p></div>}
        {!loading && !loadError && assignments.length === 0 && <p role="status" className="mb-3 text-sm text-muted-foreground">Não há turmas e disciplinas atribuídas neste contexto. Confirme as atribuições docentes.</p>}
        <div className="grid gap-4 sm:grid-cols-2 max-md:gap-3">
          {!(embedded && requestedTurmaId && requestedDisciplinaId) && <label className={fieldLabelClass}>Turma<select aria-invalid={Boolean(assignmentError)} aria-describedby={assignmentError ? "plan-assignment-error" : undefined} value={form.turma_id + ":" + form.disciplina_id} onChange={(event) => { const [turma_id, disciplina_id] = event.target.value.split(":"); setDirty(true); clearFieldErrors("turma_id", "disciplina_id"); setForm((current) => ({ ...current, turma_id: turma_id ?? "", disciplina_id: disciplina_id ?? "" })); }} disabled={loading || saving || Boolean(loadError) || assignments.length === 0 || editingPlanId !== null} className={`mt-1 ${fieldControlClass} ${fieldFocusClass}`}><option value=":" disabled>Selecione a turma e disciplina</option>{assignments.map((item) => <option key={`${item.turma_id}:${item.disciplina_id}`} value={`${item.turma_id}:${item.disciplina_id}`}>{item.turma_nome} · {item.disciplina_nome}</option>)}</select>{assignmentError && <span id="plan-assignment-error" className="mt-1 block text-xs text-destructive">{assignmentError}</span>}</label>}
          <label className={fieldLabelClass}>Data da aula<input aria-invalid={Boolean(fieldErrors.data?.[0])} aria-describedby={fieldErrors.data?.[0] ? "plan-date-error" : undefined} type="date" value={form.data} onChange={(event) => update("data", event.target.value)} disabled={loading || saving} className={`mt-1 ${fieldControlClass} ${fieldFocusClass}`} />{fieldErrors.data?.[0] ? <span id="plan-date-error" className="mt-1 block text-xs text-destructive">{fieldErrors.data[0]}</span> : <span className="mt-1 block text-xs text-muted-foreground">Sugerimos a data de hoje; altere para o dia da aula.</span>}</label>
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 max-md:gap-3">
          <Field id="plan-tema" label="Tema *" error={fieldErrors.tema?.[0]} value={form.tema} onChange={(value) => update("tema", value)} />
          <Field label="Subtema" error={fieldErrors.subtema?.[0]} value={form.subtema} onChange={(value) => update("subtema", value)} />
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 max-md:gap-3">{planFields.map(([key, label]) => <TextArea key={key} label={label} error={fieldErrors[key]?.[0]} value={form[key]} onChange={(value) => update(key, value)} />)}</div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 max-md:gap-3"><TextArea label="Observações" error={fieldErrors.observacoes?.[0]} value={form.observacoes} onChange={(value) => update("observacoes", value)} /><Field label="Link do material/anexo (opcional)" type="url" inputMode="url" placeholder="https://…" hint="Cole o link do material. Não há envio de ficheiros neste ecrã." error={materialError} value={form.arquivo_url} onChange={(value) => update("arquivo_url", value)} /></div>
        {selectedAssignment && <p className="mt-4 text-xs text-muted-foreground">Plano para {selectedAssignment.turma_nome} · {selectedAssignment.disciplina_nome}</p>}
        <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap"><Button type="button" variant="outline" disabled={loading || saving || Boolean(loadError) || !selectedAssignment} loading={saving} onClick={() => void save("rascunho")} className="min-h-11"><Save className="h-4 w-4" /> Guardar rascunho</Button><Button type="button" tone="gold" disabled={loading || saving || Boolean(loadError) || !selectedAssignment} loading={saving} onClick={() => void save("enviado")} className="min-h-11"><Send className="h-4 w-4" /> Enviar para revisão</Button></div>
        {embedded && requestedTurmaId && requestedDisciplinaId && assignmentError && <p className="mt-2 text-xs text-destructive">{assignmentError}</p>}
        {message && <p role={messageIsError ? "alert" : "status"} className={`mt-3 text-sm font-semibold ${messageIsError ? "text-destructive" : "text-muted-foreground"}`}>{message}</p>}
        </fieldset>
      </section>
        <section className="rounded-xl border border-border bg-card p-4 sm:p-6 max-md:p-3"><h2 className="font-black text-foreground">Os meus planos</h2><p className="mb-4 mt-1 text-xs text-muted-foreground">Acompanhe o estado de cada preparação.</p>{loadError ? <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700"><p>{loadError}</p><button type="button" onClick={() => void load(true)} className="mt-3 min-h-11 rounded-xl bg-rose-700 px-3 py-2 text-xs font-black text-white">Tentar novamente</button></div> : loading ? <ProfessorPlanosListSkeleton /> : <div className="space-y-3">{plans.length === 0 ? <div className="rounded-xl border border-dashed border-border p-5 text-center"><p className="text-sm font-bold text-foreground">Ainda não há planos.</p><button type="button" onClick={() => document.getElementById("plan-tema")?.focus()} className="mt-2 min-h-11 px-2 text-xs font-black text-emerald-700 hover:underline">Criar o primeiro plano</button></div> : plans.map((plan) => <div key={plan.id} className="rounded-xl border border-border p-4"><div className="flex items-start justify-between gap-2"><div><p className="font-bold text-foreground">{plan.tema}</p><p className="text-xs text-muted-foreground">{plan.data}</p></div><div className="flex items-center gap-2"><span className="rounded-full bg-muted px-2 py-1 text-xs font-semibold text-muted-foreground">{planStatusLabel(plan.status)}</span>{(plan.status === "rascunho" || plan.status === "devolvido") && <button type="button" disabled={saving} onClick={() => { if (dirty && !window.confirm("Descartar alterações do plano actual?")) return; setEditingPlanId(plan.id); setEditingVersion(plan.updated_at); setDirty(false); setFieldErrors({}); setMessage(null); setForm({ turma_id: plan.turma_id ?? "", disciplina_id: plan.disciplina_id ?? "", data: plan.data, tema: plan.tema, subtema: plan.subtema ?? "", objetivos: plan.objetivos ?? "", competencias: plan.competencias ?? "", conteudos: plan.conteudos ?? "", metodologia: plan.metodologia ?? "", recursos: plan.recursos ?? "", atividades: plan.atividades ?? "", avaliacao: plan.avaliacao ?? "", tarefa_casa: plan.tarefa_casa ?? "", anotacoes_alunos_avaliados: plan.anotacoes_alunos_avaliados ?? "", observacoes: plan.observacoes ?? "", arquivo_url: plan.arquivo_url ?? "" }); if (embedded) document.getElementById("plan-tema")?.focus(); else window.scrollTo({ top: 0, behavior: "smooth" }); }} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl p-2 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Editar plano"><Pencil className="h-3.5 w-3.5" /></button>}</div></div>{plan.objetivos && <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">{plan.objetivos}</p>}{plan.status === "devolvido" && <div className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"><p className="font-semibold">Motivo da devolução</p><p className="mt-1 whitespace-pre-wrap break-words">{plan.returned_reason?.trim() || "Motivo não disponível."}</p></div>}</div>)}</div>}</section>
    </div>}
  </div></PortalPullToRefresh>;
}

type PlanFieldProps = { label: string; value: string; onChange: (value: string) => void; error?: string };
function Field({ id, label, value, onChange, error, type, inputMode, placeholder, hint }: PlanFieldProps & { id?: string; type?: string; inputMode?: "url"; placeholder?: string; hint?: string }) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  return <label className={fieldLabelClass}>{label}<input id={fieldId} type={type} inputMode={inputMode} placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)} aria-invalid={Boolean(error)} aria-describedby={error ? fieldId + "-error" : hint ? fieldId + "-hint" : undefined} className={`mt-1 ${fieldControlClass} ${fieldFocusClass} ${error ? "border-destructive" : ""}`} />{error ? <span id={fieldId + "-error"} className="mt-1 block text-xs text-destructive">{error}</span> : hint ? <span id={fieldId + "-hint"} className="mt-1 block text-xs text-muted-foreground">{hint}</span> : null}</label>;
}
function TextArea({ label, value, onChange, error }: PlanFieldProps) {
  const fieldId = useId();
  return <label className={fieldLabelClass}>{label}<textarea id={fieldId} value={value} onChange={(event) => onChange(event.target.value)} rows={3} aria-invalid={Boolean(error)} aria-describedby={error ? fieldId + "-error" : undefined} className={`mt-1 resize-y ${fieldControlClass} ${fieldFocusClass} ${error ? "border-destructive" : ""}`} />{error && <span id={fieldId + "-error"} className="mt-1 block text-xs text-destructive">{error}</span>}</label>;
}
