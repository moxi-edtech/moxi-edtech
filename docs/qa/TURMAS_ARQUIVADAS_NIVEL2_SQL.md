# Turmas arquivadas — Nível 2 (contratos SQL): auditoria, sem aplicação

Data: 2026-12-24 · Base: `main` 69973a8 (#909)
Âmbito desta PR: Nível 1 (leitores TS) + Nível 3 (guarda CI/testes).
**Nenhum SQL foi aplicado** e nenhum dado foi tocado. Este documento é a
auditoria do Nível 2 para decisão/aplicação posterior, com ordem própria.

## 1. `internal.mv_turmas_para_matricula` / `vw_turmas_para_matricula`

- A view pública (`supabase/migrations/20260321060000_vw_turmas_access_fix.sql`)
  selecciona de `internal.mv_turmas_para_matricula` sem filtro de
  `status_validacao`; expõe a coluna (logo consumidores podem filtrar).
- A definição da MV **não está nas migrações do repo** — só o refresh
  (`20260310000027_fix_refresh_mv_turmas.sql`). Não é possível confirmar
  em código se a MV inclui arquivadas; provado que inclui rascunhos
  (secretaria trata-os).
- Consumidores fechados nesta PR por filtro próprio: `secretaria/turmas`
  (default exclui arquivado, mantém rascunho) e `turmas/page` (ativo).
- Consumidores ainda dependentes da MV: `secretaria/admissoes/vagas`
  (item 16 da auditoria, fora do âmbito Nível 1), `rectify-class`
  (by-id), `school-intelligence` (filtra em memória depois).
- Fecho recomendado (SQL, com ordem): recriar a MV excluindo
  `status_validacao='arquivado'` (manter rascunho — gestão/admissões
  precisam dele) **ou** filtrar em cada consumidor restante. Excluir na
  MV é SSOT, mas exige confirmar primeiro, em produção, a definição
  actual da MV e os consumidores que esperam arquivadas.

## 2. `get_turmas_pedagogico_stats` (item 21)

- Definição no repo (`20260508133000_..._alias.sql`): `FROM turmas t
  WHERE t.escola_id = p_escola_id` — sem ano, sem status; o CTE
  `desescoberta_stats` idem. `SECURITY DEFINER` sem `search_path`
  fixado na definição lida.
- Nesta PR a rota `admin/turmas/stats-pedagogicos` filtra o resultado
  para turmas activas do ano lectivo activo (superfície fechada).
- Fecho recomendado (SQL): `WHERE t.escola_id = p_escola_id AND
  t.status_validacao = 'ativo'` (+ ano activo) nos dois sítios, fixar
  `search_path`, rever ACL — candidato com preflight do predecessor,
  aplicado uma vez com ordem. Até lá a RPC continua a calcular sobre
  arquivadas (custo, não exposição).

## 3. `klasse_pedagogical_document_classes_v2`

- Fragmento lido (`pedagogical_document_readers.sql`): status vai no
  JSON, WHERE não visível. Caminho pedagógico de documentos oficiais
  **por confirmar**; o caminho secretaria foi fechado nesta PR.
- Acção: ler definição completa em produção/repo e confirmar
  `status_validacao='ativo'` no WHERE antes de declarar fechado.

## 4. `school_grade_progress_read(_v2)` / `grade_deadline_digest_*`

- Candidatos em `supabase/ops/candidates/`: `t.status_validacao='ativo'`
  entra num booleano de elegibilidade, não num WHERE visível. Linhas de
  arquivadas podem voltar e ser contadas por consumidores que não
  filtram elegibilidade (`grade-progress-teachers.ts` não filtra status).
- Acção: confirmar consumidores tratam `eligible=false` como exclusão
  total (contagens incluídas) ou mover para WHERE. Não reaplicar
  candidatos já aplicados sem preflight.

## 5. Não lidos / indeterminados

- `vw_admin_pending_turmas_count`, contagens super-admin
  (`turmas_total`), `document_gaps_v2`: definições não lidas nesta
  auditoria. `admin/dashboard/pending-turmas-count` deve ser cruzado
  com a definição da view antes de qualquer conclusão.
- Contagens de produção por escola (arquivadas com vínculos/professor/
  horário publicado): não obtidas — leitura Supabase recusada na sessão
  da auditoria. Nível 0 (dados) continua pendente de ordem e leitura.

## Ordem sugerida para o Nível 2

1. Leitura produção: definição MV + contagens arquivadas por escola.
2. Candidato SQL único (MV + stats + document_classes se confirmado),
   preflight de predecessor, aplicação uma vez, readback.
3. Consumidores TS restantes (`admissoes/vagas`) alinhados no mesmo ciclo.
