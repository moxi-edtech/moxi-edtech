"use client";

import Link from "next/link";
import {useEffect,useState} from "react";
import {
  AlertTriangle,
  Banknote,
  CalendarClock,
  ClipboardCheck,
  FileClock,
  Layers3,
  ShieldAlert,
  UserRoundSearch,
} from "lucide-react";
import SecaoLabel from "@/components/shared/SecaoLabel";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildPortalHref } from "@/lib/navigation";
import type { OperationalSnapshot } from "./dashboard.types";

export type AcademicFocusItem = {key:"provas"|"turmas"|"horarios"|"documentos"|"fechos"|"planos"|"reabertura";label:string;count:number|null;description:string;href:string};
type Props = {escolaId:string;snapshot:OperationalSnapshot;academicItems?:never} | {escolaId:string;snapshot?:never;academicItems:AcademicFocusItem[]};

type FocusCard = {
  key: string;
  label: string;
  value: number | null;
  description: string;
  href: string;
  cta: string;
  icon: React.ElementType;
  tone: string;
};

function FocusMetricCard({ card }: { card: FocusCard }) {
  const Icon = card.icon;
  const isZero = card.value === 0 || card.value === null;

  return (
    <Link
      href={card.href}
      title={card.description}
      className="flex flex-col justify-between rounded-xl border border-border bg-card p-3.5 transition hover:border-border hover:shadow-md"
    >
      <div className="flex min-w-0 items-center gap-2">
        <div className={`flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg ${card.tone}`}>
          <Icon className="h-4 w-4" />
        </div>
        <span className="truncate text-xs font-semibold text-foreground/80">{card.label}</span>
      </div>

      <div className="mt-3">
        <span className={`text-2xl font-black ${isZero ? "text-muted-foreground" : "text-foreground"}`}>
          {card.value ?? "—"}
        </span>
      </div>
    </Link>
  );
}

export default function OperationalFocusSection(props: Props) {
  if (props.academicItems) return <AcademicOperationalFocus escolaId={props.escolaId} items={props.academicItems}/>;
  return <GeneralOperationalFocus escolaId={props.escolaId} snapshot={props.snapshot}/>;
}
function AcademicOperationalFocus({escolaId,items}:{escolaId:string;items:AcademicFocusItem[]}){
    const hasSchedules=items.some(item=>item.key==="horarios");
    const [scheduleCount,setScheduleCount]=useState<number|null>(null);
    useEffect(()=>{
      setScheduleCount(null);
      if(!hasSchedules)return;
      const controller=new AbortController();
      fetch(`/api/escolas/${encodeURIComponent(escolaId)}/horarios/overview`,{cache:"no-store",signal:controller.signal})
      .then(async response=>{const body=await response.json();if(!response.ok||!body.ok||!Array.isArray(body.items)||body.items.some((row:{horario_status?:string})=>!["sem_horario","rascunho","publicado"].includes(row.horario_status??"")))return;
        if(!controller.signal.aborted)setScheduleCount(body.items.filter((row:{horario_status:string})=>row.horario_status!=="publicado").length);
      }).catch(()=>{});
      return()=>controller.abort();
    },[escolaId,hasSchedules]);
    const icons={provas:ClipboardCheck,turmas:Layers3,horarios:CalendarClock,documentos:FileClock,fechos:AlertTriangle,planos:ClipboardCheck,reabertura:FileClock};
    return <FocusGrid cards={items.map(item=>{const count=item.key==="horarios"?scheduleCount:item.count;return {key:item.key,label:item.label,value:count,description:item.description,href:item.href,cta:"Consultar",icon:icons[item.key],tone:count===null?"bg-muted text-muted-foreground":count>0?"bg-amber/15 text-amber-600":"bg-emerald/10 text-emerald"};})}/>;
}
function GeneralOperationalFocus({ escolaId, snapshot }: {escolaId:string;snapshot:OperationalSnapshot}) {
  const { escolaSlug } = useEscolaId();
  const escolaParam = escolaSlug || escolaId;
  const horarioQuadroHref = snapshot.primeiraTurmaSemHorarioPublicadoId
    ? buildPortalHref(escolaParam, `/operacoes/horarios/quadro?turmaId=${snapshot.primeiraTurmaSemHorarioPublicadoId}`)
    : buildPortalHref(escolaParam, "/operacoes/horarios/quadro");

  const cards: FocusCard[] = [
    {
      key: "pendentes",
      label: snapshot.mensalidadesCompetencia
        ? `Cobranças Pendentes (${snapshot.mensalidadesCompetencia})`
        : "Cobranças Pendentes",
      value: snapshot.mensalidadesStatusDisponivel === false ? null : snapshot.mensalidadesPendentes,
      description: snapshot.mensalidadesCompetencia
        ? "Mensalidades em aberto na competência operacional seleccionada."
        : "Propinas não vencidas, no ano lectivo activo.",
      href: buildPortalHref(escolaParam, "/operacoes/turmas-alunos"),
      cta: "Ver mensalidades",
      icon: Banknote,
      tone: "bg-emerald/10 text-emerald",
    },
    {
      key: "admissoes",
      label: "Admissões Pendentes",
      value: snapshot.admissoesPendentes,
      description: "Candidaturas que ainda precisam de análise, aprovação ou fecho de conversão.",
      href: buildPortalHref(escolaParam, "/operacoes/admissoes"),
      cta: "Abrir admissões",
      icon: UserRoundSearch,
      tone: "bg-emerald/10 text-emerald",
    },
    {
      key: "matriculas",
      label: "Matrículas Pendentes",
      value: snapshot.matriculasPendentes,
      description: "Registos ainda em rascunho ou pendentes antes de entrar na rotina normal.",
      href: buildPortalHref(escolaParam, "/operacoes/matriculas"),
      cta: "Tratar matrículas",
      icon: ClipboardCheck,
      tone: "bg-emerald/10 text-emerald",
    },
    {
      key: "documentos",
      label: "Documentos em Fila",
      value: snapshot.documentosEmProcessamento,
      description: "Lotes de pautas, boletins ou certificados ainda em processamento.",
      href: buildPortalHref(escolaParam, "/operacoes/documentos-oficiais"),
      cta: "Ver documentos",
      icon: FileClock,
      tone: "bg-emerald/10 text-emerald",
    },
    {
      key: "inadimplencia",
      label: "Em Atraso",
      value: snapshot.mensalidadesStatusDisponivel === false ? null : snapshot.mensalidadesInadimplentes,
      description: "Casos que já exigem contacto activo ou negociação com o encarregado.",
      href: buildPortalHref(escolaParam, "/operacoes/turmas-alunos"),
      cta: "Ver carteira",
      icon: ShieldAlert,
      tone: "bg-amber/15 text-amber-600",
    },
    {
      key: "turmas",
      label: "Turmas Pendentes",
      value: snapshot.turmasPendentes,
      description: "Turmas que ainda precisam de validação para liberar a rotina académica.",
      href: buildPortalHref(escolaParam, "/operacoes/turmas"),
      cta: "Revisar turmas",
      icon: Layers3,
      tone: "bg-emerald/10 text-emerald",
    },
    {
      key: "horarios",
      label: "Sem Horário Publicado",
      value: snapshot.turmasSemHorarioPublicado,
      description: "Turmas activas ainda sem versão publicada do quadro oficial de horários.",
      href: horarioQuadroHref,
      cta: "Publicar quadro",
      icon: CalendarClock,
      tone: "bg-amber/15 text-amber-600",
    },
    {
      key: "setup",
      label: "Bloqueios de Setup",
      value: snapshot.setupBlockers + snapshot.curriculoHorarioPendencias,
      description: "Pendências estruturais que ainda geram atrito no arranque do ano.",
      href: buildPortalHref(escolaParam, "/operacoes/configuracoes"),
      cta: "Finalizar setup",
      icon: AlertTriangle,
      tone: "bg-amber/15 text-amber-600",
    },
  ];

  return <FocusGrid cards={cards}/>;
}
function FocusGrid({cards}:{cards:FocusCard[]}) {
  return (
    // Vive dentro do modal "Fila operacional", por isso não repete título próprio.
    <section className="space-y-3">
      <SecaoLabel>Foco da operação</SecaoLabel>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {!cards.length && <p className="text-sm text-muted-foreground">Nenhuma pendência disponível.</p>}
        {cards.map((card) => (
          <FocusMetricCard key={card.key} card={card} />
        ))}
      </div>
    </section>
  );
}
