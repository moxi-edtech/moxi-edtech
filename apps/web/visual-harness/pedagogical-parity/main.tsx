import {SchedulerBoard} from "@/components/escola/horarios/SchedulerBoard";
import React,{Suspense,useState} from "react";import{createRoot}from"react-dom/client";
import {FeedbackProvider} from "../../src/components/feedback/FeedbackSystem.tsx";
import {ProfCard,ProfDetailDrawer} from "../../src/components/professores/TeacherDirectoryPresentation.tsx";
import "../../src/app/globals.css";
const modules={
// As entradas do quadro de horários: todas abrem o mesmo montador.
quadro:React.lazy(()=>import("../../src/app/escola/[id]/(portal)/horarios/quadro/page.tsx")),
"horario-secretaria":React.lazy(()=>import("../../src/components/secretaria/TurmaHorarioModal.tsx")),
"horarios-pendentes":React.lazy(()=>import("../../src/components/escola/horarios/PendingTimetableResolution.tsx")),
dashboard:React.lazy(()=>import("./dashboard.tsx")),
docencia:React.lazy(()=>import("../../src/components/secretaria/TurmaAtribuirProfessoresModal.tsx")),
curriculo:React.lazy(()=>import("../../src/components/escola/settings/CurriculumConfigurationWorkspace.tsx")),
turmas:React.lazy(()=>import("../../src/components/institutional-access/DirectorTeacherAssignmentWorkspace.tsx")),
frequencia:React.lazy(()=>import("../../src/components/secretaria/AttendancePeriodClosure.tsx").then(m=>({default:m.AttendanceWorkspace}))),
planos:React.lazy(()=>import("../../src/components/layout/operacoes/PlanosAulaReviewPanel.tsx")),
fechos:React.lazy(()=>import("../../src/components/academico/AcademicClosingWorkspace.tsx")),
relatorios:React.lazy(()=>import("../../src/app/secretaria/(portal-secretaria)/relatorios/mapa-aproveitamento/ui.tsx")),
documentos:React.lazy(()=>import("../../src/components/secretaria/DocumentosOficiaisBatchClient.tsx")),
avaliacao:React.lazy(()=>import("../../src/app/escola/[id]/(portal)/admin/configuracoes/avaliacao/AvaliacaoUnificadaClient.tsx")),
calendario:React.lazy(()=>import("../../src/components/academico/CalendarioAvaliacoesClient.tsx")),
provas:React.lazy(()=>import("../../src/components/provas/ProvasWorkspace.tsx"))
};
const id="00000000-0000-4000-8000-000000000001",year="00000000-0000-4000-8000-000000000002",period="00000000-0000-4000-8000-000000000003",grade="00000000-0000-4000-8000-000000000004",course="00000000-0000-4000-8000-000000000005",teacher="00000000-0000-4000-8000-000000000006";
const qs=new URLSearchParams(location.search),academic=qs.get("role")!=="admin",readOnly=qs.get("readonly")==="1",log:string[]=[];let fail=false,closed=false,reviewed=false,assigned=true,failedOnce=false,adoptedLegacy=qs.get("joint")==="legacy"&&sessionStorage.getItem("qa789-adopted-legacy")==="true";
const periods=[{id:period,numero:1,tipo:"TRIMESTRE",data_inicio:"2026-01-01",data_fim:"2026-12-31",trava_notas_em:null}];
const teachers=[{user_id:teacher,professor_id:teacher,nome:"Ana Fictícia",nome_completo:"Ana Fictícia",email:"PRIVATE-EMAIL",habilitacoes:"Licenciatura",area_formacao:"Matemática",last_login:null,carga_horaria_maxima:20,carga_horaria_real:8,carga_lectiva_limite_minutos:null,turnos_disponiveis:["Manhã"],numero_bi:"PRIVATE-BI",carga_contratual_minutos:2400}];
const subjects=[{id:grade,curso_matriz_id:grade,disciplina:{id:grade,nome:"Matemática"},curriculo_status:"published",professor:{id:teacher,nome:"Ana Fictícia"},meta:{carga_horaria_semanal:4}}];
const turmas=[{id:id,nome:"10.ª A",codigo:"10-A",turma_codigo:"10-A",curso_id:course,classe_id:grade,turno:"M",pendencias:0,total_alunos:25,alunos_count:25,curso_nome:"Ciências"}];
const conjuntaPeer={id:"00000000-0000-4000-8000-000000000007",nome:"10.ª B · Humanas",curso_id:"00000000-0000-4000-8000-000000000008",classe_id:grade,turno:"M"};
// joint=varias: cursos diferentes do mesmo ano com a disciplina em comum.
const cursos=[{...conjuntaPeer,nome:"10.ª B",curso_nome:"Ciências Humanas"},{...conjuntaPeer,id:"00000000-0000-4000-8000-000000000010",nome:"10.ª C",curso_nome:"Ciências Económicas"},{...conjuntaPeer,id:"00000000-0000-4000-8000-000000000011",nome:"10.ª D",curso_nome:"Artes Visuais"}];
// A actualização real recarrega a rota: o estado fictício tem de sobreviver.
const varias=JSON.parse(sessionStorage.getItem("varias")??"null")??{juntas:[],sala:course,pedidos:[]};const juntas:string[]=varias.juntas;let salaConjunta:string=varias.sala;
const incompatiblePeer={id:"00000000-0000-4000-8000-000000000009",nome:"12.ª B · Humanas",curso_id:conjuntaPeer.curso_id,classe_id:"another-grade",turno:"M"};
const courseData=[{id:course,nome:"Ciências",codigo:"CIE",tipo:"geral",ativo:true}];
window.fetch=async(input:any,init?:RequestInit)=>{const u=new URL(String(input),location.origin),p=u.pathname,m=init?.method??"GET";log.push(m+" "+p+" "+(init?.body??"")+" "+(new Headers(init?.headers).get("Idempotency-Key")??""));if(qs.get("joint")==="legacy"){
 const trace=JSON.parse(sessionStorage.getItem("qa789-legacy-requests")??"[]");
 trace.push({method:m,path:p});sessionStorage.setItem("qa789-legacy-requests",JSON.stringify(trace));
}window.dispatchEvent(new Event("requests"));await new Promise(r=>setTimeout(r,30));
 const respond=(body:any,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json"}});
 // joint=rascunho: 10.ª A e B nunca publicadas; C publicada, com a aula noutra hora.
 if(qs.get("joint")==="rascunho"){
  const estado=JSON.parse(sessionStorage.getItem("rascunho")??"null")??{juntas:[],sala:course,publicado:false,pedidos:[]};
  const guardar=()=>sessionStorage.setItem("rascunho",JSON.stringify(estado)),rev=(t:string)=>(estado.publicado?"c":estado.juntas.length?"b":"a").repeat(31)+t.slice(-1);
  if(m!=="GET"){estado.pedidos.push([p.split("/").pop(),JSON.parse(String(init?.body))]);guardar();}
  if(p.endsWith("/salas")&&m==="POST")return respond({ok:true,item:{id:"00000000-0000-4000-8000-000000000012",nome:JSON.parse(String(init?.body)).nome}});
  const porGravar=!!sessionStorage.getItem("horario-novo")&&!estado.gravado;
  if(p.endsWith("/horarios/quadro")&&m==="POST"){estado.gravado=true;guardar();return respond({ok:true,data:{revision:rev(id),official_id:null,draft_id:id,items:JSON.parse(String(init?.body)).items}});}
  if(p.endsWith("/aulas-partilhadas")&&u.searchParams.get("acao")==="rascunho"&&sessionStorage.getItem("leitura-falha"))return respond({ok:false,error:"Não foi possível consultar as turmas juntas."},500);
  if(p.endsWith("/aulas-partilhadas")&&u.searchParams.get("acao")==="rascunho"){
   // O leitor real devolve sempre a revisão da turma pedida, mesmo se ainda
   // não está junta. Nas turmas ligadas, as ligações são relativas à pedida.
   const turma=u.searchParams.get("turma_id")!,grupo=[id,...estado.juntas] as string[];
   const membros=grupo.includes(turma)&&!estado.publicado?grupo:[turma];
   const pares=membros.filter(t=>t!==turma);
   return respond({ok:true,data:{links:pares.map(t=>({slot_id:period,disciplina_id:grade,professor_id:teacher,sala_id:estado.sala,ancora_id:id,turma_id:t,grupo:false})),
    publicar:estado.publicado?[]:membros.map(t=>({turma_id:t,revision:rev(t),completo:t===turma,disciplinas:[{id:grade,nome:"Matemática"}]})),revisoes:Object.fromEntries(membros.map(t=>[t,rev(t)]))}});
  }
  if(p.endsWith("/aulas-partilhadas")&&m==="POST"){
   const body=JSON.parse(String(init?.body));
   if(body.acao==="rascunho_juntar"){estado.juntas.push(...body.turmas.map((t:any)=>t.turma_id));estado.sala=body.sala_id;}
   else if(body.acao==="rascunho_separar")estado.juntas=[];else estado.publicado=true;
   guardar();return respond({ok:true,data:{turmas:[id,...estado.juntas].map(t=>({turma_id:t,revision:rev(t),official_id:estado.publicado?t:null,draft_id:estado.publicado?null:t}))}});
  }
  if(p.endsWith("/horarios/overview")&&sessionStorage.getItem("nomes-lentos"))await new Promise(done=>setTimeout(done,1500));
  if(p.endsWith("/horarios/overview"))return respond({ok:true,year:{id:year},items:[...turmas,...cursos].map(t=>({...t,horario_status:"rascunho"})),permissions:{assign:true,replace:true,canEdit:true,canManageCurriculum:true}});
  if(p.endsWith("/horarios/quadro")&&m==="GET"&&u.searchParams.get("turma_id")===id&&sessionStorage.getItem("quadro-falha")&&estado.juntas.length)return respond({ok:false,error:"Quadro indisponível."},500);
  if(p.endsWith("/horarios/quadro")&&m==="GET"){
   const turma=u.searchParams.get("turma_id")!,docente=turma===cursos[2].id?id:teacher,junta=estado.juntas.includes(turma),noutra=turma===cursos[1].id&&!junta;
   return respond({ok:true,data:{revision:rev(turma),school_id:id,actor_id:teacher,turno_turma:"matinal",official_id:estado.publicado||turma===cursos[1].id?turma:null,draft_id:estado.publicado||noutra||porGravar&&turma===id?null:turma,
    items:porGravar&&turma===id?[]:[{slot_id:noutra?course:period,disciplina_id:grade,professor_id:docente,sala_id:estado.juntas.length?estado.sala:course,aula_conjunta_turma_id:junta?id:null}],
    joint_candidates:estado.publicado&&turma===id?estado.juntas.map((j:string)=>({slot_id:period,disciplina_id:grade,professor_id:teacher,sala_id:estado.sala,turma_id:j,turma_nome:cursos.find(c=>c.id===j)!.nome,joint_with_current:true})):[],
    slots:[{id:period,dia_semana:1,inicio:"08:00",fim:"08:45",turno_id:"matinal"},{id:course,dia_semana:3,inicio:"08:00",fim:"08:45",turno_id:"matinal"}],
    subjects:[{id:grade,curso_matriz_id:grade,nome:"Matemática",professor_id:docente,professor:"Ana Fictícia",carga:1}],rooms:[{id:course,nome:"Sala 1"},{id:period,nome:"Auditório"},...(estado.sala===course?[]:[{id:estado.sala,nome:"Pavilhão B"}])]}});
  }
 }
 // joint=outro-turno: turma da manhã; a escola tem tarde, mas ninguém preparou nada para a turma.
 else if(qs.get("joint")==="outro-turno"){
  const estado=JSON.parse(sessionStorage.getItem("outro")??"null")??{criados:[],items:[{slot_id:"m1a",disciplina_id:grade,professor_id:teacher,sala_id:course}],rev:1,pedidos:[]};
  const guardar=()=>sessionStorage.setItem("outro",JSON.stringify(estado));
  const horas=[["a","08:00","08:45","matinal"],["b","08:45","09:30","matinal"],["c","13:00","13:45","tarde"],["d","13:45","14:30","tarde"]].slice(0,qs.has("sem-tarde")?2:4);
  const tempos=[1,2,3,4,5].flatMap(dia=>horas.map(([ordem,inicio,fim,turno_id],i)=>({id:turno_id[0]+dia+ordem,dia_semana:dia,ordem:i%2+1,inicio,fim,turno_id,is_intervalo:false})));
  if(qs.has("intervalo"))for(const dia of [1,2,3,4,5])tempos.push({id:"m"+dia+"i",dia_semana:dia,ordem:3,inicio:"09:30",fim:dia===5?"09:45":"09:50",turno_id:"matinal",is_intervalo:true});
  const dados=()=>({revision:String(estado.rev).padStart(32,"0"),school_id:id,actor_id:teacher,turno_turma:"matinal",official_id:null,draft_id:id,source_id:id,items:estado.items,joint_candidates:[],
   slots:[...tempos.filter(t=>t.turno_id==="matinal"),...estado.criados],subjects:[{id:grade,curso_matriz_id:grade,nome:"Matemática",professor_id:teacher,professor:"Ana Fictícia",carga:4},{id:period,curso_matriz_id:period,nome:"Educação Física",professor_id:id,professor:"Berta Fictícia",carga:2}],rooms:[{id:course,nome:"Sala 1"}]});
  if(p.endsWith("/horarios/slots"))return respond({ok:true,items:tempos,total:tempos.length});
  if(p.endsWith("/horarios/tempos-especiais")){
   const b=JSON.parse(String(init?.body));estado.pedidos.push(b);guardar();
   if(qs.get("falha"))return respond({ok:false,error:"O quadro está a ser alterado. Tente novamente."},409);
   const novo={id:["novo",b.day,b.start,b.subjectId].join("-"),dia_semana:b.day,inicio:b.start+":00",fim:b.end+":00",turno_id:b.shift,disciplina_excepcional_id:b.subjectId};
   if(!estado.criados.some((c:any)=>c.id===novo.id))estado.criados.push(novo);guardar();
   return respond({ok:true,item:{...novo,slot_id:novo.id}});
  }
  if(p.endsWith("/horarios/quadro")){if(m!=="GET"){estado.items=JSON.parse(String(init?.body)).items;estado.rev++;guardar();}return respond({ok:true,data:dados()});}
 }
 // Os outros cenários são de uma escola sem a gravação em rascunho.
 if(qs.get("joint")!=="rascunho"&&p.endsWith("/aulas-partilhadas")&&u.searchParams.get("acao")==="rascunho")return respond({ok:false,code:"SHARED_LESSON_UNAVAILABLE"},503);
 if(qs.get("joint")==="varias"){
  if(m!=="GET"){varias.pedidos.push([p.split("/").pop(),JSON.parse(String(init?.body))]);sessionStorage.setItem("varias",JSON.stringify(varias));}
  const membros=()=>[id,...juntas].map(turma_id=>({turma_id,revision:"b".repeat(32),official_id:turma_id,anchor:turma_id===id,left_at:null}));
  if(p.endsWith("/salas")&&m==="POST")return respond({ok:true,item:{id:"00000000-0000-4000-8000-000000000012",nome:JSON.parse(String(init?.body)).nome}});
  if(p.endsWith("/aulas-partilhadas")&&m==="GET")return respond({ok:true,data:{group:juntas.length?{group_id:grade,primary_turma_id:id,secondary_turma_id:juntas[0],subject_id:grade,room_id:salaConjunta,professor_id:teacher,
   valid_from:new Date().toISOString(),valid_until:null,slots:[id,...juntas].map(turma_id=>({turma_id,slot_id:period,occurrence_no:1,day:1,start:"08:00",end:"08:45"})),members:membros(),separation_pending:false}:null}});
  if(p.endsWith("/aulas-partilhadas")&&m==="POST"){
   const body=JSON.parse(String(init?.body));
   if(body.acao==="join")juntas.push(body.turma_par_id);else varias.sala=salaConjunta=body.sala_id;
   sessionStorage.setItem("varias",JSON.stringify(varias));
   return respond({ok:true,data:{group_id:grade,action:body.acao,valid_from:new Date().toISOString(),valid_until:null,members:membros(),primary_revision:"b".repeat(32),secondary_revision:"b".repeat(32),primary_official_id:id,secondary_official_id:body.turma_par_id}});
  }
  if(p.endsWith("/horarios/overview"))return respond({ok:true,year:{id:year},items:[...turmas,...cursos].map(t=>({...t,horario_status:"publicado"})),permissions:{assign:true,replace:true,canEdit:true,canManageCurriculum:true}});
  if(p.endsWith("/horarios/quadro")&&m==="GET"){
   const turma=u.searchParams.get("turma_id")!,docente=turma===cursos[2].id?id:teacher;
   return respond({ok:true,data:{revision:"a".repeat(32),school_id:id,actor_id:teacher,turno_turma:"matinal",official_id:turma,draft_id:null,
    items:[{slot_id:period,disciplina_id:grade,professor_id:docente,sala_id:juntas.length?salaConjunta:course,aula_conjunta_turma_id:juntas.includes(turma)?id:null}],
    joint_candidates:turma===id?juntas.map(j=>({slot_id:period,disciplina_id:grade,professor_id:teacher,sala_id:salaConjunta,turma_id:j,turma_nome:cursos.find(c=>c.id===j)!.nome,joint_with_current:true})):[],
    slots:[{id:period,dia_semana:1,inicio:"08:00",fim:"08:45",turno_id:"matinal"}],
    subjects:[{id:grade,curso_matriz_id:grade,nome:"Matemática",professor_id:docente,professor:"Ana Fictícia",carga:1}],rooms:[{id:course,nome:"Sala 1"},{id:period,nome:"Auditório"},...(salaConjunta===course?[]:[{id:salaConjunta,nome:"Pavilhão B"}])]}});
  }
 }
 if(fail||(qs.get("failure")==="write"&&m!=="GET")||(qs.get("failure")==="once"&&m!=="GET"&&!failedOnce&&(failedOnce=true)))return respond({ok:false,error:"503 fictício: operação não confirmada."},503);
 if(m==="POST"&&p.endsWith("/horarios/aulas-partilhadas")&&qs.get("joint")==="legacy"){
  const body=JSON.parse(String(init?.body??"{}"));
  if(body.acao!=="adopt_legacy"||body.confirmation!=="c".repeat(32)||body.expected_school_id!==id||
    body.expected_actor_id!==teacher||body.turma_origem_id!==id||body.turma_par_id!==conjuntaPeer.id)
    return respond({ok:false,error:"Confirmação errada na fixture"},409);
  adoptedLegacy=true;sessionStorage.setItem("qa789-adopted-legacy","true");return respond({ok:true,data:{action:"adopt_legacy",group_id:grade}});
 }
 if(m!=="GET"){if(!["fechar-periodo","carga-lectiva","planos-aula","avaliacao-frequencia","atomic-edit","disciplinas","docencia-turma","trocar-atribuicao","atribuir-professor","atribuicoes-em-massa","generate","lote"].some(s=>p.endsWith(s))&&!p.endsWith("/turmas/"+id)&&!p.endsWith("/fechamento-academico")&&!p.endsWith("/calendario-avaliacoes")&&!p.includes("/disciplinas/"))return respond({ok:false,error:"Escritor sem contrato na fixture: "+p},503);if(m==="DELETE"&&p.includes("/disciplinas/"))assigned=false;if(p.endsWith("atribuir-professor"))assigned=true;if(p.endsWith("fechar-periodo"))closed=true;if(p.endsWith("planos-aula"))reviewed=true;return respond({ok:true,item:{unidade:"tempos",limite:24,tempos_atribuidos:8,minutos_atribuidos:360},data:{turmas:[{id}]} });}
 if(p.endsWith("/aulas"))return respond({ok:true,escolaId:id,anoLetivoId:year,schedule_available:true,items:[{id:grade,aula_id:grade,planned:true,turma_id:id,classe_id:grade,classe_nome:"10.ª Classe",turno:"M",professor_id:teacher,status:"aguardando_confirmacao",turma_nome:"10.ª A",disciplina_nome:"Matemática",professor_nome:"Ana Fictícia",inicio_previsto:"08:00",attendance_attention:true,attendance_state:"parcial",attendance_coverage:{expected:25,marked:20,missing:5,state:"parcial"},presencas:{presentes:20,faltas:0,atrasos:0,total:20},plano_aula:null}],summary:{agendada:1,aguardando_confirmacao:1}});
 if(p.endsWith("/pauta-grid"))return respond({ok:true,meta:{turma_disciplina_id:grade,ano_letivo_id:year,roster_state:"ready",componentes_ativos:["MAC","NPT"],nota_corte:10},items:[{aluno_id:teacher,nome:"Aluno Sintético",numero_chamada:1,mac:12,npp:null,npt:14,mt:13,is_isento:false,componentes:{MAC:12,NPT:14}}]});
 if(qs.get("gradeState")==="partial"&&p.endsWith("/situacao-operacional")){
  const ana=p.includes("/"+teacher+"/"),common={ok:true,school:id,profileId:ana?teacher:course,year,ano:2026,day:"2026-10-01",period,periods:[{id:period,numero:1}],assignments:[]};
  const daily={summary:{previstas:0,finalizada:0,sem_registo:0,chamadas_completas:0,chamadas_parciais:0,chamadas_sem_registo:0,chamadas_indisponiveis:0},schedule_available:!ana,coverage_available:!ana};
  return respond({...common,daily,grades:ana?null:{summary:{concluida:0,por_concluir:0,notas_pendentes:0,sem_alunos:1,indisponivel:0},total:1,items:[{id:grade,turma:"10.ª A",disciplina:"Matemática",estado:"sem_alunos",missing:null}]},plans:ana?null:{enviado:0,devolvido:0,aprovado:0,arquivado:0},reopening:{pendentes:0,autorizadas:0}});
 }
 if(qs.get("gradeState")==="partial"&&p.endsWith("/notas/acompanhamento")&&u.searchParams.get("aggregate")==="professores"){
  const base={nome_divergente:false,por_concluir:0,notas_pendentes:0,sem_alunos:0,indisponivel:0,missing_total:0,em_falta:[]};
  const ana={...base,professor_id:teacher,profile_id:teacher,professor_nome:"Ana Fictícia",pautas_total:1,concluidas:0,por_concluir:1,em_falta:[{id:grade,turma_id:id,turma_nome:"10.ª A",disciplina_id:grade,disciplina_nome:"Matemática",estado:"por_concluir",missing:0}]};
  const berta={...base,professor_id:period,profile_id:null,professor_nome:"Berta Fictícia",pautas_total:1,concluidas:1,indisponivel:1};
  const carla={...base,professor_id:course,profile_id:course,professor_nome:"Carla Fictícia",pautas_total:0,concluidas:0,sem_alunos:1};
  return respond({ok:true,escolaId:id,anoLetivoId:year,periodoId:period,prazo_efectivo_em:null,periodos:[{id:period,numero:1,prazo_efectivo_em:null}],trimestre:1,ano:2026,total:4,summary:{concluida:1,por_concluir:1,notas_pendentes:0,sem_alunos:1,indisponivel:1},aggregate:"professores",professores:{terminaram:[berta],faltam:[ana],sem_pautas_accionaveis:[carla],sem_professor:null}});
 }
 if(p.endsWith("/notas/acompanhamento")&&u.searchParams.get("aggregate")==="professores")return respond({ok:true,escolaId:id,anoLetivoId:year,periodoId:period,prazo_efectivo_em:null,periodos:[{id:period,numero:1,prazo_efectivo_em:null}],trimestre:1,ano:2026,total:1,summary:{concluida:0,por_concluir:1,notas_pendentes:0,sem_alunos:0,indisponivel:0},aggregate:"professores",professores:{terminaram:[],faltam:[{professor_id:teacher,profile_id:null,professor_nome:"Ana Fictícia",nome_divergente:false,pautas_total:1,concluidas:0,por_concluir:1,notas_pendentes:0,sem_alunos:0,indisponivel:0,missing_total:0,em_falta:[{id:grade,turma_id:id,turma_nome:"10.ª A",disciplina_id:grade,disciplina_nome:"Matemática",estado:"por_concluir",missing:0}]}],sem_pautas_accionaveis:[],sem_professor:null}});
 if(p.endsWith("/notas/acompanhamento"))return respond({ok:true,escolaId:id,anoLetivoId:year,periodoId:period,periodos:[{id:period,numero:1}],trimestre:1,ano:2026,total:1,page:Number(u.searchParams.get("page")??1),summary:{concluida:0,por_concluir:1,notas_pendentes:0,sem_alunos:0,indisponivel:0},items:[{id:grade,turma_id:id,turma_nome:"10.ª A",turno:"M",disciplina_id:grade,disciplina_nome:"Matemática",professor_nome:"Ana Fictícia",estado:"por_concluir",motivo:null,alunos:25,expected:25,missing:0,concluido_em:null,componentes:[{tipo:"MAC",total:25,registadas:25,pendentes:0}]}]});
 if(p.endsWith("/horarios/quadro")){
  const legacy=qs.get("joint")==="legacy",compatible=qs.get("joint")==="compatible",own=u.searchParams.get("turma_id")!==conjuntaPeer.id;
  return respond({ok:true,data:{revision:"a".repeat(32),school_id:id,actor_id:teacher,turno_turma:"matinal",
   official_id:legacy||compatible?(own?id:conjuntaPeer.id):null,draft_id:null,
   items:legacy?[{slot_id:period,disciplina_id:grade,professor_id:teacher,sala_id:null,aula_conjunta_turma_id:own?conjuntaPeer.id:null}]:
    (qs.get("joint")==="1"||compatible)?[{slot_id:period,disciplina_id:grade,professor_id:teacher,sala_id:course}]:[],
   joint_candidates:legacy?[{slot_id:period,disciplina_id:grade,professor_id:teacher,sala_id:null,
    turma_id:own?conjuntaPeer.id:id,turma_nome:own?conjuntaPeer.nome:"10.ª A",joint_with_current:true}]:
    qs.get("joint")==="ocupada"?[{slot_id:period,disciplina_id:grade,professor_id:teacher,sala_id:course,turma_id:conjuntaPeer.id,turma_nome:conjuntaPeer.nome,joint_with_current:false}]:[],
   slots:[{id:period,dia_semana:1,inicio:"08:00",fim:"08:45",turno_id:"matinal"}],
   subjects:[{id:grade,curso_matriz_id:grade,nome:"Matemática",professor_id:teacher,professor:"Ana Fictícia",carga:1}],rooms:[{id:course,nome:"Sala 1"}]}});}

 if(p.endsWith("/horarios/ocupacao"))return respond({ok:true,turmas:[{...turmas[0],classe:{nome:"10.ª Classe"}},{...conjuntaPeer,classe:{nome:"10.ª Classe"}}],
  items:qs.get("joint")==="ocupada"?[{slot_id:period,turma_id:conjuntaPeer.id,disciplina_id:grade,professor_id:teacher,sala_id:course,aula_conjunta_turma_id:null,dia_semana:1,inicio:"08:00",fim:"08:45"}]:[]});
 if(p.endsWith("/horarios/slots"))return respond({ok:true,items:[{id:period,dia_semana:1,ordem:1,inicio:"08:00",fim:"08:45",turno_id:"matinal",is_intervalo:false}]});
 if(p.endsWith("/horarios/aulas-partilhadas")){
  if(qs.get("joint")!=="legacy")return respond({ok:true,data:{group:null}});
  const members=[id,conjuntaPeer.id].map(turma_id=>({turma_id,revision:"a".repeat(32),official_id:turma_id,anchor:turma_id===conjuntaPeer.id,left_at:null}));
  const slots=members.map(({turma_id})=>({turma_id,slot_id:period,occurrence_no:1,day:1,start:"08:00",end:"08:45"}));
  return respond({ok:true,data:adoptedLegacy?{group:{group_id:grade,primary_turma_id:conjuntaPeer.id,secondary_turma_id:id,subject_id:grade,room_id:null,
    professor_id:teacher,valid_from:new Date().toISOString(),valid_until:null,slots,members,separation_pending:false}}:
    {group:null,legacy:{status:"ready",school_id:id,year_id:year,subject_id:grade,anchor_id:conjuntaPeer.id,
      professor_id:teacher,room_id:null,confirmation:"c".repeat(32),occurrence_count:1,members,slots}}});
 }

 if(p.endsWith("/horarios/overview"))return respond({ok:true,year:{id:year},items:(qs.get("joint")==="compatible"?[...turmas,conjuntaPeer,incompatiblePeer]:qs.has("joint")?[...turmas,conjuntaPeer]:turmas).map(t=>({...t,horario_status:qs.get("joint")==="compatible"?"publicado":"rascunho"})),permissions:{assign:true,replace:true,canEdit:true,canManageCurriculum:true}});
 if(p.endsWith("/activity-feed"))return respond({ok:true,items:[],nextCursor:null});
 if(p.endsWith("/expediente"))return respond({ok:true,closed:null,cashStatus:null,pendingCount:0,rejectedCount:0,canClose:false});
 if(p.endsWith("/notas/reabertura"))return respond({ok:true,escolaId:id,userId:"fixture",items:[],total:0});
 if(p.includes("carga"))return respond({ok:true,item:{unidade:"tempos",limite:20,contratual_minutos:2400,tempos_atribuidos:8,minutos_atribuidos:360}});
 if(p.endsWith("fechar-periodo"))return respond({ok:true,closed});
 if(p.endsWith("periodos-letivos"))return respond({ok:true,context:{anoLetivoId:year},ano_letivo:{id:year,ano:2026},periodos:periods});
 if(p.endsWith("school-sessions"))return respond({ok:true,data:[{id:year,nome:"2026",ano:2026,status:"ativa"}]});
 if(p.endsWith("planos-aula"))return respond({ok:true,total:reviewed?0:1,items:reviewed?[]:[{id:grade,data:"2026-12-12",status:"submetido",tema:"Equações",objetivos:"Rever equações",returned_reason:null}]});
 if(p.includes("relatorios/mapa-aproveitamento"))return respond({ok:true,filtros:{turmas,periodos:periods},report:u.searchParams.has("turma_id")?{colunas:[{id:grade,key:"mat",sigla:"MAT",nome:"Matemática"}],linhas:[{matricula_id:grade,numero_processo:"2026001",nome_aluno:"Aluno Fictício",notas:{mat:14},estatisticas:{media_geral:14,qtd_negativas:0,status:"Aprovado"}}]}:null});
 if(p.endsWith("avaliacao-frequencia"))return respond({ok:true,data:{frequencia_modelo:"POR_AULA",frequencia_min_percent:75,policy_configured:true,modelo_avaliacao:grade,avaliacao_config:{componentes:[{code:"MAC",peso:40,ativo:true},{code:"NPP",peso:60,ativo:true}]}}});
 if(p.includes("modelos-avaliacao"))return respond({ok:true,data:[{id:grade,nome:"Modelo trimestral",is_default:true,componentes:[{code:"MAC",peso:40,ativo:true},{code:"NPP",peso:60,ativo:true}]}]});
 if(p.includes("documentos-oficiais/lote"))return respond({ok:true,items:[{id:grade,tipo:"trimestral",status:"SUCCESS",processed:1,total_turmas:1,success_count:1,failed_count:0,created_at:"2026-12-12T12:00:00Z",download_url:null,itens:[{turma_id:id,status:"SUCCESS"}]}]});
 if(p.includes("documentos-oficiais/turmas")&&p.endsWith("/pendencias"))return respond({ok:true,items:[]});
 if(p.includes("documentos-oficiais/turmas"))return respond({ok:true,context:{anoLetivoId:year},items:[
  {id,nome:"COMS-13-T-B",turma_codigo:"COMS-13-T-B",curso:"Comunicação Social",classe:"13ª Classe",turno:"T",ano_letivo:2026,status_validacao:"ativo",status_fecho:"ABERTO",alunos:25,pendencias:1},
  {id:course,nome:"Turma Girassol",turma_codigo:"OEM-12-M-X",curso:"Ciências",classe:"12ª Classe",turno:"M",ano_letivo:2026,status_validacao:"ativo",status_fecho:"ABERTO",alunos:20,pendencias:0}
 ]});
 if(p.endsWith("curriculo/status"))return respond({ok:true,ano_letivo:{id:year,ano:2026},curriculos:[{id:grade,curso_id:course,classe_id:grade,status:"published",version:1}]});
 if(p.endsWith("/cursos"))return respond({ok:true,data:courseData});
 if(p.endsWith("/classes"))return respond({ok:true,data:[{id:grade,nome:"10.ª Classe",curso_id:course,ano_letivo_id:year,turno:"M"}]});
 if(p.endsWith("/disciplinas"))return respond({ok:true,items:subjects.map(s=>({...s,professor:assigned?s.professor:null})),data:[{id:grade,disciplina_id:grade,classe_id:grade,classe_nome:"10.ª Classe",curriculo_id:grade,curriculo_status:"published",nome:"Matemática",carga_horaria_semanal:4,periodos_ativos:[1,2,3],grupo_opcao_turma:null}],next_cursor:null});
 if(p.endsWith("/professores"))return respond({ok:true,items:teachers});
 if(p.endsWith("calendario-avaliacoes"))return respond({ok:true,ano:{ano:2026},periodos:periods,turmas:[{id,nome:"10.ª A",curso_id:course,classe_num:10}],disciplinas:[{id:grade,turma_id:id,nome:"Matemática"}],ofertas:[],items:[],historico:[]});
 if(p.includes("fechamento-academico/sanidade"))return respond({ok:true,pass:true,pendencias:[],pode_fechar:true});
 if(p.includes("/provas")&&u.searchParams.has("contexto"))return respond({ok:true,items:u.searchParams.has("ano")?[{ano_letivo_id:year,curso_matriz_id:grade,ano_lectivo:"2026/2027",classe:"10.ª Classe",disciplina:"Matemática",curso:"Ciências",trimestre:1,cotacao_max_cent:2000}]:[{id:year,label:"2026/2027",ativo:true}]});
 if(p.includes("/provas"))return respond({ok:true,provas:[],escola:{nome:"Escola Fictícia",ano_letivo:2026},items:[],turmas,disciplinas:subjects,permissions:{author:!readOnly,admin:!academic,distribute:!readOnly,reviewOnly:academic&&readOnly,userId:teacher}});
 if(p.endsWith("/teacher-proposals"))return respond({ok:true,turmaId:u.searchParams.get("turma"),yearId:u.searchParams.get("year"),items:[],assignedItems:[]});
 if(p.includes("setup/"))return respond({ok:true,data:null});
 return respond({ok:false,error:"Fixture sem contrato: "+p},503);
};
function App(){const [open,setOpen]=useState(false),[failed,setFailed]=useState(false),[requests,setRequests]=useState(""),[updated,setUpdated]=useState("");React.useEffect(()=>{const fn=()=>setRequests(log.join("\n"));window.addEventListener("requests",fn);return()=>window.removeEventListener("requests",fn);},[]);
 const name=qs.get("module")??"professores",inlineAssignment=name==="professores"&&qs.get("area")==="professores",Component=(modules as any)[inlineAssignment?"turmas":name];
 const props:any={...(name==="turmas"?{area:"turmas",classDirectory:{state:{search:qs.get("q")??"",course:"todos",grade:"todos",turno:"todos"},courses:[{id:course,nome:"Ciências"}],grades:[{id:grade,nome:"10.ª Classe",curso_id:course}],catalogError:false},classes:[{id,nome:"10.ª A",sala:"Sala 1",capacity:35,updatedAt:"2026-12-12T00:00:00Z",courseId:course,gradeId:grade,turno:"M",classe:{nome:"10.ª Classe"},curso:{nome:"Ciências"}}],classManagement:{choices:[{id:grade,nome:"10.ª Classe",courseId:course,courseName:"Ciências"}],polos:[],selected:null,canCreate:true},canReadTimetables:true,canEditTimetable:!readOnly,assignmentPermissions:{assign:!readOnly,replace:!readOnly,remove:!readOnly,regime:!readOnly},canManageCurriculum:true,truncated:false}:{}),schoolId:id,escolaId:id,yearId:year,year:2026,turmaId:id,embedded:name!=="docencia",academicOnly:academic,canIssue:!readOnly,canClose:!readOnly,readOnly,contextual:academic,isOpen:open,permissions:{assign:!readOnly,replace:!readOnly,remove:!readOnly,regime:!readOnly},turma:{id,nome:"10.ª A",ano_letivo:2026},choices:[{id:grade,nome:"10.ª Classe",courseId:course,courseName:"Ciências"}],polos:[],selected:name==="turmas"?(qs.get("turma")??""):{id,nome:"10.ª A",sala:"Sala 1",capacity:35,updatedAt:"2026-12-12T00:00:00Z"},onClose:()=>setOpen(false),onUpdated:()=>setUpdated("Actualizado"),onSaved:()=>setUpdated("Guardado")};
 if(name==="horario-secretaria")props.isOpen=true;
 if(name==="horarios-pendentes")Object.assign(props,{snapshot:{active:true,session_id:year,prices:[],timetables:[{id,nome:"10.ª A",turno:"M",disciplinas:1,status:"rascunho",slots_ok:true}]},onComplete:()=>setUpdated("Resolvido")});
 if(inlineAssignment)Object.assign(props,{area:"professores",classes:turmas.map(t=>({...t,sala:null,capacity:35})),selected:qs.get("turma")??"",truncated:false,assignmentPermissions:props.permissions});
 return <><aside className="border-b border-border bg-muted p-3 text-sm"><b>Validação local · dados e APIs fictícios</b><p>{academic?"Director Pedagógico":"Director-Geral"} · {name} {updated}</p><nav className="flex flex-wrap gap-2">{["professores",...Object.keys(modules)].map(n=><a key={n} className="underline" href={"?module="+n+"&role="+(academic?"academic":"admin")}>{n}</a>)}</nav><button className="min-h-11 rounded-xl border border-border px-3" onClick={()=>{fail=!fail;setFailed(fail)}}>Resposta: {failed?"503":"200"}</button><details><summary>Pedidos</summary><pre className="whitespace-pre-wrap break-all text-xs">{requests}</pre></details></aside><FeedbackProvider><main className="mx-auto min-w-0 max-w-6xl p-4 sm:p-6"><Suspense fallback={<p>A carregar módulo…</p>}>
 {name==="discipline-inventory"?<SchedulerBoard externalActions diasSemana={["Segunda","Terça","Quarta","Quinta","Sexta","Sábado"]} tempos={[{id:"t1",labelDefault:"11:35–12:20",tipo:"aula"}]} aulas={Array.from({length:24},(_,i)=>({id:"d"+i,disciplina:"Disciplina "+i+" — Tecnologias de Informação e Comunicação Aplicadas",sigla:"D"+i,professor:"",cor:"bg-muted border-border",temposTotal:4,temposAlocados:0}))}/>:name==="professores"&&!inlineAssignment?<><ProfCard prof={teachers[0] as any} academicOnly={academic} onView={()=>setOpen(true)} onEdit={()=>setUpdated("Editar identidade")} onResend={()=>{}} onReset={()=>{}}/>{open&&<ProfDetailDrawer prof={teachers[0] as any} escolaId={id} academicOnly={academic} canManageWorkload={!readOnly} pendenciasState={undefined} onClose={()=>setOpen(false)} onEdit={()=>{}} onWorkloadSaved={()=>setUpdated("Carga guardada")}/>}</>:<>{name==="docencia"&&<button className="min-h-11 rounded-xl border px-3" onClick={()=>setOpen(true)}>Gerir atribuições docentes</button>}{Component&&<Component {...props}/>}</>}
 </Suspense></main></FeedbackProvider></>;
}
createRoot(document.getElementById("root")!).render(<App/>);
