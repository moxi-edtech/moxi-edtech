import assert from "node:assert/strict";
import {test} from "node:test";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {prepareStudentPautaSnapshot,projectStudentPautaRoster,studentPautaResultSchema} from "../../src/lib/pedagogico/pauta-aluno-snapshot";
import type {PautaGeralPayload} from "../../src/lib/pedagogico/pauta-geral-types";

const metadata={escola:"QA",provincia:"",anoLectivo:"2026",turma:"QA",curso:"QA",classe:"10ª",turno:"Manhã",trimestre:"1",emissao:"30/12/2026",diretorTurma:"",subDirector:"",diretorGeral:"",local:"",pendingStudents:0};
const payload:PautaGeralPayload={metadata,disciplinas:[
 {id:"g",nome:"Geral",componentes:["MAC","NPT"]},{id:"t",nome:"Técnico",componentes:["MAC","NPP","NPT"]},
 {id:"x",nome:"Isento",componentes:["MAC","NPT"]},{id:"n",nome:"Não frequenta",componentes:["MAC","NPT"]},
 {id:"f",nome:"Outro período",componentes:["MAC","NPT"],avaliadaNoTrimestre:false}],
 alunos:[{aluno_id:"10000000-0000-4000-8000-000000000001",nome:"NOME PRIVADO",numero:1,idade:16,sexo:"M",obs:"",
  disciplinas:{g:{mac:0,npt:14,mt:7},t:{mac:11,npp:12,npt:13,mt:12},x:{mac:16,npt:"-",mt:"-",isentoComponents:["NPT"]},n:{mac:"NF",npt:"NF",mt:"NF"},f:{mac:18,npt:19,mt:19}}}]};
test("projecta só os componentes da própria edição, sem nome ou outros trimestres",()=>{
 const roster=projectStudentPautaRoster(payload);
 assert.equal(roster.length,1);
 assert.deepEqual(roster[0].disciplinas,[
  {nome:"Geral",componentes:[{codigo:"MAC",valor:0},{codigo:"NPT",valor:14},{codigo:"MT",valor:7}]},
  {nome:"Técnico",componentes:[{codigo:"MAC",valor:11},{codigo:"NPP",valor:12},{codigo:"NPT",valor:13},{codigo:"MT",valor:12}]},
  {nome:"Isento",componentes:[{codigo:"MAC",valor:16},{codigo:"NPT",valor:"IS"},{codigo:"MT",valor:null}]},
 ]);
 assert.doesNotMatch(JSON.stringify(roster),/NOME PRIVADO|Outro período|Não frequenta|idade|sexo|obs|numero/);
 assert.throws(()=>projectStudentPautaRoster({...payload,metadata:{...metadata,pendingStudents:1}}));
 assert.throws(()=>projectStudentPautaRoster({...payload,metadata:{...metadata,documentMode:"conference"}}));
 assert.throws(()=>projectStudentPautaRoster({...payload,alunos:[payload.alunos[0],payload.alunos[0]]}));
});
test("receipt uses exact final PDF checksum, unpublicised partial/annual never prepare",async()=>{
 const pdf=Buffer.from("synthetic PDF bytes");let calls=0;
 const writer={rpc:async(name:string,args:any)=>{
   assert.equal(name,"pauta_aluno_snapshot_prepare_v1");
   assert.equal(args.p_checksum,createHash("sha256").update(pdf).digest("hex"));
   assert.deepEqual(args.p_roster,projectStudentPautaRoster(payload));calls++;return {data:true,error:null};
 }};
 const claim={publicationId:"p",token:"t",pdfPath:"path",pdf,payload,verification:{url:"https://example.test",kind:"oficial" as const}};
 await prepareStudentPautaSnapshot(writer,claim);
 await prepareStudentPautaSnapshot(writer,{...claim,payload:null});
 await prepareStudentPautaSnapshot(writer,{...claim,verification:{...claim.verification,kind:"parcial"}});
 await prepareStudentPautaSnapshot(writer,{...claim,verification:null});
 assert.equal(calls,1);
 await assert.rejects(prepareStudentPautaSnapshot({rpc:async()=>({data:null,error:"denied"})},claim),/PAUTA_ALUNO_SNAPSHOT_PREPARATION_FAILED/);
});
test("consulta responde só com notas ou estado, sem chaves privadas",()=>{
 assert.equal(studentPautaResultSchema.safeParse({status:"available",disciplinas:projectStudentPautaRoster(payload)[0].disciplinas}).success,true);
 for(const status of ["absent","unknown","denied","unavailable"]) {
  assert.equal(studentPautaResultSchema.safeParse({status}).success,true);
  assert.equal(studentPautaResultSchema.safeParse({status,disciplinas:[{nome:"Outra disciplina"}]}).success,false);
 }
 assert.equal(studentPautaResultSchema.safeParse({status:"available",disciplinas:[],matricula_id:"x"}).success,false);
});
test("snapshot only after immutable upload and before definitive confirmation; read no broad role",()=>{
 const file=(p:string)=>readFileSync(new URL("../../src/"+p,import.meta.url),"utf8");
 for(const path of ["lib/pedagogico/pauta-lote-publication.ts","lib/pedagogico/balcao-pauta-publication.ts"]) {
  const s=file(path);const upload=s.indexOf(".upload("),receipt=s.indexOf("await prepareStudentPautaSnapshot(");
  const confirm=s.indexOf(path.includes("lote")?'await publication("confirm",token)':'await db.rpc("balcao_concluir_publicacao"');
  assert.ok(upload>=0&&receipt>upload&&confirm>receipt,path);
 }
 const page=file("app/documentos/pauta/[publicId]/notas/page.tsx");
 assert.match(page,/resolveVerifiedUser/);assert.match(page,/if\(!user\)redirect\("\/login\?redirect="\+encodeURIComponent\(destination\)\)/);
 assert.match(page,/pauta_aluno_consulta_v1/);assert.match(page,/fetchCache="force-no-store"/);
 assert.doesNotMatch(page,/supabaseServerRole|checkBoletimAccess|\.from\(|studentId|matriculaId|ano_letivo_id/);
 const card=file("app/documentos/pauta/[publicId]/notas/StudentPautaCard.tsx");
 assert.doesNotMatch(card,/pagamento|propina|finan[cç]/i);
 assert.match(card,/<table/);assert.match(card,/scope="row"/);assert.match(card,/scope="col"/);
 assert.match(card,/Não constas nesta pauta/);
 assert.match(card,/Não foi possível confirmar a tua inclusão nesta pauta/);
});

 test("published partial projects exact printed pending values and suppresses provisional MT",async()=>{
  const partial={...payload,metadata:{...payload.metadata,pendingStudents:1},alunos:[{...payload.alunos[0],disciplinas:{...payload.alunos[0].disciplinas,g:{mac:0,npt:"-" as const,mt:19}}}]};
  assert.throws(()=>projectStudentPautaRoster(partial));
  const roster=projectStudentPautaRoster(partial,true);
  assert.deepEqual(roster[0].disciplinas[0].componentes,[{codigo:"MAC",valor:0},{codigo:"NPT",valor:null},{codigo:"MT",valor:null}]);
  let calls=0;
  const writer={rpc:async(_name:string,args:any)=>{calls++;assert.deepEqual(args.p_roster,roster);return {data:true,error:null}}};
  const input={publicationId:"p",token:"t",pdfPath:"path",pdf:Buffer.from("PDF"),payload:partial,verification:{url:"https://example.test",kind:"parcial" as const}};
  await prepareStudentPautaSnapshot(writer,input);assert.equal(calls,0);
  await prepareStudentPautaSnapshot(writer,{...input,publishPartial:true});assert.equal(calls,1);
 });
