# Sprint 3 — uma fonte de métricas para setup e prontidão

Base: `perf/school-setup-runtime-consolidation`, dependente da PR #596.

## Problema

`loadSchoolSetup` chamava `get_setup_state` e
`get_school_operational_readiness` em sequência. As duas funções liam e
classificavam as mesmas tabelas: períodos, avaliação, currículo, turmas e
matrículas. A prontidão fazia ~30 statements; o setup repetia parte deles.

## Arquitectura

```text
prontidão core (uma execução)
        │
        ▼
school_setup_metrics_core  ── adapta setup_state a partir do mesmo payload
        │
        ├── get_school_operational_readiness  (contrato antigo)
        ├── get_setup_state                   (contrato antigo)
        └── get_school_setup_overview         (novo: setup_state + prontidão)
```

- `klasse_private.school_setup_metrics_core` chama
  `school_operational_readiness_core` **uma vez** e deriva o payload legado de
  setup a partir de `badges`/`metrics`.
- `get_setup_state` é agora um adapter: mesma guarda de tenant/papel, mesmo
  payload, sem scans independentes.
- `get_school_operational_readiness` mantém contrato, guarda e grants.
- `get_school_setup_overview` devolve `{ setup_state, operational_readiness }`
  numa só chamada.

`loadSchoolSetup` passa a chamar `get_school_setup_overview`. Se a RPC ainda não
existir no ambiente, cai para `get_setup_state` e marca a prontidão como
indisponível — o setup continua visível.

## Chamadas e scans

| Fluxo | Antes | Depois |
|---|---|---|
| Estado + prontidão | 2 RPCs pesadas, scans duplicados | 1 RPC: prontidão + 3 leituras pequenas |
| `get_setup_state` isolado | ~10 leituras próprias | prontidão core + 3 leituras pequenas |
| `get_school_operational_readiness` | inalterado | inalterado |

As três leituras pequenas no adapter são: ano letivo, agregado de períodos
(sobreposição/pesos/trava) e existência de currículo draft. São usadas para
preservar exactamente os blockers e o `next_action` antigos.

## Contratos preservados

- `get_setup_state` devolve `ok`, `escola_id`, `ano_letivo`, `stage`, `badges`,
  `blockers` e `next_action` com os mesmos códigos, textos e `fix_cta`.
- A guarda de `get_setup_state` continua a exigir tenant + papéis
  `admin_escola|secretaria|admin`.
- `get_school_setup_overview` usa a guarda da prontidão (sessão viva, SA ou
  papéis admin/secretaria/financeiro), porque devolve também a prontidão.
- Nenhum grant foi alargado: overview fica para `authenticated` e
  `service_role`; setup continua apenas para `authenticated`.

## Validação local

Migração aplicada numa base descartável com a prontidão stub. Verificado:

- sem draft: `stage=SETUP_AVALIACAO_OK`, `next_action=APPLY_PRESET`, blockers
  `NO_CURRICULO_DRAFT`, `NO_CURRICULO_PUBLISHED`, `NO_TURMAS`;
- overview devolve `setup_state` e `operational_readiness` no mesmo payload;
- após criar draft: `stage=SETUP_CURRICULO_DRAFT_OK` e
  `next_action=PUBLISH_CURRICULO`;
- guarda autenticada do overview aceita a escola e os papéis sintéticos.

## Riscos e limites

- A prontidão core continua a ser o custo dominante. Este sprint elimina a
  duplicação, não o custo intrínseco.
- `get_setup_state` isolado fica mais caro do que antes, porque inclui a
  prontidão. É usado sobretudo por `config_commit`, não pelo caminho quente.
- O adapter mantém a semântica antiga de `curriculo_draft_ok` (só `draft`). Uma
  escola com currículo publicado e sem linha draft continua a receber
  `APPLY_PRESET`, tal como antes. Corrigir isso exige decisão de produto.
- Como `setup_state` deriva da prontidão, uma falha da prontidão core deixa o
  setup indisponível. O fallback de `loadSchoolSetup` cobre a ausência da RPC de
  overview, não uma falha do núcleo partilhado.
- Sem materialized views nem cache nesta fase.

## Reversão

A migração anterior de `get_setup_state` pode ser reaplicada para voltar ao
cálculo independente. As funções novas são aditivas; `loadSchoolSetup` tem
fallback para a RPC antiga.
