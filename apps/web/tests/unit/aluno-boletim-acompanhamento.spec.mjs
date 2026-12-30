import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Notes from '../../src/lib/aluno/boletimNotas.ts';
const { loadBoletimAcompanhamento } = Notes.default ?? Notes;
const scope = { escolaId: 'school', alunoId: 'student', matriculaId: 'enrollment', turmaId: 'class' };
test('paid progress uses exact scope and numeric entries, including zero', async () => {
  const db = { async rpc(name, args) {
    assert.equal(name, 'aluno_boletim_acompanhamento');
    assert.deepEqual(args, {p_escola_id:'school',p_aluno_id:'student',p_matricula_id:'enrollment',p_turma_id:'class'});
    return {error:null,data:[
      {disciplina_id:'mat',disciplina_nome:'Matemática',avaliacao_nome:'MAC',avaliacao_tipo:'MAC',trimestre:1,nota:0},
      {disciplina_id:'mat',disciplina_nome:'Matemática',avaliacao_nome:'NPP',avaliacao_tipo:'NPP',trimestre:1,nota:16}
    ]};
  }};
  const rows = await loadBoletimAcompanhamento(db,scope);
  assert.deepEqual(rows[0].avaliacoes.map(x=>x.nota),[0,16]);
});
test('denial and malformed response fail closed, legitimate empty list is distinct', async () => {
  for(const result of [{error:{code:'42501'},data:null},{error:null,data:null},{error:null,data:[{disciplina_id:'mat',trimestre:1,nota:null}]}]) {
    await assert.rejects(loadBoletimAcompanhamento({rpc:async()=>result},scope));
  }
  assert.deepEqual(await loadBoletimAcompanhamento({rpc:async()=>({data:[],error:null})},scope),[]);
});
test('only the progress routes use the dedicated projection; official notes remain publication gated', () => {
  const read = p => readFileSync(new URL('../../src/'+p,import.meta.url),'utf8');
  for(const p of ['app/api/aluno/boletim/route.ts','app/api/aluno/boletim/pdf/route.ts']) {
    assert.match(read(p),/loadBoletimAcompanhamento/);
    assert.match(read(p),/checkBoletimAccess/);
  }
  assert.doesNotMatch(read('app/api/aluno/minhas-notas/route.ts'),/loadBoletimAcompanhamento/);
  assert.match(read('app/api/aluno/minhas-notas/route.ts'),/aluno_trimestres_publicados/);
  assert.match(read('lib/aluno/boletimPdf.ts'),/não substitui pauta ou certificado oficial/i);
});
