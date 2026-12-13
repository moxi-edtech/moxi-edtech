# WARNs operacionais activos — AppyPay

## Reconciliação de operações #662 — execução aprovada

| WARN ID | Regra | Ficheiro | Ticket | Responsável | Prazo |
|---|---|---|---|---|---|
| DP662-WRITERS | Contrato de PASS: paridade backend integral | docs/security/pedagogical-operations-reconciliation-662.md | #662 | Engenharia | Antes da promoção |

DP662-OPERATIONS-RLS resolvido para preparação local: aprovação d6620000-0000-4000-8000-000000000001
registada no commit 11534d902; SQL exacto testado em PG17. Sem instalação remota.
DP662-WRITERS: fecho transaccional, autoria/distribuição de provas e emissão/Storage
oficial continuam pendentes; percursos completos de regimes/misto/trocas não foram
homologados com todos os triggers/propostas. 188 testes Node e PG17 local/CI dirigidos não
equivalem a paridade integral ou autorização de rollout. Lint: sete avisos any já
existentes nos serviços de alunos e lista nominal, nenhum erro dirigido.

## Autoridade e contratos #662 — 11/12/2026

| WARN ID | Regra | Ficheiro | Ticket | Responsável | Prazo |
|---|---|---|---|---|---|
| DP662-TYPES | Contrato de PASS: validação integral | apps/web/src/components/provas/RichQuestionEditor.tsx | #662 | Engenharia | Antes do gate global |

DP662-AUTHORITY resolvido para preparação local: APPROVE recebido e registado no
commit a94c22838. Candidato exacto com doze gates false executado e verificado em
PG17; catálogo/parser/guards reconciliados; 19 payloads SQL validados pelo parser TS.
Contenção, leitor SQL e gates continuam candidatos não instalados remotamente.
Homologação autenticada e writers por domínio permanecem em DP662-HOSTED, ticket #662.
DP662-TYPES: typecheck sem erros reportados nos ficheiros alterados, mas sem PASS
integral: mathlive, @tiptap/react, @tiptap/starter-kit, @tiptap/pm/state,
@tiptap/pm/view e katex ausentes na instalação local. Oito testes novos, oitenta
regressões e fixture PG17 do leitor passaram; DP662-HOSTED permanece pendente.

## Incremento de contenção #662 — 11/12/2026

| WARN ID | Regra | Ficheiro | Ticket | Responsável | Prazo |
|---|---|---|---|---|---|
| DP662-HOSTED | Contrato de PASS: homologação autenticada | supabase/ops/candidates/pedagogical_direct_write_containment.sql | #662 | Engenharia | Antes da promoção |
| DP662-SCAN | Formato de evidência obrigatório | agents/scripts/codex-scan-v2.ts | #662 | Engenharia | Antes do gate global |

DP662-HOSTED: bateria PG17 reduzida aprovada; JWT real, Data API, escritores,
auditoria, concorrência e worker completo ainda pendentes. Não há medição de p95.
DP662-SCAN: o scanner legado produz campos/status incompatíveis com o contrato
2.0.0 e não cobre o candidato. A ausência de entradas HIGH/CRITICAL não é PASS.

Pendências de validação; não são findings de violação sem evidência de código.

| WARN ID | Regra | Ficheiro | Ticket | Responsável | Prazo |
|---|---|---|---|---|---|
| APY-003 | Contrato de PASS: limites de prova | docs/financeiro/appypay.md | docs/financeiro/appypay.md#ativação-pendente | gundja | Antes da ativação |
| APY-004 | Contrato de PASS: cobertura integral | agents/outputs/PERFORMANCE_GATE.md | agents/outputs/PERFORMANCE_GATE.md#veredito | Engenharia | Antes do merge |
| APY-007 | Qualidade: lint existente | apps/web/src/app/api/aluno/financeiro/route.ts | docs/financeiro/appypay.md#portal-do-aluno--propinas-serviços-e-emolumentos-2026-10-29 | Engenharia | Antes do gate global |

## Resolvidos

APY-001: aprovação a1338163-1df9-4a14-9f79-ff677e5f3e84; SQL aplicado e verificado em 2026-10-28.

APY-002: em 2026-10-29, build completo Next.js com validação de tipos e 182 páginas aprovado. Lint separado e 19 testes aprovados. Sem alterações no lockfile. Não substitui o fluxo publicado com provedor.

APY-005 resolvido em 2026-10-29: aprovação cf8dc48d-6b39-47d3-af87-410afcf95ddb, commit 5914e1c46, migration 20261029121743 aplicada e verificada. APY-004 agora inclui o bloqueio global confirmado em REPORT_SCAN.md, além dos candidatos ainda não certificados.

## Auditoria dirigida do Balcão — 2026-11-05

| WARN ID | Regra | Ficheiro | Ticket | Responsável | Prazo |
|---|---|---|---|---|---|
| AUT006-HOSTED | Contrato de PASS: prova autenticada | apps/web/tests/balcao-actions-ui-postgres.integration.ts | docs/ops/auditoria-balcao-secretaria-20261105.md#tickets-de-validação-pendentes | Engenharia | Antes do release |
| AUT006-LINT | Qualidade: lint do escopo | apps/web/src/hooks/useRematriculaBalcao.ts | docs/ops/auditoria-balcao-secretaria-20261105.md#tickets-de-validação-pendentes | Engenharia | Antes do gate global |

AUT006-HOSTED: o percurso guiado e a frequência EJA foram exercidos localmente em `docs/ops/balcao-experiencia-guiada-20261105.md`; mantém-se pendente a sessão autenticada hospedada e o ciclo pagamento → rematrícula → recibo. Lint deste novo escopo: cinco ficheiros de produção, zero avisos; AUT006-LINT anterior mantém o restante escopo legado.
