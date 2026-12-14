import React,{Suspense,useState} from "react";import{createRoot}from"react-dom/client";
import {FeedbackProvider} from "../../src/components/feedback/FeedbackSystem.tsx";
import {ProfCard,ProfDetailDrawer} from "../../src/components/professores/TeacherDirectoryPresentation.tsx";
import "../../src/app/globals.css";
const modules={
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
const qs=new URLSearchParams(location.search),academic=qs.get("role")!=="admin",readOnly=qs.get("readonly")==="1",log:string[]=[];let fail=false,closed=false,reviewed=false,assigned=true,failedOnce=false;
const periods=[{id:period,numero:1,tipo:"TRIMESTRE",data_inicio:"2026-01-01",data_fim:"2026-12-31",trava_notas_em:null}];
const teachers=[{user_id:teacher,professor_id:teacher,nome:"Ana Fictícia",nome_completo:"Ana Fictícia",email:"PRIVATE-EMAIL",habilitacoes:"Licenciatura",area_formacao:"Matemática",last_login:null,carga_horaria_maxima:20,carga_horaria_real:8,carga_lectiva_limite_minutos:null,turnos_disponiveis:["Manhã"],numero_bi:"PRIVATE-BI",carga_contratual_minutos:2400}];
const subjects=[{id:grade,curso_matriz_id:grade,disciplina:{id:grade,nome:"Matemática"},curriculo_status:"published",professor:{id:teacher,nome:"Ana Fictícia"},meta:{carga_horaria_semanal:4}}];
const turmas=[{id:id,nome:"10.ª A",codigo:"10-A",turma_codigo:"10-A",curso_id:course,classe_id:grade,turno:"M",pendencias:0,total_alunos:25,alunos_count:25,curso_nome:"Ciências"}];
const courseData=[{id:course,nome:"Ciências",codigo:"CIE",tipo:"geral",ativo:true}];
window.fetch=async(input:any,init?:RequestInit)=>{const u=new URL(String(input),location.origin),p=u.pathname,m=init?.method??"GET";log.push(m+" "+p+" "+(init?.body??"")+" "+(new Headers(init?.headers).get("Idempotency-Key")??""));window.dispatchEvent(new Event("requests"));await new Promise(r=>setTimeout(r,30));
 const respond=(body:any,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json"}});
 if(fail||(qs.get("failure")==="write"&&m!=="GET")||(qs.get("failure")==="once"&&m!=="GET"&&!failedOnce&&(failedOnce=true)))return respond({ok:false,error:"503 fictício: operação não confirmada."},503);
 if(m!=="GET"){if(!["fechar-periodo","carga-lectiva","planos-aula","avaliacao-frequencia","atomic-edit","disciplinas","docencia-turma","trocar-atribuicao","atribuir-professor","atribuicoes-em-massa","generate","lote"].some(s=>p.endsWith(s))&&!p.endsWith("/turmas/"+id)&&!p.endsWith("/fechamento-academico")&&!p.endsWith("/calendario-avaliacoes")&&!p.includes("/disciplinas/"))return respond({ok:false,error:"Escritor sem contrato na fixture: "+p},503);if(m==="DELETE"&&p.includes("/disciplinas/"))assigned=false;if(p.endsWith("atribuir-professor"))assigned=true;if(p.endsWith("fechar-periodo"))closed=true;if(p.endsWith("planos-aula"))reviewed=true;return respond({ok:true,item:{unidade:"tempos",limite:24,tempos_atribuidos:8,minutos_atribuidos:360},data:{turmas:[{id}]} });}
 if(p.endsWith("/aulas"))return respond({ok:true,escolaId:id,anoLetivoId:year,schedule_available:true,items:[{id:grade,aula_id:grade,planned:true,turma_id:id,classe_id:grade,classe_nome:"10.ª Classe",turno:"M",professor_id:teacher,status:"aguardando_confirmacao",turma_nome:"10.ª A",disciplina_nome:"Matemática",professor_nome:"Ana Fictícia",inicio_previsto:"08:00",attendance_attention:true,attendance_state:"parcial",attendance_coverage:{expected:25,marked:20,missing:5,state:"parcial"},presencas:{presentes:20,faltas:0,atrasos:0,total:20},plano_aula:null}],summary:{agendada:1,aguardando_confirmacao:1}});
 if(p.endsWith("/notas/acompanhamento"))return respond({ok:true,escolaId:id,anoLetivoId:year,periodoId:period,periodos:[{id:period,numero:1}],trimestre:1,ano:2026,total:1,page:Number(u.searchParams.get("page")??1),summary:{concluida:0,por_concluir:1,notas_pendentes:0,sem_alunos:0,indisponivel:0},items:[{id:grade,turma_id:id,turma_nome:"10.ª A",turno:"M",disciplina_id:grade,disciplina_nome:"Matemática",professor_nome:"Ana Fictícia",estado:"por_concluir",motivo:null,alunos:25,expected:25,missing:0,concluido_em:null,componentes:[{tipo:"MAC",total:25,registadas:25,pendentes:0}]}]});
 if(p.endsWith("/horarios/overview"))return respond({ok:true,year:{id:year},items:turmas.map(t=>({...t,horario_status:"rascunho"})),permissions:{assign:true,replace:true,canEdit:true,canManageCurriculum:true}});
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
 if(p.includes("documentos-oficiais/lote"))return respond({ok:true,items:[{id:grade,tipo:"trimestral",status:"SUCCESS",processed:1,total_turmas:1,success_count:1,failed_count:0,created_at:"2026-12-12T12:00:00Z",download_url:null}]});
 if(p.includes("documentos-oficiais/turmas"))return respond({ok:true,context:{anoLetivoId:year},items:turmas});
 if(p.endsWith("curriculo/status"))return respond({ok:true,ano_letivo:{id:year,ano:2026},curriculos:[{id:grade,curso_id:course,classe_id:grade,status:"published",version:1}]});
 if(p.endsWith("/cursos"))return respond({ok:true,data:courseData});
 if(p.endsWith("/classes"))return respond({ok:true,data:[{id:grade,nome:"10.ª Classe",curso_id:course,ano_letivo_id:year,turno:"M"}]});
 if(p.endsWith("/disciplinas"))return respond({ok:true,items:subjects.map(s=>({...s,professor:assigned?s.professor:null})),data:[{id:grade,disciplina_id:grade,classe_id:grade,classe_nome:"10.ª Classe",curriculo_id:grade,curriculo_status:"published",nome:"Matemática",carga_horaria_semanal:4,periodos_ativos:[1,2,3],grupo_opcao_turma:null}],next_cursor:null});
 if(p.endsWith("/professores"))return respond({ok:true,items:teachers});
 if(p.endsWith("calendario-avaliacoes"))return respond({ok:true,ano:{ano:2026},periodos:periods,turmas:[{id,nome:"10.ª A",curso_id:course,classe_num:10}],disciplinas:[{id:grade,turma_id:id,nome:"Matemática"}],ofertas:[],items:[],historico:[]});
 if(p.includes("fechamento-academico/sanidade"))return respond({ok:true,pass:true,pendencias:[],pode_fechar:true});
 if(p.includes("/provas")&&u.searchParams.has("contexto"))return respond({ok:true,items:u.searchParams.has("ano")?[{ano_letivo_id:year,curso_matriz_id:grade,ano_lectivo:"2026/2027",classe:"10.ª Classe",disciplina:"Matemática",curso:"Ciências",trimestre:1,cotacao_max_cent:2000}]:[{id:year,label:"2026/2027",ativo:true}]});
 if(p.includes("/provas"))return respond({ok:true,provas:[],escola:{nome:"Escola Fictícia",ano_letivo:2026},items:[],turmas,disciplinas:subjects,permissions:{author:!readOnly,admin:!academic,distribute:!readOnly,reviewOnly:academic&&readOnly,userId:teacher}});
 if(p.includes("setup/"))return respond({ok:true,data:null});
 return respond({ok:false,error:"Fixture sem contrato: "+p},503);
};
function App(){const [open,setOpen]=useState(false),[failed,setFailed]=useState(false),[requests,setRequests]=useState(""),[updated,setUpdated]=useState("");React.useEffect(()=>{const fn=()=>setRequests(log.join("\n"));window.addEventListener("requests",fn);return()=>window.removeEventListener("requests",fn);},[]);
 const name=qs.get("module")??"professores",Component=(modules as any)[name];
 const props:any={...(name==="turmas"?{area:"turmas",classes:[{id,nome:"10.ª A",sala:"Sala 1",capacity:35,updatedAt:"2026-12-12T00:00:00Z",courseId:course,gradeId:grade,turno:"M",classe:{nome:"10.ª Classe"},curso:{nome:"Ciências"}}],classManagement:{choices:[{id:grade,nome:"10.ª Classe",courseId:course,courseName:"Ciências"}],polos:[],selected:null,canCreate:true},canReadTimetables:true,canManageCurriculum:true,truncated:false}:{}),schoolId:id,escolaId:id,yearId:year,year:2026,turmaId:id,embedded:name!=="docencia",academicOnly:academic,canIssue:!readOnly,canClose:!readOnly,readOnly,contextual:academic,isOpen:open,permissions:{assign:!readOnly,replace:!readOnly,remove:!readOnly,regime:!readOnly},turma:{id,nome:"10.ª A",ano_letivo:2026},choices:[{id:grade,nome:"10.ª Classe",courseId:course,courseName:"Ciências"}],polos:[],selected:name==="turmas"?(qs.get("turma")??""):{id,nome:"10.ª A",sala:"Sala 1",capacity:35,updatedAt:"2026-12-12T00:00:00Z"},onClose:()=>setOpen(false),onUpdated:()=>setUpdated("Actualizado"),onSaved:()=>setUpdated("Guardado")};
 return <><aside className="border-b border-border bg-muted p-3 text-sm"><b>Validação local · dados e APIs fictícios</b><p>{academic?"Director Pedagógico":"Director-Geral"} · {name} {updated}</p><nav className="flex flex-wrap gap-2">{["professores",...Object.keys(modules)].map(n=><a key={n} className="underline" href={"?module="+n+"&role="+(academic?"academic":"admin")}>{n}</a>)}</nav><button className="min-h-11 rounded-xl border border-border px-3" onClick={()=>{fail=!fail;setFailed(fail)}}>Resposta: {failed?"503":"200"}</button><details><summary>Pedidos</summary><pre className="whitespace-pre-wrap break-all text-xs">{requests}</pre></details></aside><FeedbackProvider><main className="mx-auto min-w-0 max-w-6xl p-4 sm:p-6"><Suspense fallback={<p>A carregar módulo…</p>}>
 {name==="professores"?<><ProfCard prof={teachers[0] as any} academicOnly={academic} onView={()=>setOpen(true)} onEdit={()=>setUpdated("Editar identidade")} onResend={()=>{}} onReset={()=>{}}/>{open&&<ProfDetailDrawer prof={teachers[0] as any} escolaId={id} academicOnly={academic} canManageWorkload={!readOnly} pendenciasState={undefined} onClose={()=>setOpen(false)} onEdit={()=>{}} onWorkloadSaved={()=>setUpdated("Carga guardada")}/>}</>:<>{name==="docencia"&&<button className="min-h-11 rounded-xl border px-3" onClick={()=>setOpen(true)}>Gerir atribuições docentes</button>}{Component&&<Component {...props}/>}</>}
 </Suspense></main></FeedbackProvider></>;
}
createRoot(document.getElementById("root")!).render(<App/>);
