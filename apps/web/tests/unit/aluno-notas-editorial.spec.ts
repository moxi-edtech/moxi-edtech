import assert from "node:assert/strict";
import test from "node:test";
import {availablePeriods,chooseInitialPeriod,periodAssessments,formatPublishedGrade,accessPresentation} from "../../src/lib/aluno/gradesPresentation";
const course={id:"synthetic-math",nome:"Matemática",avaliacoes:[{nome:"Prova",tipo:"prova",trimestre:2,nota:16},{nome:"Trabalho",tipo:"trabalho",trimestre:1,nota:17}]};
test("períodos provêm da API, nunca hardcode, seleciona o mais recente publicado",()=>{
 assert.deepEqual(availablePeriods([course]),[1,2]);
 assert.equal(chooseInitialPeriod([course]),2);
 assert.equal(chooseInitialPeriod([course],1),1);
 assert.equal(chooseInitialPeriod([]),null);
});
test("filtra por período e preserva notas reais sem médias calculadas",()=>{
 assert.deepEqual(periodAssessments(course,2).map(v=>v.nota),[16]);
 assert.deepEqual(periodAssessments(course,3),[]);
});
test("formatação pt-AO respeita dados sem escala ou arredondamento arbitrários",()=>{
 assert.equal(formatPublishedGrade(17.25),new Intl.NumberFormat("pt-AO",{maximumFractionDigits:12,useGrouping:false}).format(17.25));
 assert.equal(formatPublishedGrade(0),new Intl.NumberFormat("pt-AO",{maximumFractionDigits:12,useGrouping:false}).format(0));
});
test("estados do boletim mostram o próximo passo sem induzir pagamento duplicado",()=>{
 const available=accessPresentation("available");
 assert.equal(available.action,"Solicitar boletim");
 const awaitingProof=accessPresentation("pending_payment");
 assert.equal(awaitingProof.action,"Enviar comprovativo");
 assert.match(awaitingProof.message,/pedido foi criado/i);
 const checking=accessPresentation("pending");
 assert.equal(checking.action,"Acompanhar solicitação");
 assert.match(checking.message,/validação da secretaria/i);
 assert.match(checking.message,/Não precisas de pagar novamente/i);
 const rejected=accessPresentation("rejected","Ficheiro ilegível");
 assert.equal(rejected.action,"Reenviar comprovativo");
 assert.match(rejected.message,/Ficheiro ilegível/);
 assert.match(rejected.message,/não precisas de pagar novamente/i);
 const confirmed=accessPresentation("granted");
 assert.equal(confirmed.action,"Consultar solicitação");
 assert.match(confirmed.message,/pagamento foi validado/i);
 assert.match(confirmed.message,/atualizar o acesso/i);
 const unknown=accessPresentation("unknown");
 assert.equal(unknown.action,"Consultar solicitação");
 assert.match(unknown.message,/não realizes outro pagamento/i);
});
test("notas protegidas nunca aparecem quando API nega is_liberado; modal preserva contratos",async()=>{
 const fs=await import("node:fs/promises");
 const ui=await fs.readFile(new URL("../../src/components/aluno/tabs/TabNotas.tsx",import.meta.url),"utf8");
 const grid=await fs.readFile(new URL("../../src/components/aluno/academico/BoletimGradeGrid.tsx",import.meta.url),"utf8");
 assert.match(ui,/json\.is_liberado \? json\.disciplinas \?\? \[\] : \[\]/);
 assert.match(ui,/!safeIsLiberado \?/);
 assert.match(ui,/const gridSubjects = safeIsLiberado/);
 assert.match(grid,/locked \? \[\] : subject\.avaliacoes/);
 assert.match(grid,/locked \? \[\] : \(subject\.classificacoes \?\? \[\]\)/);
 assert.match(ui,/reapreciacao/);
 assert.match(ui,/melhoria/);
 for (const source of [ui,grid]) assert.doesNotMatch(source,/toFixed\(|Math\.round\(|reduce\([^\n]*(nota|media)/);
 const api=await fs.readFile(new URL("../../src/app/api/aluno/boletim/route.ts",import.meta.url),"utf8");
 const pdf=await fs.readFile(new URL("../../src/app/api/aluno/boletim/pdf/route.ts",import.meta.url),"utf8");
 for(const source of [api,pdf]){
  assert.match(source,/checkBoletimAccess\(/);
  assert.match(source,/resolveBoletimMatricula\(/);
  // getAlunoContext valida os vínculos uma vez por pedido; ambas as rotas
  // reutilizam apenas os IDs autorizados nesse contexto.
  assert.match(source,/getAlunoContext\(\)/);
  assert.match(source,/const authorizedIds = ctx\.alunoIds;/);
  assert.match(source,/resolveSelectedStudentId\(/);
  assert.doesNotMatch(source,/resolveAuthorizedStudentIds\(/);
 }
 assert.match(api,/is_liberado: false[^\n]*disciplinas: \[\]/);
 assert.match(pdf,/!access\.granted\)[^\n]*403/);
});
test("seleção de duas matrículas preserva ano e aluno nas APIs de notas e PDF", async()=>{
 const fs=await import("node:fs/promises");
 const ui=await fs.readFile(new URL("../../src/components/aluno/tabs/TabNotas.tsx",import.meta.url),"utf8");
 assert.match(ui,/bulletinParams\.set\("studentId", studentId\)/);
 assert.match(ui,/bulletinParams\.set\("ano_letivo_id", academicYearId\)/);
 assert.match(ui,/api\/aluno\/boletim\/pdf\$\{bulletinQuery\}/);
});

test("contexto sintético A e B: IDs autorizados mantêm isolamento e aluno com matrículas diferentes mantém seleção",async()=>{
 const {resolveSelectedStudentId,resolveAuthorizedStudentIds}=await import("../../src/lib/portalAlunoAuth");
 const rows=[
  {id:"synthetic-student-A",profile_id:"synthetic-user-A",escola_id:"synthetic-school-A"},
  {id:"synthetic-student-B",profile_id:"synthetic-user-B",escola_id:"synthetic-school-B"},
 ];
 const client={
  from(table:string){
   const where:Record<string,string>={};
   const query={
    select(_columns:string){return query;},
    eq(field:string,value:string){where[field]=value;return query;},
    limit(_count:number){return query;},
    async maybeSingle(){return {data:null};},
    then(resolve:(v:{data:typeof rows})=>unknown){return Promise.resolve({data:table==="alunos"?rows.filter(x=>Object.entries(where).every(([k,v])=>x[k as keyof typeof x]===v)):[]}).then(resolve);}
   };
   return query;
  }
 } as unknown as Parameters<typeof resolveAuthorizedStudentIds>[0]["supabase"];
 const idsA=await resolveAuthorizedStudentIds({supabase:client,userId:"synthetic-user-A",escolaId:"synthetic-school-A"});
 const idsB=await resolveAuthorizedStudentIds({supabase:client,userId:"synthetic-user-B",escolaId:"synthetic-school-B"});
 assert.deepEqual(idsA,["synthetic-student-A"]);
 assert.deepEqual(idsB,["synthetic-student-B"]);
 assert.equal(resolveSelectedStudentId({selectedId:"synthetic-student-B",authorizedIds:idsA,fallbackId:"synthetic-student-A"}),"synthetic-student-A");
 assert.equal(resolveSelectedStudentId({selectedId:"synthetic-student-A",authorizedIds:idsB,fallbackId:"synthetic-student-B"}),"synthetic-student-B");
 // A mesma identidade autorizada pode ter várias matrículas; as APIs resolvem o ano escolhido.
 const api=await (await import("node:fs/promises")).readFile(new URL("../../src/app/api/aluno/boletim/route.ts",import.meta.url),"utf8");
 assert.match(api,/resolveBoletimMatricula\(/);
 assert.match(api,/anoLetivoId: new URL\(request.url\).searchParams.get\("ano_letivo_id"\)/);
});

test("a matrícula e o aluno anteriores nunca disponibilizam notas enquanto a nova resposta carrega", async () => {
 const fs=await import("node:fs/promises");
 const source=await fs.readFile(new URL("../../src/components/aluno/tabs/TabNotas.tsx",import.meta.url),"utf8");
 assert.match(source,/loadedScope === bulletinQuery && isLiberado/);
 assert.match(source,/safeIsLiberado \? disciplinas : \[\]/);
 assert.match(source,/const gridSubjects = safeIsLiberado/);
 assert.match(source,/setCurriculumScope\(bulletinQuery\)/);
 const grid=await fs.readFile(new URL("../../src/components/aluno/academico/BoletimGradeGrid.tsx",import.meta.url),"utf8");
 assert.match(grid,/subjects\.map/);
 assert.match(source,/setLoadedScope\(bulletinQuery\)/);
 assert.match(source,/safeIsLiberado && !historicalRead && reapreciacaoDisc/);
 assert.match(source,/safeIsLiberado && !historicalRead && melhoriaDisc/);
});

test("histórico só permite leitura, sem enviar reapreciação ou melhoria da matrícula actual",async()=>{
 const fs=await import("node:fs/promises");
 const ui=await fs.readFile(new URL("../../src/components/aluno/tabs/TabNotas.tsx",import.meta.url),"utf8");
 assert.match(ui,/json\.context\?\.mode === "HISTORICAL_READ"/);
 assert.match(ui,/onReapreciacao=\{!historicalRead \?/);
 assert.match(ui,/onMelhoria=\{!historicalRead \?/);
 assert.match(ui,/safeIsLiberado && !historicalRead && reapreciacaoDisc/);
 assert.match(ui,/safeIsLiberado && !historicalRead && melhoriaDisc/);
});

test("boletim usa uma única acção contextual na grelha, sem cartão de pagamento", async () => {
 const fs=await import("node:fs/promises");
 const ui=await fs.readFile(new URL("../../src/components/aluno/tabs/TabNotas.tsx",import.meta.url),"utf8");
 assert.match(ui,/serviceUnconfigured/);
 assert.match(ui,/Boletim indisponível/);
 assert.match(ui,/onOpenDocuments\(BOLETIM_SERVICE_CODE\)/);
 assert.doesNotMatch(ui,/boletim-locked/);
 assert.match(ui,/officialAction=\{!canDownload \?/);
 assert.match(ui,/const canDownload = boletimPago && safeIsLiberado/);
 assert.match(ui,/const boletimPago = catalogScope === bulletinQuery && catalogPaid/);
 assert.match(ui,/!boletimPago \|\| !safeIsLiberado \|\| downloading/);
 assert.match(ui,/paymentRequest\.current \|\| paymentBusy \|\| historicalRead/);
 assert.match(ui,/retry: moneyStatus === "rejected"/);
 const grid=await fs.readFile(new URL("../../src/components/aluno/academico/BoletimGradeGrid.tsx",import.meta.url),"utf8");
 assert.match(grid,/officialAction \?\? <button/);
 assert.match(grid,/disabled=\{locked \|\| downloading \|\| !canDownloadOfficial\}/);
 assert.doesNotMatch(ui,/A aprovação do pedido, por si só, não libera as avaliações/);
});
