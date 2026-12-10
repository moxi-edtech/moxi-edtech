"use client";

import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { usePortalDrawerNavigation } from "@/components/portal/ui/PortalDrawerNavigator";
import { PortalSheet } from "@/components/portal/ui/PortalSheet";
import { ChevronRight, Download, Eye, EyeOff, FileText, Loader2, LockKeyhole } from "lucide-react";
import {
  formatPublishedGrade,
  isSubjectOffered,
  periodAssessments,
  subjectsInTrimester,
  trimesterClassification,
  trimesterStatus,
  type GradeSubject,
} from "@/lib/aluno/gradesPresentation";

type Props = {
  /** Curriculum is authorized separately; assessments and finals are always gated server-side. */
  subjects: GradeSubject[];
  locked: boolean;
  mode?: "grades" | "document";
  canDownloadOfficial?: boolean;
  officialAction?: ReactNode;
  officialStatus?: string | null;
  actionError?: string | null;
  scope: string;
  yearLabel?: string | null;
  loadingSubjects?: boolean;
  subjectsError?: string | null;
  historicalRead?: boolean;
  downloading?: boolean;
  downloadError?: string | null;
  onDownload: () => void;
  onReapreciacao?: (subject: GradeSubject) => void;
  onMelhoria?: (subject: GradeSubject) => void;
};

const focus = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";


function TermValue({ subject, term, locked, showGrades }: {
  subject: GradeSubject; term: number; locked: boolean; showGrades: boolean;
}) {
  const offered = isSubjectOffered(subject, term);
  if (offered === false) return <span className="text-xs text-muted-foreground">Não lecionada</span>;
  if (locked) return <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground" aria-label="Notas protegidas">
    <LockKeyhole aria-hidden="true" className="h-4 w-4" /> <span className="sr-only">Notas protegidas</span>
  </span>;
  if (!showGrades) return <span aria-label="Notas ocultadas"><EyeOff aria-hidden="true" className="inline h-4 w-4 text-muted-foreground" /></span>;
  const final = trimesterClassification(subject, term);
  if (final) return <span className="inline-flex min-w-10 items-center justify-center rounded-lg px-1 py-1 text-lg font-semibold tabular-nums text-klasse-green">{formatPublishedGrade(final.nota!)}</span>;
  if (trimesterStatus(subject, term) === "pendente") return <span className="text-xs text-muted-foreground">Em apuramento</span>;
  return <span className="text-xs text-muted-foreground" aria-label="Sem classificação">—</span>;
}

export function BoletimGradeGrid({
  subjects, locked, scope, mode = "document", canDownloadOfficial = true, yearLabel, loadingSubjects = false, subjectsError = null,
  historicalRead = false, downloading = false, downloadError = null,
  onDownload, onReapreciacao, onMelhoria, officialAction, officialStatus, actionError,
}: Props) {
  const navigation = usePortalDrawerNavigation();
  const prefix = useId().replace(/:/g, "");
  const [term, setTerm] = useState(1);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showGrades, setShowGrades] = useState(true);

  useEffect(() => {
    setExpandedId(null);
    setShowGrades(true);
    setTerm(1);
  }, [scope]);

  // A locked API response cannot smuggle scores into the grid or its details.
  const safeSubjects = useMemo(() => subjects.map((subject) => ({
    id: subject.id,
    nome: subject.nome,
    periodosAtivos: subject.periodosAtivos ?? null,
    avaliacoes: locked ? [] : subject.avaliacoes,
    classificacoes: locked ? [] : (subject.classificacoes ?? []),
  })), [subjects, locked]);
  const quarterSubjects = subjectsInTrimester(safeSubjects, term);

  const hasPublishedAssessments = safeSubjects.some((s) => s.avaliacoes.length > 0);
  const hasFinals = safeSubjects.some(s => s.classificacoes.some(c => c.status === "disponivel"));
  const valuesVisible = !locked && showGrades;
  const sheetSubject = quarterSubjects.find(s => s.id === expandedId);
  const [detailTerm,setDetailTerm]=useState(1);
  const sheetOpen = Boolean(expandedId && sheetSubject);
  const sheetScope = `${scope}:${term}`;

  const detail = (subject: GradeSubject, selectedTerm: number | null) => {
    const entries = selectedTerm === null
      ? subject.avaliacoes.filter(a => Number.isFinite(a.nota))
      : periodAssessments(subject, selectedTerm);
    return <div className="space-y-3 py-2" data-testid="boletim-assessment-details">
      {locked ? <p className="text-sm text-muted-foreground">Consulta o estado do boletim para aceder às notas.</p>
        : !showGrades ? <p className="text-sm text-muted-foreground">Seleciona «Exibir notas» para consultar os detalhes.</p>
        : entries.length === 0 ? <p className="text-sm text-muted-foreground">Sem avaliações publicadas.</p>
        : <ul className="space-y-2">
          {entries.map((grade, index) => <li key={`${grade.trimestre}-${grade.nome}-${index}`}
            className="flex items-start justify-between gap-3 border-b border-border px-1 py-2 text-sm last:border-b-0">
            <span className="min-w-0">
              <span className="block break-words font-medium text-foreground">{grade.nome}</span>
              {selectedTerm === null && <span className="text-xs text-muted-foreground">{grade.trimestre}.º trimestre</span>}
            </span>
            <span className="shrink-0 font-semibold tabular-nums text-foreground" aria-label={`Nota ${formatPublishedGrade(grade.nota)}`}>
              {formatPublishedGrade(grade.nota)}
            </span>
          </li>)}
        </ul>}
      {!locked && showGrades && entries.length > 0 && !historicalRead && (
        <div className="flex flex-wrap gap-2">
          {onReapreciacao && <button type="button" onClick={() => onReapreciacao(subject)}
            className={`min-h-11 rounded-lg border border-border bg-card px-3 text-sm font-semibold text-foreground hover:bg-muted ${focus}`}>Pedir reapreciação</button>}
          {onMelhoria && <button type="button" onClick={() => onMelhoria(subject)}
            className={`min-h-11 rounded-lg border border-border bg-card px-3 text-sm font-semibold text-foreground hover:bg-muted ${focus}`}>Solicitar melhoria</button>}
        </div>
      )}
    </div>;
  };

  return <section aria-labelledby={`${prefix}-heading`} className="min-w-0 space-y-3" data-testid="aluno-boletim-grid">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 space-y-1">
        <h2 id={`${prefix}-heading`} className="text-lg font-semibold tracking-tight text-primary sm:text-xl">
          {mode === "grades" ? "Minhas notas" : "Boletim de notas"}
        </h2>
        <p className="text-sm text-muted-foreground">
          {yearLabel ? `${yearLabel} · ` : ""}
          {safeSubjects.length} disciplinas{locked ? " · Notas protegidas" : ""}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" onClick={() => setShowGrades(visible => !visible)} disabled={locked}
          aria-pressed={valuesVisible} aria-label={locked ? "Exibir notas indisponível até à liberação do boletim" : valuesVisible ? "Ocultar notas" : "Exibir notas"}
          className={`inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-border bg-card px-2.5 text-xs font-semibold sm:px-3 sm:text-sm text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60 ${focus}`}>
          {valuesVisible ? <EyeOff aria-hidden="true" className="h-4 w-4" /> : <Eye aria-hidden="true" className="h-4 w-4" />}
          <span>{valuesVisible ? "Ocultar" : "Exibir"}</span>
        </button>
        {officialAction ?? <button type="button" disabled={locked || downloading || !canDownloadOfficial} onClick={onDownload}
          aria-label={locked ? "Imprimir boletim indisponível até à liberação" : !canDownloadOfficial ? "Boletim oficial requer autorização de pagamento" : "Descarregar boletim em PDF para imprimir"}
          className={`inline-flex min-h-11 items-center gap-1.5 klasse-portal-cta rounded-xl px-2.5 text-xs font-semibold sm:px-3 sm:text-sm disabled:cursor-not-allowed disabled:opacity-60 ${focus}`}>
          {downloading ? <Loader2 aria-hidden="true" className="h-4 w-4 motion-safe:animate-spin" /> : <Download aria-hidden="true" className="h-4 w-4" />}
          {downloading ? "A preparar…" : "PDF"}
        </button>}
      </div>
    </div>

    {officialStatus ? <p role="status" className="text-xs text-muted-foreground">{officialStatus}</p> : locked && <p className="flex items-center gap-2 text-sm text-muted-foreground">
      <LockKeyhole aria-hidden="true" className="h-4 w-4 shrink-0" /> Notas protegidas. Consulta o estado do boletim.
    </p>}
    {actionError && <p role="alert" className="text-sm text-destructive">{actionError}</p>}
    {!locked && !hasPublishedAssessments && !hasFinals && <p className="text-sm text-muted-foreground">
      Ainda não há avaliações publicadas neste período.
    </p>}
    {!locked && !showGrades && <p role="status" className="text-sm text-muted-foreground">
      Notas ocultas no ecrã. O PDF não é alterado.
    </p>}
    {downloadError && <p role="alert" className="text-sm text-destructive">{downloadError}</p>}

    {loadingSubjects ? <div role="status" aria-live="polite" className="space-y-2">
      <span className="sr-only">A carregar a grelha das disciplinas</span>
      <div aria-hidden="true" className="h-12 rounded-lg bg-muted/70 motion-safe:animate-pulse" />
      <div aria-hidden="true" className="h-44 rounded-lg bg-muted/40 motion-safe:animate-pulse" />
    </div> : subjectsError ? <p role="alert" className="rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
      Não foi possível consultar as disciplinas deste ano letivo. {subjectsError}
    </p> : safeSubjects.length === 0 ? <div className="flex items-start gap-3 rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
      <FileText aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
      Ainda não há disciplinas associadas a esta matrícula. Contacta a secretaria se esperavas encontrá-las aqui.
    </div> : <>
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1" role="group" aria-label="Selecionar trimestre">
        {[1, 2, 3].map(p => <button type="button" key={p} onClick={() => { setTerm(p); setExpandedId(null); }}
          aria-pressed={term === p}
          className={`min-h-11 rounded-xl px-1.5 py-1.5 text-xs font-semibold sm:px-3 sm:text-sm ${term === p ? "bg-card text-primary shadow-sm" : "text-muted-foreground hover:text-foreground"} ${focus}`}>
          {p}.º trimestre
        </button>)}
      </div>
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <ul className="divide-y divide-border" aria-label="Classificações do trimestre">
          {quarterSubjects.map(subject => {
            const open=expandedId===subject.id;
            return <li key={subject.id}>
              <button type="button" onClick={()=>{setDetailTerm(term);setExpandedId(open?null:subject.id)}} aria-expanded={open} aria-haspopup="dialog" aria-label={`${open?"Fechar":"Ver"} detalhes de ${subject.nome}`} className={`flex min-h-14 w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/40 sm:px-4 ${focus}`}>
                <span className="min-w-0 flex-1 break-words text-sm font-semibold text-foreground">{subject.nome}{isSubjectOffered(subject,term)===null&&<span className="block text-xs font-normal text-muted-foreground">Período por confirmar</span>}</span>
                <span className="shrink-0 text-right"><TermValue subject={subject} term={term} locked={locked} showGrades={showGrades}/></span>
                <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground"/>
              </button>
            </li>;
          })}
        </ul>
        {quarterSubjects.length===0&&<p className="px-4 py-5 text-sm text-muted-foreground">Não há disciplinas configuradas para este trimestre.</p>}
      </div>
    </>}
    <PortalSheet key={sheetScope} open={sheetOpen} inline={Boolean(navigation)} onClose={() => setExpandedId(null)} title={sheetSubject?.nome ?? "Avaliações"} description="Avaliações e classificações" size="expanded">
      {sheetOpen && sheetSubject && <>
        <div role="group" aria-label="Trimestre da disciplina" className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1">
          {[1,2,3].map(p=><button key={p} type="button" aria-pressed={detailTerm===p} onClick={()=>setDetailTerm(p)} className={`min-h-11 rounded-xl text-xs font-semibold ${detailTerm===p?"bg-card text-primary shadow-sm":"text-muted-foreground"} ${focus}`}>{p}.º trimestre</button>)}
        </div>
        {isSubjectOffered(sheetSubject,detailTerm)===false?<p className="text-sm text-muted-foreground">Disciplina não lecionada neste período</p>:<>
          <div className="flex items-center justify-between rounded-xl border border-border bg-card p-3"><span className="text-sm font-medium">Classificação</span><TermValue subject={sheetSubject} term={detailTerm} locked={locked} showGrades={showGrades}/></div>
          {detail(sheetSubject,detailTerm)}
        </>}
      </>}
    </PortalSheet>
  </section>;
}
