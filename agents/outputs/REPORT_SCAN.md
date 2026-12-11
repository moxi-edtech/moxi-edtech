# KLASSE — Codex Scan Report
contrato_versao: 2.0.0
run_timestamp: 2026-12-11T20:17:35.177Z
run_id: a2f761e4-83a9-4c6d-b290-5d25e9037a81
commit: 215efa170

## Sumário
| Severidade | Total | Bloqueantes |
|---|---|---|
| CRITICAL | 0 | 0 |
| HIGH | 0 | 0 |
| MEDIUM | 0 | 0 |
| LOW | 0 | 0 |
| REGRESSION | 0 | 0 |

## Veredito
WARN

Escopo: apenas incremento aprovado de contenção RLS da #662. Não é auditoria global.
can_merge: false. A bateria PG17 passou; não há homologação autenticada remota.

## Blockers activos
Sem finding bloqueante novo demonstrado neste escopo. DP662-HOSTED e DP662-SCAN
impedem declarar PASS; tickets e responsáveis em WARN_REGISTRY.md.

## Findings
Nenhum finding de violação com evidência completa emitido neste incremento.
As seis entradas LOW/VALIDATED do scanner legado são verificações de presença,
não findings válidos segundo o contrato 2.0.0. Não são convertidas em PASS.

## Regressões
REPORT_SCAN_LAST_PASS.json ausente; não há regressões a reportar.
Não se infere ausência de regressão do produto a partir das fixtures reduzidas.

## Excepções activas
Nenhuma nova excepção aplicada. Aprovação específica: commit 215efa170.

## Evidências e limites
SQL idêntico ao diff aprovado; quinze policies exercitadas no PG17 local.
Claims simuladas, tabelas mínimas e helpers existentes: bloqueio DP, leituras,
outro tenant, profile divergente, remoção de vínculo, legado, multi-vínculo,
papel DB do worker, predecessor ausente e reaplicação rejeitada.
Catálogos de produção/homologação consultados em modo leitura; não houve DDL remoto.
CI integral, JWT real, escritores/auditoria/worker completos e p95 pendentes.
Detalhes: docs/security/pedagogical-direct-write-containment-662.md.
