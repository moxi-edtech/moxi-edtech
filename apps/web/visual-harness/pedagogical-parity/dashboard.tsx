import * as React from "react";
import PedagogicalDashboardPresentation from "../../src/components/layout/escola-admin/PedagogicalDashboardPresentation";
import AcademicDashboardMetrics from "../../src/components/layout/escola-admin/AcademicDashboardMetrics";
import {academicDashboardLinks} from "../../src/components/layout/escola-admin/academic-dashboard-actions";
import OperacoesPainelHub from "../../src/components/layout/operacoes/OperacoesPainelHub";
import {AcademicActionContext} from "../../src/components/layout/klasse/useAcademicActionSummary";
const school="00000000-0000-4000-8000-000000000001";
const counts={escolaId:school,userId:"fixture",planos:3,reabertura:2,documentos:1,provas:1,fechos:0,academicAuthorized:true,examAuthorized:true};
export default function DashboardFixture({academicOnly}:{academicOnly:boolean}){
 return <AcademicActionContext.Provider value={{managed:true,school,userId:"fixture",scope:school,counts,denied:false,forbidden:false,loading:false,refresh:()=>{}}}>
  <PedagogicalDashboardPresentation schoolId={school} scopedTimetable={academicOnly} canManageTimetable description="Escola fictícia · Ano lectivo 2026" estado={null}
   metrics={<AcademicDashboardMetrics counts={{turmas:22,alunos:564,professores:31,avaliacoes:240}} links={{turmas:"#turmas",alunos:"#alunos",professores:"#professores",avaliacoes:"#notas"}} scope="fixture" scoped={academicOnly}/>}
   links={academicDashboardLinks(school,academicOnly?()=>true:undefined)}
   activity={<OperacoesPainelHub escolaId={school} academicOnly dashboardLayout/>}/>
 </AcademicActionContext.Provider>;
}
