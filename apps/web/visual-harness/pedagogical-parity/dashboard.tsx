import * as React from "react";
import PedagogicalDashboardPresentation from "../../src/components/layout/escola-admin/PedagogicalDashboardPresentation";
import EscolaAdminDashboardContent from "../../src/components/layout/escola-admin/EscolaAdminDashboardContent";
import AcademicDashboardMetrics from "../../src/components/layout/escola-admin/AcademicDashboardMetrics";
import {academicDashboardLinks} from "../../src/components/layout/escola-admin/academic-dashboard-actions";
import OperacoesPainelHub from "../../src/components/layout/operacoes/OperacoesPainelHub";
import {AcademicActionContext} from "../../src/components/layout/klasse/useAcademicActionSummary";
import type {EstadoVital,OperationalSnapshot} from "../../src/components/layout/escola-admin/dashboard.types";
const school="00000000-0000-4000-8000-000000000001",year="00000000-0000-4000-8000-000000000002",period="00000000-0000-4000-8000-000000000003";
const counts={escolaId:school,userId:"fixture",planos:3,reabertura:2,documentos:1,provas:1,fechos:0,academicAuthorized:true,examAuthorized:true};
const stats={turmas:22,alunos:564,professores:31,avaliacoes:240};
const estado:EstadoVital={escola_id:school,session_id:year,ano_ativo:2026,periodo_id:period,periodo_tipo:"TRIMESTRE",periodo_numero:1,hoje_bloqueado_pedagogico:false,evento_hoje_nome:"Conselho pedagógico",fase_operacional:"REGULAR"};
const snapshot:OperationalSnapshot={mensalidadesPendentes:11,mensalidadesInadimplentes:7,turmasPendentes:2,curriculoHorarioPendencias:0,setupBlockers:0,admissoesPendentes:0,matriculasPendentes:0,documentosEmProcessamento:1,turmasSemHorarioPublicado:1};
const setup={anoLetivoOk:true,periodosOk:true,avaliacaoOk:true,frequenciaOk:true,avaliacaoFrequenciaOk:true,curriculoOk:true,turmasOk:true,setupComplete:true};
export default function DashboardFixture({academicOnly}:{academicOnly:boolean}){
 return <AcademicActionContext.Provider value={{managed:true,school,userId:"fixture",scope:school,counts,denied:false,forbidden:false,loading:false,refresh:()=>{}}}>
  {academicOnly?<PedagogicalDashboardPresentation schoolId={school} scopedTimetable canManageTimetable description="Escola fictícia · Ano lectivo 2026" estado={estado} calendarHref="#calendario" gradeSchoolId={school}
   metrics={<AcademicDashboardMetrics counts={stats} links={{turmas:"#turmas",alunos:"#alunos",professores:"#professores",avaliacoes:"#notas"}} scope="fixture" scoped/>}
   links={academicDashboardLinks(school,()=>true).filter(link=>link.area==="horarios"||link.area==="provas")}
   activity={<OperacoesPainelHub escolaId={school} academicOnly dashboardLayout academicPanels={{aulas:true,planos:true,reabertura:true}} academicFocus={[{key:"turmas",label:"Turmas pendentes",count:2,description:"Turmas a validar",href:"#turmas"},{key:"documentos",label:"Documentos em fila",count:1,description:"Documentos académicos",href:"#documentos"}]}/>}/>
  :<EscolaAdminDashboardContent escolaId={school} escolaNome="Escola fictícia" mode="operacoes" academicYearId={year} anoLetivo="2026" stats={stats} academicCounts={stats} setupStatus={setup} operationalSnapshot={snapshot} estadoVital={estado}/>}
 </AcademicActionContext.Provider>;
}
