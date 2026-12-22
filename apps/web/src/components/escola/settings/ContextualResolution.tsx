"use client";
import dynamic from "next/dynamic";
import { useState,type MutableRefObject } from "react";
import { academicResolutionStep, type ResolutionKind } from "@/lib/setupContextualResolution";
import type { SetupResolutionSnapshot } from "@/lib/setupStateContract";
import type { BankingData } from "@/app/escola/[id]/(portal)/admin/configuracoes/identidade/BankingDataForm";
import { AssistLoading } from "@/components/assist/AssistExperience";
const loading = () => <AssistLoading message="A preparar…" />;
const CouncilMinutes = dynamic(() => import("@/components/academico/CouncilMinutesPanel"), { loading });
const AssessmentRealization = dynamic(() => import("@/components/academico/AssessmentRealizationPanel"), { loading });
const Timetables = dynamic(() => import("@/components/escola/horarios/PendingTimetableResolution"), { loading });
const Teachers = dynamic(() => import("@/components/professores/PendingTeacherResolution"), { loading });
const FinancialStart = dynamic(() => import("@/components/financeiro/PendingFinancialStartResolution"), { loading });
const Prices = dynamic(() => import("@/components/financeiro/PendingPriceResolution"), { loading });
const Evaluation = dynamic(() => import("@/app/escola/[id]/(portal)/admin/configuracoes/avaliacao/AvaliacaoUnificadaClient"), { loading });
const Banking = dynamic(() => import("@/app/escola/[id]/(portal)/admin/configuracoes/identidade/BankingDataForm"), { loading });
const Calendar = dynamic(() => import("@/components/escola/settings/PendingCalendarResolution"), { loading });
const Curriculum = dynamic(() => import("@/components/escola/settings/PendingCurriculumResolution"), { loading });
const Academic = dynamic(() => import("@/components/escola/onboarding/AcademicSetupWizard"), { loading });
// Painel Terminaram/Faltam da #810, reutilizado como resolvedor no lugar:
// consultar notas dentro do painel, sem mudar de contexto.
const GradeLaunch = dynamic(() => import("@/components/layout/operacoes/GradeProgressCard").then(m => m.GradeProgressPanel), { loading });

function BankingResolution({ escolaId, onSaved }: { escolaId: string; onSaved: () => void }) {
  const [data,setData] = useState<BankingData>({banco:"",titular_conta:"",iban:"",numero_conta:"",kwik_chave:""});
  return <Banking escolaParam={escolaId} data={data} onChange={setData} onSaved={onSaved} compact />;
}
export function ContextualResolution({ kind, code, escolaId, year, expectedCount, snapshot, onSaved, onComplete, onRefresh, closeGuardRef }:  { kind: ResolutionKind; code?: string; escolaId: string; year?: number | null; expectedCount?: number | null; snapshot?: SetupResolutionSnapshot; onSaved: () => void; onComplete: () => void;onRefresh?:()=>void;closeGuardRef?:MutableRefObject<(()=>boolean)|null> }) {
  switch (kind) {
    case "grades-launch": return <GradeLaunch key={escolaId} escolaId={escolaId} />;
    case "council-minutes": return <CouncilMinutes escolaId={escolaId} yearId={snapshot?.session_id} closeGuardRef={closeGuardRef}/>;
    case "assessment-realization": return <AssessmentRealization escolaId={escolaId} sessionId={snapshot?.session_id} onSaved={onComplete}/>;
    case "timetables": return <Timetables escolaId={escolaId} snapshot={snapshot} code={code} closeGuardRef={closeGuardRef} onComplete={onComplete}/>;
    case "teachers": return <Teachers escolaId={escolaId} snapshot={snapshot} code={code} onSaved={onComplete} closeGuardRef={closeGuardRef}/>;
    case "financial-start": return <FinancialStart escolaId={escolaId} snapshot={snapshot} expectedCount={expectedCount} onSaved={onComplete}/>;
    case "prices": return <Prices key={escolaId} escolaId={escolaId} reason={code === "FINANCE_ZERO_PRICE_REVIEW" ? "gratuidade" : "preco"} year={year} snapshot={snapshot} expectedCount={expectedCount} onSaved={onComplete} onRefresh={onRefresh??onComplete} closeGuardRef={closeGuardRef} />;
    case "banking": return <BankingResolution key={escolaId} escolaId={escolaId} onSaved={onComplete} />;
    case "evaluation": return <Evaluation key={escolaId} escolaId={escolaId} contextual onSaved={onSaved} />;
    case "calendar": if (year == null) return <p className="text-sm">Ano lectivo por preparar pela equipa KLASSE.</p>; return <Calendar escolaId={escolaId} snapshot={snapshot} onSaved={onComplete} />;
    case "curriculum": return <Curriculum escolaId={escolaId} snapshot={snapshot} onSaved={onComplete} closeGuardRef={closeGuardRef} />;
    case "academic": return <Academic key={escolaId} escolaId={escolaId} initialStep={academicResolutionStep(code)} onComplete={onComplete} />;
  }
}
