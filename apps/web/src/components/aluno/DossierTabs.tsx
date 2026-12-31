"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { BookOpen, FileText, Users, Wallet, ArrowUpDown, CalendarCheck, ClipboardCheck } from "lucide-react";
import type { AlunoNormalizado } from "@/lib/aluno/types";

type DossierTab = "perfil" | "matricula" | "financeiro" | "historico" | "historico_transitado" | "documentos" | "frequencia" | "notas";
type TabItem = { id: DossierTab; label: string; icon: React.ReactNode; badge?: number | null };

export function DossierTabs({
  aluno,
  workspace = false,
  pedagogical = false,
  privateProjection = false,
  slotPerfil,
  slotMatricula,
  slotFinanceiro,
  slotHistorico,
  slotHistoricoTransitado,
  slotDocumentos,
  slotFrequencia,
  slotNotas,
}: {
  aluno: AlunoNormalizado;
  workspace?: boolean;
  pedagogical?: boolean;
  privateProjection?: boolean;
  slotPerfil: React.ReactNode;
  slotMatricula: React.ReactNode;
  slotFinanceiro: React.ReactNode;
  slotHistorico: React.ReactNode;
  slotHistoricoTransitado: React.ReactNode;
  slotDocumentos: React.ReactNode;
  slotFrequencia?: React.ReactNode;
  slotNotas?: React.ReactNode;
}) {
  const searchParams = useSearchParams();
  const requestedTab = searchParams?.get("tab");
  const initialTab: DossierTab = requestedTab === "notas" && slotNotas ? "notas" : (!pedagogical || (requestedTab === "matricula" && Boolean(slotMatricula)) || requestedTab === "historico" || requestedTab === "historico_transitado") && (requestedTab === "matricula" || requestedTab === "financeiro" || requestedTab === "historico" || requestedTab === "historico_transitado" || requestedTab === "documentos")
    ? requestedTab
    : "perfil";
  const [active, setActive] = useState<DossierTab>(initialTab);
  const slots = {
    perfil: slotPerfil,
    matricula: slotMatricula,
    financeiro: slotFinanceiro,
    historico: slotHistorico,
    historico_transitado: slotHistoricoTransitado,
    documentos: slotDocumentos,
    frequencia: slotFrequencia,
    notas: slotNotas,
  };
  const tabs: TabItem[] = [
    { id: "perfil", label: pedagogical ? "Perfil académico" : workspace ? "Dados pessoais" : "Perfil", icon: <Users size={13} /> },
    { id: "matricula", label: "Matrícula", icon: <ArrowUpDown size={13} /> },
    { id: "financeiro", label: "Financeiro", icon: <Wallet size={13} />, badge: aluno.financeiro.mensalidades_atrasadas.length || null },
    ...(slotNotas ? [{id:"notas" as const,label:"Notas e resultados",icon:<ClipboardCheck size={13}/>}]:[]),
    { id: "historico", label: "Histórico", icon: <BookOpen size={13} /> },
    { id: "historico_transitado", label: "Histórico Transitado", icon: <BookOpen size={13} /> },
    { id: "documentos", label: "Documentos", icon: <FileText size={13} /> },
    ...(slotFrequencia ? [{id:"frequencia" as const,label:"Frequência",icon:<CalendarCheck size={13}/>}]:[]),
  ] as const;

  const visibleTabs=tabs.filter(tab=>!pedagogical||(tab.id==="matricula"&&Boolean(slotMatricula))||["perfil","historico","historico_transitado","frequencia","notas"].includes(tab.id)).filter(tab=>!privateProjection||tab.id!=="historico_transitado");
  const visibleActive=visibleTabs.some(tab=>tab.id===active)?active:"perfil";

  return (
    <div className={workspace ? "min-w-0 overflow-hidden rounded-xl border border-border bg-card" : "bg-card rounded-2xl border border-border shadow-sm overflow-hidden"}>
      <div className="overflow-x-auto border-b border-border bg-muted/50 px-3 pt-2 sm:px-5 sm:pt-4 -mb-px">
        <div className="flex min-w-max gap-1">
        {visibleTabs.map((tab) => {
          const isActive = visibleActive === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActive(tab.id)}
              className={`relative flex items-center gap-2 px-4 py-3 text-sm border-b-2 ${
                isActive
                  ? "border-klasse-gold text-foreground font-semibold"
                  : "border-transparent text-muted-foreground font-medium hover:text-foreground"
              }`}
            >
              {tab.icon}
              {tab.label}
              {tab.badge ? (
                <span className="absolute -top-1 right-2 flex h-4 w-4 items-center justify-center rounded-full bg-rose-500 text-[9px] font-bold text-white">
                  {tab.badge}
                </span>
              ) : null}
            </button>
          );
        })}
        </div>
      </div>
      <div className={workspace ? "min-w-0 p-3 sm:p-5" : "p-6"}>{slots[visibleActive]}</div>
    </div>
  );
}
