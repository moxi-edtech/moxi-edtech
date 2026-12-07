"use client";

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import {
  BookOpen,
  Layers,
  ArrowUpCircle,
  ChevronDown,
  Plus,
  Trash2,
  Wand2,
  Sun,
  Sunset,
  Moon,
  ScrollText,
  GraduationCap,
  Briefcase
} from "lucide-react";
import { useVirtualizer } from "@tanstack/react-virtual";

import {
  CURRICULUM_PRESETS_META,
  type CurriculumKey,
} from "@/lib/onboarding";
import { createClient } from "@/lib/supabaseClient";
import { usePresetsCatalog } from "@/hooks/usePresetSubjects";
import {
  PRESET_TO_TYPE,
  type CourseType,
  getTypeLabel,
} from "@/lib/courseTypes";

import {
  createMatrixFromBlueprint,
  calculateTotalTurmas,
  type AcademicStep2Props,
  type MatrixRow,
  type CurriculumCategory,
  type TurnosState,
} from "./academicSetupTypes";
import {
  SchoolCurriculumManager,
  type BaseCurriculumSubject,
} from "./SchoolCurriculumManager";
import { CurricularChoiceEditor } from "@/components/escola/settings/_components/CurricularChoiceEditor";
import { cohortGroupLabel } from "@/lib/admission/curricular-cohort";
import { useToast } from "@/components/feedback/FeedbackSystem";

// --- CONFIGURAÇÃO ---
const PRESET_CATEGORY_MAP: Record<CurriculumKey, CurriculumCategory> = {
  pre_escolar: "geral",
  primario_generico: "geral",
  esg_ciclo1: "geral",
  esg_puniv_cfb: "geral",
  esg_puniv_cej: "geral",
  esg_puniv_cch: "geral",
  esg_puniv_artes: "geral",
  tec_contabilidade: "tecnico_serv",
  tec_informatica_gestao: "tecnico_serv",
  tec_recursos_humanos: "tecnico_serv",
  tec_secretariado: "tecnico_serv",
  tec_comunicacao_social: "tecnico_serv",
  tec_financas: "tecnico_serv",
  tec_comercio: "tecnico_serv",
  tec_saude_analises: "tecnico_serv",
  tec_saude_enfermagem: "tecnico_serv",
  tec_saude_estomatologia: "tecnico_serv",
  tec_saude_farmacia: "tecnico_serv",
  tec_saude_fisioterapia: "tecnico_serv",
  tec_saude_nutricao: "tecnico_serv",
  tec_saude_radiologia: "tecnico_serv",
  tec_construcao_civil: "tecnico_ind",
  tec_energia_eletrica: "tecnico_ind",
  tec_mecanica_manut: "tecnico_ind",
  tec_informatica_sistemas: "tecnico_ind",
  tec_desenhador_projectista: "tecnico_ind",
  tec_electronica_telecom: "tecnico_ind",
  tec_electronica_automacao: "tecnico_ind",
  tec_energias_renovaveis: "tecnico_ind",
  tec_geologia_petroleo: "tecnico_ind",
  tec_perfuracao_producao: "tecnico_ind",
  tec_minas: "tecnico_ind",
  tec_producao_metalomecanica: "tecnico_ind",
  tec_informatica: "tecnico_ind",
  tec_gestao_sistemas: "tecnico_serv",
};

const isUuid = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

interface PresetOption {
  key: CurriculumKey;
  label: string;
  badge?: string;
  description?: string;
  tipo: CourseType;
}

interface AddedCourse {
  id: CurriculumKey;
  label: string;
  tipo: CourseType;
}

// --- SUB-COMPONENTE: TABELA VIRTUALIZADA (UI REFINADA) ---
function CourseMatrixTable({
  rows,
  turnos,
  onMatrixUpdate,
}: {
  rows: MatrixRow[];
  turnos: TurnosState;
  onMatrixUpdate: (rowId: string, field: "manha" | "tarde" | "noite", value: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const hasRows = rows.length > 0;
  
  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 64, // Altura estimada da linha (aumentada para conforto)
    overscan: 5,
  });

  // Styles helpers
  const inputClass = "w-14 h-9 text-center font-bold text-foreground bg-card border border-border rounded-lg outline-none transition-all focus:border-klasse-gold focus:ring-2 focus:ring-klasse-gold/20 placeholder:text-muted-foreground/50";
  const headerClass = "px-6 py-3 font-semibold text-center w-36 uppercase text-[10px] tracking-wider border-l border-border";

  return (
    <div className="overflow-hidden rounded-b-xl border-t border-border bg-card">
      <div ref={scrollRef} className="max-h-[450px] overflow-y-auto custom-scrollbar">
        <table className="w-full table-fixed text-sm text-left">
          <thead
            className="bg-muted sticky top-0 z-20 shadow-sm"
            style={{ display: "table", width: "100%", tableLayout: "fixed" }}
          >
            <tr>
              <th className="px-6 py-3 font-semibold text-muted-foreground text-xs uppercase tracking-wider">Classe / Curso</th>
              {turnos["Manhã"] && <th className={`${headerClass} bg-orange-50/40 text-orange-700`}>Manhã</th>}
              {turnos["Tarde"] && <th className={`${headerClass} bg-amber-50/40 text-amber-700`}>Tarde</th>}
              {turnos["Noite"] && <th className={`${headerClass} bg-indigo-50/40 text-indigo-700`}>Noite</th>}
            </tr>
          </thead>
          
          <tbody
            className="divide-y divide-border"
            style={
              hasRows
                ? {
                    position: "relative",
                    display: "block",
                    height: rowVirtualizer.getTotalSize(),
                  }
                : undefined
            }
          >
            {!hasRows ? (
              <tr style={{ display: "table", width: "100%", tableLayout: "fixed" }}>
                <td colSpan={4} className="px-6 py-12 text-center flex flex-col items-center justify-center gap-3">
                  <div className="p-3 bg-muted rounded-full text-muted-foreground">
                    <ArrowUpCircle className="w-6 h-6" />
                  </div>
                  <span className="text-sm font-medium text-muted-foreground">Nenhuma classe configurada</span>
                  <span className="text-xs text-muted-foreground">Adicione um curso acima para começar.</span>
                </td>
              </tr>
            ) : (
              rowVirtualizer.getVirtualItems().map((virtualRow) => {
                const row = rows[virtualRow.index];
                return (
                  <tr
                    key={row.id}
                    className="hover:bg-muted/80 transition-colors group"
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      transform: `translateY(${virtualRow.start}px)`,
                      width: "100%",
                      display: "table",
                      tableLayout: "fixed",
                      height: `${virtualRow.size}px` // Força altura correta
                    }}
                  >
                    <td className="px-6 py-3 align-middle">
                      <div className="flex flex-col">
                        <span className="font-bold text-foreground text-sm">{row.nome}</span>
                        <span className="text-[10px] text-muted-foreground">{row.cursoNome}</span>
                      </div>
                    </td>

                    {turnos["Manhã"] && (
                      <td className="px-6 py-2 text-center align-middle border-l border-border bg-orange-50/5">
                        <input
                          type="number" min={0} placeholder="0"
                          className={inputClass}
                          value={row.manha ?? ""}
                          onChange={(e) => onMatrixUpdate(row.id, "manha", e.target.value)}
                        />
                      </td>
                    )}

                    {turnos["Tarde"] && (
                      <td className="px-6 py-2 text-center align-middle border-l border-border bg-amber-50/5">
                        <input
                          type="number" min={0} placeholder="0"
                          className={inputClass}
                          value={row.tarde ?? ""}
                          onChange={(e) => onMatrixUpdate(row.id, "tarde", e.target.value)}
                        />
                      </td>
                    )}

                    {turnos["Noite"] && (
                      <td className="px-6 py-2 text-center align-middle border-l border-border bg-indigo-50/5">
                        <input
                          type="number" min={0} placeholder="0"
                          className={inputClass}
                          value={row.noite ?? ""}
                          onChange={(e) => onMatrixUpdate(row.id, "noite", e.target.value)}
                        />
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// --- COMPONENTE PRINCIPAL ---
export default function AcademicStep2({
  escolaId,
  presetCategory,
  onPresetCategoryChange,
  matrix,
  onMatrixChange,
  onMatrixUpdate,
  turnos,
  onApplyCurriculumPreset,
  applyingPreset,
  padraoNomenclatura,
  onPadraoNomenclaturaChange,
  anoLetivo,
  curriculumOverrides,
  onCurriculumOverridesChange,
}: AcademicStep2Props) {
  const supabase = useMemo(() => createClient(), []);
  const { toast, dismiss, success, error, warning } = useToast();
  const [selectedPresetKey, setSelectedPresetKey] = useState<CurriculumKey | "">("");
  const [addedCourses, setAddedCourses] = useState<AddedCourse[]>([]);
  const [selectedCurriculumCourse, setSelectedCurriculumCourse] = useState<CurriculumKey | "">("");
  const [selectedCurriculumClass, setSelectedCurriculumClass] = useState<string>("");
  const [managerSeed, setManagerSeed] = useState(0);
  const [choiceEditorOpen,setChoiceEditorOpen]=useState(false);
  const [presetBlueprints, setPresetBlueprints] = useState<Record<string, any[]>>({});
  const presetKeys = useMemo(
    () => Object.keys(CURRICULUM_PRESETS_META) as CurriculumKey[],
    []
  );
  const { catalogMap: presetsCatalog } = usePresetsCatalog(presetKeys);

  useEffect(() => {
    const uniqueKeys = Array.from(
      new Set(matrix.map((row) => row.cursoKey).filter(Boolean))
    ) as CurriculumKey[];

    setAddedCourses((prev) => {
      const prevMap = new Map(prev.map((course) => [course.id, course]));
      return uniqueKeys.map((key) =>
        prevMap.get(key) ?? {
          id: key,
          label: presetsCatalog[key]?.name ?? CURRICULUM_PRESETS_META[key]?.label ?? key,
          tipo: PRESET_TO_TYPE[key] ?? "geral",
        }
      );
    });
  }, [matrix, presetsCatalog]);

  // Filtros
  const filteredPresets: PresetOption[] = useMemo(() => {
    return (Object.entries(CURRICULUM_PRESETS_META) as [CurriculumKey, typeof CURRICULUM_PRESETS_META[CurriculumKey]][])
      .filter(([key]) => PRESET_CATEGORY_MAP[key] === presetCategory)
      .map(([key, meta]) => {
        const catalog = presetsCatalog[key];
        return {
          key,
          label: catalog?.name ?? meta.label,
          badge: catalog?.badge ?? meta.badge,
          description: catalog?.description ?? meta.description,
          tipo: PRESET_TO_TYPE[key] ?? "geral",
        };
      });
  }, [presetCategory, presetsCatalog]);

  const totalTurmas = useMemo(() => calculateTotalTurmas(matrix, turnos), [matrix, turnos]);

  // Visual
  const getCourseVisual = (tipo: CourseType) => {
    switch (tipo) {
      case "tecnico": return { Icon: Briefcase, bg: "bg-muted", text: "text-muted-foreground", border: "border-border" };
      case "tecnico_saude": return { Icon: GraduationCap, bg: "bg-emerald-50", text: "text-emerald-600", border: "border-emerald-100" };
      default: return { Icon: BookOpen, bg: "bg-muted", text: "text-muted-foreground", border: "border-border" };
    }
  };

  const loadPresetBlueprint = useCallback(async (presetKey: CurriculumKey) => {
    if (presetBlueprints[presetKey]) return presetBlueprints[presetKey];

    const { data: presetRows, error: presetErr } = await supabase
      .from("curriculum_preset_subjects")
      .select("id, name, grade_level, component, weekly_hours, subject_type, conta_para_media_med, is_avaliavel, avaliacao_mode, is_active")
      .eq("preset_id", presetKey);

    if (presetErr) throw presetErr;

    const presetIds = (presetRows || []).map((row: any) => row.id).filter(Boolean);
    let schoolMap = new Map<string, any>();
    if (presetIds.length > 0 && isUuid(escolaId)) {
      const { data: schoolRows, error: schoolErr } = await supabase
        .from("school_subjects")
        .select("preset_subject_id, custom_name, custom_weekly_hours, is_active")
        .eq("escola_id", escolaId)
        .in("preset_subject_id", presetIds);
      if (schoolErr) throw schoolErr;
      schoolMap = new Map((schoolRows || []).map((row: any) => [row.preset_subject_id, row]));
    }

    const blueprint = (presetRows || [])
      .map((row: any) => {
        const override = schoolMap.get(row.id);
        if (row.is_active !== true || override?.is_active === false) return null;
        return {
          presetId: row.id as string,
          nome: String(override?.custom_name ?? row.name ?? "").trim(),
          classe: String(row.grade_level ?? "").trim(),
          componente: row.component ?? "GERAL",
          tipo: row.subject_type ?? "core",
          horas: Number(override?.custom_weekly_hours ?? row.weekly_hours ?? 0),
          conta_para_media_med: row.conta_para_media_med ?? true,
          is_avaliavel: row.is_avaliavel ?? true,
          avaliacao_mode: row.avaliacao_mode ?? "inherit_school",
        };
      })
      .filter((row: any) => row && row.nome && row.classe);

    setPresetBlueprints((prev) => ({ ...prev, [presetKey]: blueprint }));
    return blueprint;
  }, [presetBlueprints, supabase]);

  // Actions
  const handleAddCourse = async () => {
    if (!selectedPresetKey) return;
    if (addedCourses.find((c) => c.id === selectedPresetKey)) {
      warning("Curso já adicionado", "Este curso já consta na sua lista de oferta formativa."); 
      return;
    }

    const blueprint = await loadPresetBlueprint(selectedPresetKey);
    const meta = CURRICULUM_PRESETS_META[selectedPresetKey];
    const catalog = presetsCatalog[selectedPresetKey];
    if (!blueprint || !meta) return;

    const tipo = PRESET_TO_TYPE[selectedPresetKey] ?? "geral";
    const newRows: MatrixRow[] = createMatrixFromBlueprint(blueprint).map((row, index) => ({
      ...row,
      id: `${selectedPresetKey}-${index}-${Date.now()}`,
      nome: row.nome,
      cursoKey: selectedPresetKey,
      cursoTipo: tipo,
      cursoNome: catalog?.name ?? meta.label,
    }));

    onMatrixChange([...matrix, ...newRows]);
    setAddedCourses((prev) => [...prev, { id: selectedPresetKey, label: catalog?.name ?? meta.label, tipo }]);
    setSelectedPresetKey("");
  };

  const handleRemoveCourse = (courseKey: CurriculumKey) => {
    onMatrixChange(matrix.filter((row) => row.cursoKey !== courseKey));
    setAddedCourses((prev) => prev.filter((c) => c.id !== courseKey));
    onCurriculumOverridesChange((prev) => {
      const prefix = `${courseKey}::`;
      return Object.fromEntries(
        Object.entries(prev).filter(([key]) => !key.startsWith(prefix))
      );
    });
  };

  const handleBulkApply = (field: "manha" | "tarde" | "noite", value: number) => {
    onMatrixChange(matrix.map((row) => ({ ...row, [field]: value })));
  };

  // Sample Name Logic
  const sampleNomeTurma = useMemo(() => {
    if (!matrix[0]) return "Ex: Informática 10ª Turma A";
    const primeiraClasse = matrix[0];
    const cursoNome = primeiraClasse?.cursoNome || "Curso";
    const classeNome = primeiraClasse?.nome || "10ª Classe";
    const turnoAtivo = turnos["Manhã"] ? "manha" : turnos["Tarde"] ? "tarde" : "noite";
    
    // Simplificado para exemplo visual
    const meta = CURRICULUM_PRESETS_META[primeiraClasse.cursoKey];
    const catalog = presetsCatalog[primeiraClasse.cursoKey];
    const sigla = catalog?.courseCode || meta?.course_code || cursoNome.substring(0,3).toUpperCase();
    const ano = anoLetivo ? `(${anoLetivo})` : "";
    const turnoCode = turnoAtivo.toUpperCase().charAt(0);
    const turnoLabel = turnoCode === "M" ? "Manhã" : turnoCode === "T" ? "Tarde" : "Noite";
    const classeLimpa = `${classeNome.replace(/\D/g, "")}ª`;
    const letra = "A";

    switch (padraoNomenclatura) {
      case "descritivo_completo": return `${cursoNome} ${classeLimpa} Turma ${letra} ${ano}`.trim();
      case "descritivo_simples": return `${sigla} - ${classeLimpa} Turma ${letra} - ${turnoLabel}`;
      case "abreviado": return `${sigla}-${classeLimpa.replace("ª", "")}-${turnoCode}-${letra}`;
      default: return `${cursoNome} ${classeLimpa}`;
    }
  }, [matrix, turnos, padraoNomenclatura, anoLetivo, presetsCatalog]);

  const availableCurriculumCourses = useMemo(() => {
    return addedCourses.map((course) => course.id);
  }, [addedCourses]);

  const curriculumBlueprint = useMemo(() => {
    if (!selectedCurriculumCourse) return [];
    return presetBlueprints[selectedCurriculumCourse] ?? [];
  }, [presetBlueprints, selectedCurriculumCourse]);

  const availableCurriculumClasses = useMemo(() => {
    const classes = Array.from(new Set(curriculumBlueprint.map((d) => d.classe))).filter(Boolean);
    return classes;
  }, [curriculumBlueprint]);

  useEffect(() => {
    if (!selectedCurriculumCourse && availableCurriculumCourses.length > 0) {
      setSelectedCurriculumCourse(availableCurriculumCourses[0]);
      return;
    }
    if (
      selectedCurriculumCourse &&
      !availableCurriculumCourses.includes(selectedCurriculumCourse)
    ) {
      setSelectedCurriculumCourse(availableCurriculumCourses[0] ?? "");
    }
  }, [availableCurriculumCourses, selectedCurriculumCourse]);

  useEffect(() => {
    if (!selectedCurriculumCourse) return;
    loadPresetBlueprint(selectedCurriculumCourse as CurriculumKey).catch(() => null);
  }, [loadPresetBlueprint, selectedCurriculumCourse]);

  useEffect(() => {
    if (!selectedCurriculumCourse) {
      setSelectedCurriculumClass("");
      return;
    }
    if (!availableCurriculumClasses.includes(selectedCurriculumClass)) {
      setSelectedCurriculumClass(availableCurriculumClasses[0] ?? "");
    }
  }, [availableCurriculumClasses, selectedCurriculumClass, selectedCurriculumCourse]);

  const baseCurriculum = useMemo<BaseCurriculumSubject[]>(() => {
    if (!selectedCurriculumCourse || !selectedCurriculumClass) return [];
    return curriculumBlueprint
      .filter((disciplina) => disciplina.classe === selectedCurriculumClass)
      .map((disciplina) => ({
        id: disciplina.nome,
        name: disciplina.nome,
        baseHours: Number.isFinite(disciplina.horas) ? Number(disciplina.horas) : 0,
        component: disciplina.componente ?? "GERAL",
      }));
  }, [curriculumBlueprint, selectedCurriculumClass, selectedCurriculumCourse]);

  const initialOverrides = useMemo(() => {
    if (!selectedCurriculumCourse || !selectedCurriculumClass) return {};
    const prefix = `${selectedCurriculumCourse}::${selectedCurriculumClass}::`;
    return Object.fromEntries(
      Object.entries(curriculumOverrides)
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, value]) => [key.slice(prefix.length), value])
    );
  }, [curriculumOverrides, selectedCurriculumCourse, selectedCurriculumClass]);

  const choiceRow = matrix.find(row=>row.cursoKey===selectedCurriculumCourse&&row.nome===selectedCurriculumClass);
  const choiceSubjects = curriculumBlueprint.filter(d=>d.classe===selectedCurriculumClass).map(d=>({id:d.presetId as string,nome:d.nome as string,grupo_opcao_turma:choiceRow?.subjectOptionsByPresetId?.[d.presetId]?.group??null}));
  const selectedCourseLabel = useMemo(() => {
    if (!selectedCurriculumCourse) return "";
    return presetsCatalog[selectedCurriculumCourse]?.name ??
      CURRICULUM_PRESETS_META[selectedCurriculumCourse]?.label ?? "";
  }, [presetsCatalog, selectedCurriculumCourse]);

  return (
    <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
      
      {/* 1. SELEÇÃO DE CURSOS */}
      <div className="rounded-2xl border border-border bg-card p-6 shadow-sm">
        <div className="flex items-center gap-3 mb-6">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-klasse-green/10 text-klasse-green dark:text-klasse-green-300">
            <Layers className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-foreground">Oferta Formativa</h3>
            <p className="text-xs text-muted-foreground">Selecione os cursos para compor a grade.</p>
          </div>
        </div>

        {/* Abas de Categoria */}
        <div className="flex flex-wrap gap-2 mb-4">
          {[
            { id: "geral" as CurriculumCategory, label: "Ensino Geral", icon: BookOpen },
            { id: "tecnico_ind" as CurriculumCategory, label: "Indústria & Tec", icon: ScrollText },
            { id: "tecnico_serv" as CurriculumCategory, label: "Serviços & Saúde", icon: GraduationCap },
          ].map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => onPresetCategoryChange(cat.id as any)}
              className={`flex items-center gap-2 rounded-lg border px-4 py-2 text-[11px] font-bold transition-all ${
                presetCategory === cat.id
                  ? "border-klasse-gold bg-klasse-gold text-klasse-gold-900 shadow-sm"
                  : "border-border bg-card text-muted-foreground hover:bg-muted hover:border-border"
              }`}
            >
              <cat.icon className="h-3.5 w-3.5" />
              {cat.label}
            </button>
          ))}
        </div>

        {/* Dropdown + Botão */}
        <div className="flex gap-3">
          <div className="relative flex-1">
            <select
              className="block w-full cursor-pointer rounded-xl border border-border bg-card py-3 pl-4 pr-10 text-sm font-medium text-foreground outline-none transition-all hover:border-klasse-gold focus:border-klasse-gold focus:ring-1 focus:ring-klasse-gold"
              value={selectedPresetKey}
              onChange={(e) => setSelectedPresetKey(e.target.value as CurriculumKey | "")}
            >
              <option value="">Selecione um curso para adicionar...</option>
              {filteredPresets.map((meta) => (
                <option key={meta.key} value={meta.key}>
                  {meta.label} {meta.badge ? `(${meta.badge})` : ""}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          </div>

          <button
            type="button"
            onClick={handleAddCourse}
            disabled={!selectedPresetKey}
            // TOKEN: Botão Dourado CTA
            className="flex items-center gap-2 rounded-xl bg-klasse-gold px-6 py-3 text-sm font-bold text-klasse-gold-900 shadow-sm transition-all hover:brightness-95 hover:shadow-md disabled:cursor-not-allowed disabled:opacity-50 disabled:grayscale active:scale-95"
          >
            <Plus className="h-4 w-4" /> Adicionar
          </button>
        </div>

        {/* Chips dos cursos adicionados */}
        {addedCourses.length > 0 && (
          <div className="mt-6 border-t border-border pt-4">
            <p className="mb-3 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Cursos Selecionados</p>
            <div className="flex flex-wrap gap-2">
              {addedCourses.map((course) => {
                const { Icon, bg, text, border } = getCourseVisual(course.tipo);
                return (
                  <div key={course.id} className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold animate-in fade-in zoom-in ${bg} ${border} ${text}`}>
                    <Icon className="h-3 w-3" />
                    <span>{course.label}</span>
                    <button onClick={() => handleRemoveCourse(course.id)} className="ml-1 rounded-full p-0.5 hover:bg-black/10 transition-colors">
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* 2. MATRIZ DE TURMAS */}
      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        
        {/* Header da Matriz */}
        <div className="flex items-center justify-between border-b border-border bg-muted px-6 py-4">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-muted-foreground" />
            <span className="text-sm font-bold text-foreground">Matriz de Turmas</span>
          </div>
          {/* TOKEN: Badge Verde Brand */}
          <span className="rounded-full border border-klasse-green/20 bg-klasse-green/5 px-3 py-1 text-xs font-bold text-klasse-green dark:text-klasse-green-300">
            {totalTurmas} turmas a criar
          </span>
        </div>

        {/* Configurações de Nomenclatura */}
        <div className="flex flex-col gap-4 border-b border-border bg-card px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Padrão de Nomes</label>
            <div className="flex rounded-lg border border-border p-1">
              {[
                { id: 'descritivo_completo', label: 'Completo' },
                { id: 'descritivo_simples', label: 'Simples' },
                { id: 'abreviado', label: 'Curto' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  onClick={() => onPadraoNomenclaturaChange(opt.id as any)}
                  className={`rounded px-3 py-1 text-[10px] font-bold transition-all ${
                    padraoNomenclatura === opt.id ? "bg-foreground text-background shadow-sm" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          <div className="text-xs text-muted-foreground">
            Preview: <strong className="text-foreground">{sampleNomeTurma}</strong>
          </div>
        </div>

        {/* Bulk Actions (Magic Wand) */}
        {matrix.length > 0 && (
          <div className="flex items-center gap-4 overflow-x-auto border-b border-border bg-card px-6 py-3">
            <div className="flex items-center gap-2 text-xs font-bold text-muted-foreground">
              <Wand2 className="h-3.5 w-3.5 text-klasse-gold-700 dark:text-klasse-gold-300" />
              <span>Preencher:</span>
            </div>
            
            <div className="flex gap-3">
              {turnos["Manhã"] && (
                <div className="flex items-center gap-1 rounded-md border border-orange-100 bg-orange-50 px-2 py-1">
                  <Sun size={10} className="text-orange-500 mr-1" />
                  {[1, 2, 3].map((n) => (
                    <button key={n} onClick={() => handleBulkApply("manha", n)} className="flex h-5 w-5 items-center justify-center rounded bg-card text-[10px] font-bold text-orange-700 shadow-sm border border-orange-200 hover:bg-orange-100">{n}</button>
                  ))}
                </div>
              )}
              {turnos["Tarde"] && (
                <div className="flex items-center gap-1 rounded-md border border-amber-100 bg-amber-50 px-2 py-1">
                  <Sunset size={10} className="text-amber-500 mr-1" />
                  {[1, 2, 3].map((n) => (
                    <button key={n} onClick={() => handleBulkApply("tarde", n)} className="flex h-5 w-5 items-center justify-center rounded bg-card text-[10px] font-bold text-amber-700 shadow-sm border border-amber-200 hover:bg-amber-100">{n}</button>
                  ))}
                </div>
              )}
              {turnos["Noite"] && (
                <div className="flex items-center gap-1 rounded-md border border-indigo-100 bg-indigo-50 px-2 py-1">
                  <Moon size={10} className="text-indigo-500 mr-1" />
                  {[1, 2, 3].map((n) => (
                    <button key={n} onClick={() => handleBulkApply("noite", n)} className="flex h-5 w-5 items-center justify-center rounded bg-card text-[10px] font-bold text-indigo-700 shadow-sm border border-indigo-200 hover:bg-indigo-100">{n}</button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Tabela Virtualizada */}
        <CourseMatrixTable 
          rows={matrix} 
          turnos={turnos} 
          onMatrixUpdate={onMatrixUpdate} 
        />

        {addedCourses.length > 0 && (
          <div className="mt-8 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-muted px-5 py-4">
              <div>
                <h4 className="text-sm font-bold text-foreground">Personalizar currículo</h4>
                <p className="text-xs text-muted-foreground">
                  Seleccione a classe e ajuste as disciplinas da escola.
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <select
                  value={selectedCurriculumCourse}
                  onChange={(event) => {setChoiceEditorOpen(false);setSelectedCurriculumCourse(event.target.value as CurriculumKey);}}
                  className="rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground"
                >
                  {availableCurriculumCourses.map((course) => (
                    <option key={course} value={course}>
                      {presetsCatalog[course]?.name ?? CURRICULUM_PRESETS_META[course]?.label ?? course}
                    </option>
                  ))}
                </select>
                <select
                  value={selectedCurriculumClass}
                  onChange={(event) => {setChoiceEditorOpen(false);setSelectedCurriculumClass(event.target.value);}}
                  className="rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground"
                >
                  {availableCurriculumClasses.map((cls) => (
                    <option key={cls} value={cls}>
                      {cls}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {selectedCurriculumCourse && selectedCurriculumClass && (
              <SchoolCurriculumManager
                key={`${selectedCurriculumCourse}-${selectedCurriculumClass}-${managerSeed}`}
                courseName={selectedCourseLabel}
                gradeLevel={selectedCurriculumClass}
                baseCurriculum={baseCurriculum}
                initialOverrides={initialOverrides}
                onSave={async (payload) => {
                  const prefix = `${selectedCurriculumCourse}::${selectedCurriculumClass}::`;
                  const tid = toast({ variant: "syncing", title: "Salvando matriz...", duration: 0 });
                  const nextOverrides = Object.fromEntries(
                    Object.entries(curriculumOverrides).filter(([key]) => !key.startsWith(prefix))
                  ) as Record<string, number>;
                  Object.entries(payload).forEach(([subjectId, value]) => {
                    nextOverrides[`${prefix}${subjectId}`] = value;
                  });
                  try {
                    onCurriculumOverridesChange(nextOverrides);
                    const res = await fetch(`/api/escolas/${escolaId}/onboarding/draft`, {
                      method: "PUT",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ step: 3, data: { curriculumOverrides: nextOverrides } }),
                    });
                    const json = await res.json().catch(() => null);
                    if (!res.ok || json?.ok === false) {
                      throw new Error(json?.error || "Erro ao salvar a matriz");
                    }
                    dismiss(tid);
                    success("Matriz salva.");
                  } catch (err) {
                    dismiss(tid);
                    error(err instanceof Error ? err.message : "Erro ao salvar.");
                  }
                }}
                onCancel={() => setManagerSeed((prev) => prev + 1)}
              />
            )}
            {choiceRow && choiceSubjects.length>=2 && <section className="space-y-3 rounded-xl border border-border bg-card p-4">
              <h3 className="text-sm font-semibold text-klasse-green dark:text-klasse-green-300">Disciplinas à escolha da turma</h3>
              {Array.from(new Set(choiceSubjects.map(d=>d.grupo_opcao_turma).filter((g):g is string=>Boolean(g)))).map(key=><div key={key} className="rounded-xl border border-border p-3 text-sm"><strong>{cohortGroupLabel(key)}</strong><p className="text-muted-foreground">{choiceSubjects.filter(d=>d.grupo_opcao_turma===key).map(d=>d.nome).join(" / ")}</p></div>)}
              {!choiceEditorOpen ? <button type="button" onClick={()=>setChoiceEditorOpen(true)} className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm"><Plus size={16}/> Criar escolha da turma</button> :
                <CurricularChoiceEditor key={choiceRow.id} subjects={choiceSubjects} onClose={()=>setChoiceEditorOpen(false)} onSave={(group,ids)=>onMatrixChange(matrix.map(row=>row.id!==choiceRow.id?row:{...row,subjectOptionsByPresetId:{...row.subjectOptionsByPresetId,...Object.fromEntries(ids.map(id=>[id,{classification:"optativa" as const,group}]))}}))}/>}
              <h3 className="text-sm font-semibold">Disciplinas facultativas</h3>
              {choiceSubjects.filter(d=>!d.grupo_opcao_turma).map(d=><label key={d.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={choiceRow.subjectOptionsByPresetId?.[d.id]?.classification==="optativa"} onChange={event=>onMatrixChange(matrix.map(row=>row.id!==choiceRow.id?row:{...row,subjectOptionsByPresetId:{...row.subjectOptionsByPresetId,[d.id]:{classification:event.target.checked?"optativa":"core"}}}))} className="accent-klasse-gold"/>{d.nome}</label>)}
            </section>}
            {matrix.filter(row=>Object.values(row.subjectOptionsByPresetId??{}).some(o=>o.group)).map(row=>{
              const groups=Array.from(new Set(Object.values(row.subjectOptionsByPresetId??{}).map(o=>o.group).filter((g):g is string=>Boolean(g))));
              const blueprint=presetBlueprints[row.cursoKey]??[];
              return <section key={row.id} className="space-y-3 rounded-xl border border-border bg-card p-4">
                <h3 className="font-semibold text-sm">{row.cursoNome} · {row.nome}</h3>
                {(["manha","tarde","noite"] as const).map((shift)=>{
                  const label=shift==="manha"?"Manhã":shift==="tarde"?"Tarde":"Noite";
                  if(!turnos[label])return null;
                  return Array.from({length:Math.min(26,Math.max(0,Math.trunc(row[shift])))},(_,index)=><div key={shift+index} className="rounded-xl border border-border p-3 space-y-2">
                    <h4 className="text-sm font-medium">{label} · Turma {String.fromCharCode(65+index)}</h4>
                    {groups.map(group=><fieldset key={group} className="space-y-2"><legend className="text-sm">{cohortGroupLabel(group)}</legend><div className="grid gap-2 sm:grid-cols-2">{Object.entries(row.subjectOptionsByPresetId??{}).filter(([,o])=>o.group===group).map(([id])=><label key={id} className="flex items-center gap-2 rounded-xl border border-border p-3 text-sm"><input type="radio" name={row.id+shift+index+group} checked={row.turmaChoices?.[shift]?.[index]?.[group]===id} onChange={()=>onMatrixChange(matrix.map(item=>{if(item.id!==row.id)return item;const choices=Array.from({length:item[shift]},(_,i)=>item.turmaChoices?.[shift]?.[i]??{});choices[index]={...choices[index],[group]:id};return {...item,turmaChoices:{...item.turmaChoices,[shift]:choices}};}))} className="accent-klasse-gold"/>{blueprint.find(d=>d.presetId===id)?.nome??"Disciplina indisponível"}</label>)}</div></fieldset>)}
                  </div>);
                })}
              </section>;
            })}
          </div>
        )}

        {/* Botão Final (Apply) */}
        <div className="flex justify-end bg-muted px-6 py-4 border-t border-border">
          {totalTurmas === 0 && matrix.length > 0 && (
            <div className="mr-auto text-xs text-muted-foreground">
              Você pode concluir agora e ajustar cargas/períodos depois no currículo.
            </div>
          )}
          <button
            type="button"
            onClick={onApplyCurriculumPreset}
            disabled={applyingPreset || matrix.length === 0}
            // TOKEN: Botão Dourado Action (klasse-gold)
            className="flex items-center gap-2 rounded-xl bg-klasse-gold px-6 py-2.5 text-sm font-bold text-klasse-gold-900 shadow-md shadow-orange-900/5 transition-all hover:brightness-95 hover:shadow-lg hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-50 disabled:grayscale"
          >
            {applyingPreset ? (
              <>Applying...</>
            ) : (
              <>Concluir Configuração</>
            )}
          </button>
        </div>

      </div>
    </div>
  );
}
