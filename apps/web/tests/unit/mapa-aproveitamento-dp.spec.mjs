import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

// Director Pedagógico não conseguia gerar nenhum dos mapas (2026-12-21):
// o RPC lia vw_boletim_por_matricula, cujo predicado resolve a autoridade
// institucional por linha só para o DP — timeout de 8s numa só turma do
// Zinga (26.199 linhas na MV). A autorização exacta já acontece uma vez
// no RPC; a leitura passa a ser directa na MV.
const candidato = readFileSync(
  new URL('../../../../supabase/ops/candidates/mapa_aproveitamento_dp_timeout_v2.sql', import.meta.url),
  'utf8',
)
const rota = readFileSync(
  new URL('../../src/app/api/secretaria/relatorios/mapa-aproveitamento/route.ts', import.meta.url),
  'utf8',
)

describe('mapa de aproveitamento sem timeout para o Director Pedagógico', () => {
  it('candidato parte do corpo exacto de produção', () => {
    assert.match(candidato, /b95b264549326b19f9a485f488bb98cf/)
    assert.match(candidato, /MAPA_APROVEITAMENTO_V2_BASELINE_CHANGED/)
  })

  it('autorização exacta uma vez, leitura directa na MV', () => {
    assert.match(candidato, /assert_pedagogical_writer_turma\(p_escola_id,'reports\.academic',p_turma_id,false\)/)
    assert.match(candidato, /JOIN internal\.mv_boletim_por_matricula vbm/)
    assert.doesNotMatch(candidato, /JOIN public\.vw_boletim_por_matricula/)
    assert.doesNotMatch(candidato, /pedagogical_grade_view_allowed\(/)
  })

  it('allowed_aluno do DP preservado por aluno distinto, não por linha', () => {
    assert.match(candidato, /turma_matriculas AS MATERIALIZED/)
    assert.match(candidato, /NOT v_dp OR cc_security\.allowed_aluno\(p_escola_id, m\.aluno_id\)/)
  })

  it('Director Geral admitido no mesmo ecrã e índice por turma na MV', () => {
    assert.match(candidato, /ARRAY\['admin_escola', 'secretaria', 'diretor'\]/)
    assert.match(candidato, /ix_mv_boletim_escola_turma_matricula/)
    assert.match(candidato, /REVOKE ALL ON FUNCTION public\.gerar_mapa_aproveitamento_turma\(uuid,uuid,uuid\) FROM PUBLIC, anon/)
  })

  it('rota não expõe mensagem crua do RPC ao utilizador', () => {
    assert.doesNotMatch(rota, /rpcError\.message/)
    assert.match(rota, /Não foi possível gerar o mapa de aproveitamento/)
    assert.match(rota, /Não foi possível gerar o mapa estatístico/)
  })
})
