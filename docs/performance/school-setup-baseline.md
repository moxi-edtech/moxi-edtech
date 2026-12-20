# Baseline — runtime do setup escolar (Sprint 0)

Base: branch `perf/school-setup-runtime-consolidation`, dependente da PR #596.
Objectivo: medir antes de optimizar. Nenhuma alteração de autorização, contrato
ou payload faz parte deste sprint.

## Ambiente

- Homologação com dados sintéticos ou cópia anonimizada tipo Zinga.
- **Nunca produção.**
- Sessão de um admin escolar sintético.
- `SETUP_PERF_TELEMETRY=1` para emitir `Server-Timing`, `X-Setup-Telemetry` e
  logs JSON `school_setup_request`.

## 1. Chamadas e fases por request

Com a telemetria activa, cada resposta inclui:

```text
Server-Timing: auth;dur=..., access;dur=..., loader;dur=...,
               setup_state_rpc;dur=..., readiness_rpc;dur=..., total;dur=...
X-Setup-Telemetry: rpc=...;table=...;auth=...
```

O log correspondente traz `phases`, `counters` e `meta` (`ano_letivo`,
`action`, `turmas`). Guardar os valores por endpoint:

| Endpoint | RPCs | Tabelas | Auth | p50 | p95 | Observações |
|---|---:|---:|---:|---:|---:|---|
| `setup/state` | | | | | | |
| `setup/status` | | | | | | |
| `setup/auto-resolve` (horários) | | | | | | `turmas=` |

## 2. Planos SQL

```bash
psql "$DATABASE_URL" \
  -v escola_id=<uuid> \
  -v ano_letivo=2026 \
  -f supabase/ops/perf/school_setup_runtime_baseline.sql
```

O script é `BEGIN READ ONLY`. Regista:

- dimensão das tabelas lidas;
- `EXPLAIN (ANALYZE, BUFFERS, VERBOSE)` do core e do wrapper de prontidão;
- `pg_stat_statements` e `pg_stat_user_functions` filtrados;
- instruções para medir `get_setup_state` com uma sessão sintética.

Guardar os planos relevantes em `docs/performance/evidence/school-setup/`.

## 3. Carga

```bash
BASE_URL=http://127.0.0.1:3001 \
ESCOLA_ID=<uuid> \
SESSION_COOKIE='sb-...-auth-token=...' \
k6 run scripts/perf/school-setup-load.k6.js
```

Cenário padrão: `state` + `status`, 1 → 5 → 20 VUs. O cenário de escrita só
corre com `RUN_AUTO_RESOLVE=1` e deve ser usado apenas em homologação
descartável.

## 4. Metas iniciais

| Indicador | Meta |
|---|---:|
| Prontidão (RPC) p95 | ≤ 300 ms |
| `setup/state` sem cache p95 | ≤ 800 ms |
| `setup/state` com cache p95 | ≤ 200 ms |
| Geração base de horários, 27 turmas | ≤ 2 s |
| Duplicações sob concorrência | 0 |
| Violações de isolamento | 0 |

As metas são hipóteses de engenharia. Não assumir ganhos percentuais antes de
comparar com o baseline.

## 5. Duplicações sob concorrência

Depois de executar `auto-resolve` com 2+ VUs:

```sql
SELECT escola_id, turma_id, count(*)
FROM public.horario_versoes
WHERE status = 'publicada'
GROUP BY 1, 2
HAVING count(*) > 1;

SELECT versao_id, slot_id, count(*)
FROM public.quadro_horarios
GROUP BY 1, 2
HAVING count(*) > 1;
```

Qualquer linha devolvida bloqueia o Sprint 1 até ser explicada.

## Limitações

- Mede o runtime real do Next.js e do Supabase, mas não prova experiência de
  produção.
- A telemetria adiciona overhead mínimo; comparar sempre com o mesmo ambiente.
- `setup/status` é um adapter legado e inclui duas queries extra fora do loader.
- Dados reais de alunos não entram nesta medição.
