import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { buildLegacyDocumentTerms, documentGradeColumns, readDocumentGradeNotes, type DocumentGradeRow } from '../../src/lib/academico/document-pauta-terms'
import { buildMiniPautaPayload } from '../../src/lib/academico/mini-pauta-download'

const model = (codes: string[], weights = codes.map(() => 1)) => ({
  tipo: 'trimestral', componentes: codes.map((code, i) => ({code,peso:weights[i],ativo:true})),
  regras:{}, formula:{tipo:'aritmetica_simples',mt_formula:codes}
})
const technical = model(['MAC','NPP','NPT'])
const nota = (id: string, tipo: string, valor: number | null, trimestre = 1, is_isento = false): DocumentGradeRow =>
  ({id, matricula_id:'m1',valor,is_isento,avaliacoes:{tipo,trimestre}})
test('three-component technical print reads the same grades and exact equal weights', () => {
  const term=buildLegacyDocumentTerms([nota('1','MAC',10),nota('2','NPP',12),nota('3','NPT',17),nota('4','MAC',20,2)],technical)
  assert.deepEqual(documentGradeColumns(technical,1),['MAC','NPP','NPT'])
  assert.deepEqual(term('m1',1),{mac:10,npp:12,npt:17,mt:13,componentes:{MAC:10,NPP:12,NPT:17}})
  assert.equal(term('m1',2).mt,null)
  assert.equal(term('m2',1).mt,null)
})
test('no partial MT, including precomputed partial from teacher reader', () => {
  const term=buildLegacyDocumentTerms([nota('1','MAC',12),nota('2','NPP',10)],technical)
  assert.equal(term('m1',1).mt,null)
  const payload=buildMiniPautaPayload({documento:null,turma:'Teste',disciplina:'Teste',trimestre:1,componentes:['MAC','NPP','NPT'],
    linhas:[{id:'a1',nome:'Aluno',mac1:12,npp1:10,npt1:null,mt1:11}]})
  assert.equal(payload.alunos[0].trim1.mt,null)
  assert.equal(payload.alunos[0].trim1.componentes?.NPP,10)
})
test('general model retains its two columns and ignores an old NPP; PT alias and zero are accepted', () => {
  const general=model(['MAC','PT'])
  const term=buildLegacyDocumentTerms([nota('1','MAC',0),nota('2','PT',14),nota('3','NPP',20)],general)
  assert.deepEqual(documentGradeColumns(general,1),['MAC','NPT'])
  assert.deepEqual(term('m1',1),{mac:0,npp:null,npt:14,mt:7,componentes:{MAC:0,NPT:14}})
})
test('exempt quarterly results are never averaged; marked model resolves actual period columns', () => {
  const term=buildLegacyDocumentTerms([nota('1','MAC',12,1,true),nota('2','NPP',10),nota('3','NPT',14)],technical)
  assert.equal(term('m1',1).mt,null)
  const exam={tipo:'trimestral',componentes:[],regras:{raa_profile:'exam_class'},formula:{raa_106_26_periods:{
    '1':[{code:'MAC',peso:50},{code:'NPT',peso:50}], '2':[{code:'MAC',peso:50},{code:'NPT',peso:50}], '3':[{code:'MAC',peso:100}]}}}
  assert.deepEqual(documentGradeColumns(exam,1),['MAC','NPT'])
  assert.deepEqual(documentGradeColumns(exam,3),['MAC'])
})
test('exact notes pagination uses embedded inner offering/year/filter and rejects truncation', async () => {
  const rows=Array.from({length:510},(_,i)=>nota(String(i),'MAC',12))
  const calls: unknown[][]=[]
  function fake(truncated=false) {return {from(table:string) {
    assert.equal(table,'notas')
    const query={select(s:string,opts:unknown){assert.match(s,/avaliacoes!inner/);assert.deepEqual(opts,{count:'exact'});return query},
      eq(...args:unknown[]){calls.push(args);return query},in(...args:unknown[]){calls.push(args);return query},
      order(){return query},range(a:number,b:number){return Promise.resolve({data:rows.slice(a,truncated?b:b+1),count:rows.length,error:null})}}
    return query
  }}}
  assert.equal((await readDocumentGradeNotes(fake(),'s1','td1',2026,['m1'],1)).length,510)
  assert.ok(calls.some(x=>x[0]==='avaliacoes.turma_disciplina_id'&&x[1]==='td1'))
  assert.ok(calls.some(x=>x[0]==='avaliacoes.ano_letivo'&&x[1]===2026))
  await assert.rejects(readDocumentGradeNotes(fake(true),'s1','td1',2026,['m1']),/incompleta/)
})
test('both administrative document endpoints propagate model columns and per-offering grades', () => {
  for(const route of ['mini-pauta','pauta-trimestral']){
    const src=readFileSync(new URL('../../src/app/api/secretaria/turmas/[id]/'+route+'/route.ts',import.meta.url),'utf8')
    assert.match(src,/componentesPorTrimestre/);assert.match(src,/readDocumentGradeNotes\(supabase, escolaId, turmaDisciplina.id/)
    assert.match(src,/buildLegacyDocumentTerms\(notasRows, modelo\)/)
    assert.match(src,/loadMarkedDocumentRows/)
  }
  const pdf=readFileSync(new URL('../../src/templates/pdf/ministerio/PautaTrimestralV1.tsx',import.meta.url),'utf8')
  assert.match(pdf,/metadata.componentesPorTrimestre/);assert.match(pdf,/notas.componentes\[code\]/)
})

test('pauta geral reads the published offering model and never filters MAC/NPT only', () => {
  const src=readFileSync(new URL('../../src/lib/pedagogico/pauta-geral.ts',import.meta.url),'utf8')
  assert.match(src,/buildLegacyDocumentTerms\(\s*notasPorDisciplina/)
  assert.match(src,/documentGradeColumns\(\s*modelo/)
  assert.match(src,/turmaDisciplinaId,/)
  assert.doesNotMatch(src,/\["MAC", "NPT"\]\.includes/)
  assert.doesNotMatch(src,/GradeEngine/)
  assert.match(src,/modelo\.tipo !== "trimestral"/)
})
test('document pending counts only the selected trimester end to end', () => {
  const client=readFileSync(new URL('../../src/components/secretaria/DocumentosOficiaisBatchClient.tsx',import.meta.url),'utf8')
  assert.match(client,/trimestreSelecionado/)
  assert.match(client,/params\.set\("trimestre", String\(trimestreSelecionado\)\)/)
  assert.match(client,/needsPeriod && periodScope === currentPeriodScope/)
  assert.match(client,/if \(needsPeriod && !trimestreSelecionado\) \{[\s\S]*?setTurmas\(\[\]\)[\s\S]*?return;[\s\S]*?fetch\(/)
  assert.match(client,/useEffect\(\(\) => \{ if \(!downloadsOnly\) void loadPeriodos\(\); \}, \[downloadsOnly, loadPeriodos\]\)/)
  for(const route of ['turmas/route.ts','turmas/[id]/pendencias/route.ts']){
    const src=readFileSync(new URL('../../src/app/api/secretaria/documentos-oficiais/'+route,import.meta.url),'utf8')
    assert.match(src,/term: trimestre/)
    assert.match(src,/p_term:trimestre/)
  }
  const sql=readFileSync(new URL('../../../../supabase/ops/candidates/pedagogical_pauta_revalidation_v2.sql',import.meta.url),'utf8')
  assert.match(sql,/document_gaps_v2\(s uuid,y uuid,classes uuid\[\],detail boolean,term int/)
  assert.match(sql,/klasse_pedagogical_document_classes_v2/)
  assert.match(sql,/secretaria_financeiro/)
  assert.match(sql,/diretor_pedagogico/)
})
