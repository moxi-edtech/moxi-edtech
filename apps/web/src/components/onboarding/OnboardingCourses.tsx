"use client";

import { useEffect, useState } from "react";
import { intakeShifts, MAX_INTAKE_COURSES, type IntakeClassGroup, type OnboardingCourse } from "@/lib/crm/onboarding-courses";

type CatalogCourse = { id: string; name: string };
type GroupDraft = Omit<IntakeClassGroup, "turno"> & { turno: IntakeClassGroup["turno"] | "" };
type ClassDraft = Omit<OnboardingCourse["classes"][number], "turmas"> & { turmas?: GroupDraft[] };
export type CourseDraft = Omit<OnboardingCourse, "classes"> & { key: string; classes: ClassDraft[] };

const base = "w-full rounded-xl border border-border bg-card p-2.5 text-sm text-foreground";
const action = "min-h-10 rounded-xl px-2 text-sm font-semibold text-klasse-green disabled:opacity-50";

export function OnboardingCourses({ courses, onChange, onBusyChange }: {
  courses: CourseDraft[];
  onBusyChange: (busy: boolean) => void;
  onChange: (update: (previous: CourseDraft[]) => CourseDraft[]) => void;
}) {
  const [catalog, setCatalog] = useState<CatalogCourse[]>([]);
  const [choices, setChoices] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const ctl = new AbortController();
    setLoading(true);
    fetch("/api/onboarding/cursos", { signal: ctl.signal })
      .then(async (res) => {
        if (!res.ok) throw Error();
        const data = await res.json() as { cursos: CatalogCourse[] };
        if (!ctl.signal.aborted) setCatalog(data.cursos);
      })
      .catch(() => { if (!ctl.signal.aborted) setError("Não foi possível carregar os cursos."); })
      .finally(() => { if (!ctl.signal.aborted) setLoading(false); });
    return () => ctl.abort();
  }, [attempt]);

  async function addCourses(manual = false) {
    const selected = manual ? ["manual"] : choices.filter(id => catalog.some(item => item.id === id) && !courses.some(row => row.preset_id === id));
    if (!selected.length || adding || courses.length + selected.length > MAX_INTAKE_COURSES) return;
    setError("");
    setAdding(true);
    onBusyChange(true);
    try {
      const drafts: CourseDraft[] = [];
      // Bound concurrent catalog requests; don't apply a partial batch on failure.
      for (let index = 0; index < selected.length; index += 4) {
        const batch = await Promise.all(selected.slice(index, index + 4).map(async id => {
          let course: OnboardingCourse = { nome: "", preset_id: null, classes: [] };
          if (id !== "manual") {
            const res = await fetch(`/api/onboarding/cursos?curso=${encodeURIComponent(id)}`);
            if (!res.ok) throw Error();
            course = ((await res.json()) as { curso: OnboardingCourse }).curso;
            if (course.preset_id !== id || !course.classes.length) throw Error();
          }
          return { ...course, key: crypto.randomUUID(), classes: course.classes.length ? course.classes : [{ classe: "", disciplinas: [] }] };
        }));
        drafts.push(...batch);
      }
      onChange(rows => {
        const unique = drafts.filter(draft => !draft.preset_id || !rows.some(row => row.preset_id === draft.preset_id));
        return rows.length + unique.length <= MAX_INTAKE_COURSES ? [...rows, ...unique] : rows;
      });
      if (!manual) setChoices([]);
    } catch {
      setError("Não foi possível carregar todas as disciplinas. Tenta novamente.");
    } finally {
      setAdding(false);
      onBusyChange(false);
    }
  }

  function update(key: string, mutate: (row: CourseDraft) => CourseDraft) {
    onChange(rows => rows.map(row => row.key === key ? mutate(row) : row));
  }

  function updateClass(key: string, index: number, mutate: (row: ClassDraft) => ClassDraft) {
    update(key, course => ({ ...course, classes: course.classes.map((row, i) => i === index ? mutate(row) : row) }));
  }

  function updateGroup(key: string, index: number, groupIndex: number, patch: Partial<GroupDraft>) {
    updateClass(key, index, row => ({
      ...row, turmas: (row.turmas ?? []).map((group, i) => i === groupIndex ? { ...group, ...patch } : group),
    }));
  }

  return (
    <div className="space-y-4">
      <fieldset disabled={adding} className="space-y-3 rounded-xl border border-border p-3">
        <legend className="px-1 text-sm font-semibold text-foreground">Estruturas curriculares disponíveis</legend>
        <label className="block space-y-1 text-sm"><span>Pesquisar cursos</span><input className={base} value={search} onChange={e => setSearch(e.target.value)} placeholder="Ex.: Ensino Primário" /></label>
        {loading ? <p role="status" className="text-sm text-muted-foreground">A carregar cursos…</p> :
          <div className="grid max-h-72 gap-2 overflow-y-auto sm:grid-cols-2">
            {catalog.filter(item => !courses.some(row => row.preset_id === item.id) && item.name.toLocaleLowerCase("pt").includes(search.trim().toLocaleLowerCase("pt"))).map(item => (
              <label key={item.id} className="flex min-h-11 items-center gap-3 rounded-xl border border-border p-3 text-sm">
                <input type="checkbox" className="h-4 w-4 accent-klasse-green" checked={choices.includes(item.id)}
                  disabled={!choices.includes(item.id) && courses.length + choices.length >= MAX_INTAKE_COURSES}
                  onChange={e => setChoices(previous => e.target.checked ? [...previous, item.id] : previous.filter(id => id !== item.id))}/>
                <span>{item.name}</span>
              </label>
            ))}
          </div>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-muted-foreground">{choices.length} seleccionados</span>
          <button type="button" className={action} disabled={loading || adding || !choices.length || courses.length + choices.length > MAX_INTAKE_COURSES} onClick={() => void addCourses()}>
            {adding ? "A carregar…" : choices.length > 1 ? "Adicionar cursos" : "Adicionar curso"}
          </button>
        </div>
        <button type="button" className={action} disabled={adding || courses.length >= MAX_INTAKE_COURSES} onClick={() => void addCourses(true)}>O meu curso não aparece</button>
      </fieldset>
      {error && <p role="alert" className="text-sm text-rose-800 dark:text-rose-300">{error} <button type="button" className="underline" onClick={() => { setError(""); setAttempt(x => x + 1); }}>Tentar novamente</button></p>}
      {courses.map(course => (
        <section key={course.key} className="space-y-3 rounded-xl border border-border bg-card p-4">
          <div className="flex items-start justify-between gap-2">
            {course.preset_id
              ? <h2 className="min-w-0 break-words font-bold text-foreground">{course.nome}</h2>
              : <label className="min-w-0 flex-1 space-y-1 text-sm font-semibold text-foreground"><span>Nome do curso</span><input className={base} maxLength={120} value={course.nome} onChange={e => update(course.key, item => ({ ...item, nome: e.target.value }))} /></label>}
            <button type="button" className={action} onClick={() => onChange(rows => rows.filter(row => row.key !== course.key))}>Retirar curso</button>
          </div>
          {course.classes.some(row => row.turmas?.length) && (
            <p className="text-sm text-muted-foreground">Total de turmas: {course.classes.reduce((total, row) => total + (row.turmas?.length ?? 0), 0)}</p>
          )}
          {course.classes.map((row, index) => (
            <div key={index} className="space-y-2 rounded-xl border border-border p-3">
              <div className="flex items-end justify-between gap-2">
                {<label className="min-w-0 flex-1 space-y-1 text-sm font-semibold text-foreground"><span>Classe</span>
                    <input className={base} maxLength={80} value={row.classe} placeholder="Ex.: 10.ª Classe"
                      onChange={e => update(course.key, item => ({ ...item, classes: item.classes.map((entry, i) => i === index ? { ...entry, classe: e.target.value } : entry) }))} />
                  </label>}
                {course.classes.length > 1 && <button type="button" className={action} onClick={() => update(course.key, item => ({ ...item, classes: item.classes.filter((_, i) => i !== index) }))}>Retirar classe</button>}
              </div>
              <label className="block space-y-1 text-sm font-semibold text-foreground">
                <span>Disciplinas, uma por linha</span>
                <textarea className={base} rows={Math.max(3, Math.min(row.disciplinas.length + 1, 9))} maxLength={6050}
                  value={row.disciplinas.join("\n")}
                  onChange={e => update(course.key, item => ({ ...item, classes: item.classes.map((entry, i) => i === index ? { ...entry, disciplinas: e.target.value.split(/\r?\n/) } : entry) }))} />
              </label>
              <div className="space-y-2 border-t border-border pt-3">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <h4 className="text-sm font-bold text-foreground">Turmas ({row.turmas?.length ?? 0})</h4>
                  <button type="button" className={action} disabled={(row.turmas?.length ?? 0) >= 60}
                    onClick={() => updateClass(course.key, index, entry => ({
                      ...entry, turmas: [...(entry.turmas ?? []), { turma: "", turno: "", sala: "" }],
                    }))}>Adicionar turma</button>
                </div>
                {(row.turmas ?? []).map((group, groupIndex) => (
                  <fieldset key={groupIndex} className="rounded-xl border border-border p-3">
                    <legend className="px-1 text-xs font-semibold text-muted-foreground">Turma {groupIndex + 1}</legend>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <label className="space-y-1 text-xs font-semibold text-foreground"><span>Turma ou código</span>
                        <input className={base} placeholder="Ex.: A" maxLength={80} value={group.turma}
                          onChange={e => updateGroup(course.key, index, groupIndex, { turma: e.target.value })} />
                      </label>
                      <label className="space-y-1 text-xs font-semibold text-foreground"><span>Turno</span>
                        <select className={base} value={group.turno} onChange={e => updateGroup(course.key, index, groupIndex, { turno: e.target.value as GroupDraft["turno"] })}>
                          <option value="">Escolhe</option>
                          {Object.entries(intakeShifts).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </select>
                      </label>
                      <label className="space-y-1 text-xs font-semibold text-foreground"><span>Sala</span>
                        <input className={base} placeholder="Ex.: Sala 12" maxLength={80} value={group.sala}
                          onChange={e => updateGroup(course.key, index, groupIndex, { sala: e.target.value })} />
                      </label>
                    </div>
                    <button type="button" className={action}
                      onClick={() => updateClass(course.key, index, entry => ({ ...entry, turmas: (entry.turmas ?? []).filter((_, i) => i !== groupIndex) }))}>Retirar turma</button>
                  </fieldset>
                ))}
              </div>
            </div>
          ))}
          {<button type="button" className={action} disabled={course.classes.length >= 15}
            onClick={() => update(course.key, item => ({ ...item, classes: [...item.classes, { classe: "", disciplinas: [] }] }))}>Adicionar classe</button>}
        </section>
      ))}
    </div>
  );
}
