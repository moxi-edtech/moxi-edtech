# Sprint 1 — geração base de horários sem N+1

Base: `perf/school-setup-runtime-consolidation`, dependente da PR #596.

## Problema

`auto-resolve` de horários fazia, por turma:

1. leitura de versão publicada;
2. `ensure_horario_versao`;
3. leitura de `turma_disciplinas`;
4. leitura/insert de `horario_slots`;
5. `upsert_quadro_horarios_versao_atomic`.

Com 27 turmas eram ~130–160 chamadas da aplicação ao Supabase, sem transacção
global. O trabalho de cálculo em JS é barato; o custo era o transporte.

## Mudança

Duas RPCs novas, uma leitura e uma escrita:

- `prepare_base_horarios(escola)` — garante os slots padrão por turno (uma vez),
  devolve turmas, versões publicadas, disciplinas elegíveis e slots.
- `apply_base_horarios_bulk(escola, payload)` — adquire a mesma exclusão
  escolar (`horarios:<escola>`) usada pelo escritor canónico, reutiliza um
  rascunho existente ou cria um, e chama
  `upsert_quadro_horarios_versao_atomic` por turma dentro da mesma transacção.

O algoritmo de distribuição (`buildBaseHorarioAssignments`) não mudou. Só o
transporte mudou: o payload é construído em JS (`buildBaseHorariosPayload`) e
enviado numa única chamada.

## Chamadas esperadas

| Fluxo | Antes | Depois |
|---|---:|---:|
| 27 turmas, horários | ~130–160 | 2 (+ auth) |

Sem contar autenticação, que continua a ser optimizada no Sprint 2.

## Concorrência e idempotência

- `apply_base_horarios_bulk` usa `horario_guard_row_lock`, a mesma chave de
  exclusão do escritor canónico e dos triggers. Escritas concorrentes recebem
  `HORARIO_RETRY`; a rota devolve 409.
- `ux_horario_versoes_publicada` já garante no máximo uma versão publicada por
  escola/turma.
- Se outra execução publicar entre `prepare` e `apply`, a turma é ignorada
  (`skipped=published`).
- Reexecutar a mesma operação não cria nova versão publicada.

## Comportamento que muda

- A geração passa a ser **tudo-ou-nada**. Antes, uma turma inválida era ignorada
  e as restantes seguiam. Agora a transacção reverte e a rota devolve o erro.
- Turmas sem disciplinas ou sem slots não criam rascunho vazio.
- Rascunhos existentes são reutilizados em vez de criar um novo por execução.

## Validação em homologação

```bash
# 1. Funções e idempotência (rollback no fim)
psql "$DATABASE_URL" -v escola_id=<uuid> \
  -f supabase/ops/tests/school_base_horarios_bulk_homolog.sql

# 2. Contagem de chamadas e latência
SETUP_PERF_TELEMETRY=1 RUN_AUTO_RESOLVE=1 \
BASE_URL=... ESCOLA_ID=<uuid> SESSION_COOKIE=... \
k6 run scripts/perf/school-setup-load.k6.js

# 3. Duplicados
psql "$DATABASE_URL" -v escola_id=<uuid> -v ano_letivo=2026 \
  -f supabase/ops/perf/school_setup_runtime_baseline.sql
```

Esperado: `X-Setup-Telemetry` com `rpc=4` ou menos no cenário de horários
(auth + resolução de escola + prepare + apply), p95 ≤ 2 s para 27 turmas e
zero linhas nas consultas de duplicados.

## Reversão

A rota pode voltar ao caminho antigo sem alterar schema. As duas RPCs novas são
aditivas; não removem nem alteram funções existentes. A migração pode ficar
aplicada sem ser usada.

## Riscos a confirmar em homologação

- `prepare_base_horarios` cria slots padrão. Confirmar que nenhuma escola tem
  slots parciais por turno (só cria quando o turno não tem nenhum).
- O payload pode chegar a centenas de itens por turma; o escritor canónico
  rejeita mais de 500 itens por turma. Medir o maior caso real.
- A transacção única pode ser mais longa; medir locks e tempo total com
  `pg_stat_activity` durante o cenário de 2 VUs.
