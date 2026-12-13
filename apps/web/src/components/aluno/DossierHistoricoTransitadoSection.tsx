"use client";

import { useEffect, useRef, useState } from "react";
import { BookOpen, Loader2, PlusCircle, Save } from "lucide-react";
import { useToast } from "@/components/feedback/FeedbackSystem";

type ClasseOption = {
  id: string;
  nome: string;
  numero: number | null;
};

type AcademicYearOption = {
  id: string;
  label: string;
  ativo: boolean;
};

type SavedNota = {
  id?: string;
  disciplina_id: string;
  disciplina_nome: string;
  ordem: number | null;
  nota_final: number | null;
};

type SavedRecord = {
  id: string;
  classe_id: string;
  classe_nome: string;
  curso_nome: string | null;
  ano_letivo_id: string;
  ano_letivo: number;
  ano_letivo_label: string;
  created_at: string;
  updated_at: string;
  notas: SavedNota[];
};

type EditorPayload = {
  classe_id: string;
  classe_nome: string;
  ano_letivo_id: string;
  ano_letivo_label: string;
  disciplinas: SavedNota[];
};

async function fetchHistoricoTransitadoSummary(alunoId: string, escolaId?: string) {
  const res = await fetch(`/api/secretaria/alunos/${alunoId}/historico-transitado${escolaId?"?escola_id="+encodeURIComponent(escolaId):""}`, { cache: "no-store" });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.ok) {
    throw new Error(json?.error ?? "Falha ao carregar histórico transitado.");
  }

  return {
    classes: Array.isArray(json.classes) ? (json.classes as ClasseOption[]) : [],
    academicYears: Array.isArray(json.academic_years) ? (json.academic_years as AcademicYearOption[]) : [],
    records: Array.isArray(json.records) ? (json.records as SavedRecord[]) : [],
  };
}

async function fetchHistoricoTransitadoEditor(alunoId: string, classeId: string, anoLetivoId: string, escolaId?:string) {
  const params = new URLSearchParams({
    classe_id: classeId,
    ano_letivo_id: anoLetivoId,
  });

  if(escolaId)params.set("escola_id",escolaId);
  const res = await fetch(`/api/secretaria/alunos/${alunoId}/historico-transitado?${params.toString()}`, {
    cache: "no-store",
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.ok) {
    throw new Error(json?.error ?? "Falha ao montar a grelha do histórico.");
  }

  return (json.editor ?? null) as EditorPayload | null;
}

function formatTimestamp(value: string | null | undefined) {
  if (!value) return "Agora";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Agora";
  return date.toLocaleString("pt-PT", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function DossierHistoricoTransitadoSection({
  alunoId,
  escolaId,
  canEdit = true,
}: {
  alunoId: string;
  escolaId?: string;
  canEdit?: boolean;
}) {
  const { error, success } = useToast();
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  const [loading, setLoading] = useState(true);
  const [gridLoading, setGridLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [classes, setClasses] = useState<ClasseOption[]>([]);
  const [academicYears, setAcademicYears] = useState<AcademicYearOption[]>([]);
  const [records, setRecords] = useState<SavedRecord[]>([]);
  const [classeId, setClasseId] = useState("");
  const [classeNome, setClasseNome] = useState("");
  const [anoLetivoId, setAnoLetivoId] = useState("");
  const [disciplinas, setDisciplinas] = useState<SavedNota[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function run() {
      setLoading(true);
      setFeedback(null);
      try {
        const summary = await fetchHistoricoTransitadoSummary(alunoId,escolaId);
        if (!active) return;
        setClasses(summary.classes);
        setAcademicYears(summary.academicYears);
        setRecords(summary.records);
        setAnoLetivoId(summary.records[0]?.ano_letivo_id ?? summary.academicYears.find((item) => item.ativo)?.id ?? summary.academicYears[0]?.id ?? "");
      } catch (err) {
        if (!active) return;
        const message = err instanceof Error ? err.message : "Erro desconhecido.";
        setFeedback(message);
        setClasses([]);
        setAcademicYears([]);
        setRecords([]);
      } finally {
        if (active) setLoading(false);
      }
    }

    void run();
    return () => {
      active = false;
    };
  }, [alunoId,escolaId]);

  useEffect(() => {
    if (!editorOpen) return;
    if (!classeId || !anoLetivoId) {
      setClasseNome("");
      setDisciplinas([]);
      return;
    }

    let active = true;

    async function run() {
      setGridLoading(true);
      setFeedback(null);
      try {
        const editor = await fetchHistoricoTransitadoEditor(alunoId, classeId, anoLetivoId,escolaId);
        if (!active) return;
        if (!editor) {
          setClasseNome("");
          setDisciplinas([]);
          return;
        }

        setClasseNome(editor.classe_nome);
        setDisciplinas(Array.isArray(editor.disciplinas) ? editor.disciplinas : []);
      } catch (err) {
        if (!active) return;
        const message = err instanceof Error ? err.message : "Erro desconhecido.";
        setFeedback(message);
        setClasseNome("");
        setDisciplinas([]);
      } finally {
        if (active) setGridLoading(false);
      }
    }

    void run();
    return () => {
      active = false;
    };
  }, [alunoId, anoLetivoId, classeId, editorOpen]);

  const missingIndex = disciplinas.findIndex((disciplina) => disciplina.nota_final == null);
  const canSave =
    editorOpen &&
    !saving &&
    !gridLoading &&
    Boolean(classeId) &&
    disciplinas.length > 0 &&
    missingIndex === -1;

  async function handleSave() {
    if(!canEdit)return;
    if (!classeId || !anoLetivoId) {
      error("Dados incompletos", "Selecione a classe e o ano letivo antes de salvar.");
      return;
    }

    if (missingIndex !== -1) {
      error("Notas em falta", "Preencha todas as disciplinas obrigatórias antes de salvar.");
      inputRefs.current[missingIndex]?.focus();
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/secretaria/alunos/${alunoId}/historico-transitado`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(escolaId?{escola_id:escolaId}:{}),
          classe_id: classeId,
          ano_letivo_id: anoLetivoId,
          notas: disciplinas.map((disciplina) => ({
            disciplina_id: disciplina.disciplina_id,
            disciplina_nome: disciplina.disciplina_nome,
            ordem: disciplina.ordem,
            nota_final: disciplina.nota_final,
          })),
        }),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error ?? "Falha ao salvar histórico transitado.");
      }

      success("Histórico salvo", "As notas transitadas ficaram guardadas no perfil do aluno.");
      const summary = await fetchHistoricoTransitadoSummary(alunoId,escolaId);
      setClasses(summary.classes);
      setAcademicYears(summary.academicYears);
      setRecords(summary.records);

      const editor = await fetchHistoricoTransitadoEditor(alunoId, classeId, anoLetivoId,escolaId);
      setClasseNome(editor?.classe_nome ?? "");
      setDisciplinas(Array.isArray(editor?.disciplinas) ? editor.disciplinas : []);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Erro desconhecido.";
      setFeedback(message);
      error("Falha ao salvar", message);
    } finally {
      setSaving(false);
    }
  }

  function handleStartBlank() {
    setEditorOpen(true);
    setClasseNome("");
    setDisciplinas([]);
    if (!anoLetivoId) {
      setAnoLetivoId(academicYears.find((item) => item.ativo)?.id ?? academicYears[0]?.id ?? "");
    }
  }

  function handleEditRecord(record: SavedRecord) {
    setEditorOpen(true);
    setClasseId(record.classe_id);
    setAnoLetivoId(record.ano_letivo_id);
  }

  function updateNota(index: number, value: string) {
    setDisciplinas((current) =>
      current.map((disciplina, currentIndex) => {
        if (currentIndex !== index) return disciplina;
        return {
          ...disciplina,
          nota_final: value.trim() === "" ? null : Number.parseFloat(value),
        };
      }),
    );
  }

  if (loading) {
    return (
      <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Carregando histórico transitado...
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Histórico transitado</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-foreground">Notas de anos anteriores lançadas manualmente</h3>
              {!canEdit ? (
                <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-amber-700">
                  Consulta académica
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {canEdit
                ? "Use esta grelha para preservar classes passadas sem poluir o motor de avaliações do ano corrente."
                : "Este histórico está visível apenas para consulta. A edição fica reservada à secretaria e ao admin."}
            </p>
          </div>

          {canEdit ? (
            <button
              type="button"
              onClick={handleStartBlank}
              className="inline-flex items-center gap-2 rounded-xl border border-klasse-green/20 bg-klasse-green/5 px-3 py-2 text-xs font-semibold text-klasse-green dark:text-emerald-300 transition hover:bg-klasse-green/10"
            >
              <PlusCircle className="h-4 w-4" />
              Adicionar ano passado
            </button>
          ) : null}
        </div>

        {feedback ? (
          <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {feedback}
          </div>
        ) : null}

        <div className="mt-4 space-y-3">
          {records.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-muted px-4 py-6 text-center text-sm text-muted-foreground">
              <BookOpen className="mx-auto mb-2 h-5 w-5 text-muted-foreground" />
              Sem anos transitados para este aluno.
            </div>
          ) : (
            records.map((record) => (
              <div
                key={record.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border px-4 py-3"
              >
                <div>
                  <p className="text-sm font-semibold text-foreground">
                    {record.classe_nome} · {record.ano_letivo_label}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {record.notas.length} disciplinas · Atualizado em {formatTimestamp(record.updated_at)}
                  </p>
                </div>

                {canEdit ? (
                  <button
                    type="button"
                    onClick={() => handleEditRecord(record)}
                    className="rounded-xl border border-border px-3 py-2 text-xs font-semibold text-foreground transition hover:border-klasse-gold hover:text-klasse-gold-900 dark:hover:text-klasse-gold-300"
                  >
                    Editar grelha
                  </button>
                ) : null}
              </div>
            ))
          )}
        </div>
      </div>

      {editorOpen && canEdit ? (
        <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_180px_auto] md:items-end">
            <label className="space-y-1 text-sm text-foreground">
              <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Classe</span>
              <select
                value={classeId}
                onChange={(event) => setClasseId(event.target.value)}
                className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground outline-none transition focus:border-klasse-gold"
              >
                <option value="">Selecione a classe</option>
                {classes.map((classe) => (
                  <option key={classe.id} value={classe.id}>
                    {classe.nome}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-sm text-foreground">
              <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Ano letivo</span>
              <select
                value={anoLetivoId}
                onChange={(event) => setAnoLetivoId(event.target.value)}
                className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground outline-none transition focus:border-klasse-gold"
              >
                <option value="">Selecione o ano letivo</option>
                {academicYears.map((year) => (
                  <option key={year.id} value={year.id}>{year.label}{year.ativo ? " · atual" : ""}</option>
                ))}
              </select>
            </label>

            <button
              type="button"
              onClick={() => {
                setEditorOpen(false);
                setClasseId("");
                setClasseNome("");
                setDisciplinas([]);
                setFeedback(null);
              }}
              className="rounded-xl border border-border px-3 py-2 text-xs font-semibold text-muted-foreground transition hover:border-ring hover:text-foreground"
            >
              Fechar editor
            </button>
          </div>

          <div className="mt-4 rounded-xl border border-border bg-muted px-4 py-3">
            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Modo DataGrid</p>
            <p className="mt-1 text-sm font-semibold text-foreground">
              {classeNome
                ? `${classeNome} · ${academicYears.find((item) => item.id === anoLetivoId)?.label ?? "Ano letivo"}`
                : "Escolha a classe e o ano letivo para gerar a grelha"}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Digite a nota e use <strong>Enter</strong> para avançar verticalmente. Faixa aceite: 0 a 20 valores.
            </p>
          </div>

          <div className="mt-4">
            {gridLoading ? (
              <div className="flex items-center gap-2 rounded-xl border border-border px-4 py-6 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                A montar a grelha de disciplinas...
              </div>
            ) : disciplinas.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
                Nenhuma disciplina obrigatória encontrada para esta classe. Verifique o currículo publicado.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="min-w-full divide-y divide-border text-sm">
                  <thead className="bg-muted">
                    <tr>
                      <th className="px-4 py-3 text-left text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                        Disciplina
                      </th>
                      <th className="px-4 py-3 text-left text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                        Nota final
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border bg-card">
                    {disciplinas.map((disciplina, index) => (
                      <tr key={disciplina.disciplina_id}>
                        <td className="px-4 py-3 text-foreground">{disciplina.disciplina_nome}</td>
                        <td className="px-4 py-2">
                          <input
                            ref={(node) => {
                              inputRefs.current[index] = node;
                            }}
                            type="number"
                            inputMode="decimal"
                            min={0}
                            max={20}
                            step="0.1"
                            value={disciplina.nota_final ?? ""}
                            onChange={(event) => updateNota(index, event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key !== "Enter") return;
                              event.preventDefault();
                              inputRefs.current[index + 1]?.focus();
                              inputRefs.current[index + 1]?.select();
                            }}
                            className="w-28 rounded-lg border border-border px-3 py-2 text-sm text-foreground outline-none transition focus:border-klasse-gold"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              {disciplinas.length > 0
                ? `${disciplinas.length} disciplina(s) obrigatória(s) carregada(s).`
                : "A grelha será montada a partir do currículo da classe selecionada."}
            </p>

            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={!canSave}
              className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Salvar histórico
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
