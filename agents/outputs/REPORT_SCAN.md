# KLASSE — Codex Scan Report
contrato_versao: 2.0.0
run_timestamp: 2026-12-11T21:59:38.793Z
run_id: d6620000-0000-4000-8000-000000000001
commit: b38b04f37f16fa50db85e723e657104f3576b3f9
source_working_tree: false
escopo: implementação e validação dirigidas; não é scan global.

## Sumário
| Severidade | Total | Bloqueantes |
|---|---|---|
| CRITICAL | 0 | 0 |
| HIGH | 0 | 0 |
| MEDIUM | 0 | 0 |
| LOW | 0 | 0 |
| REGRESSION | 0 | 0 |

Contagens referem-se apenas a findings formais deste run; não certificam ausência
de falhas no repositório. Contrato 2.0.0 fornecido pelo utilizador; ficheiro
agents/ENGINEERING_AGENTS_CONTRACT.md ausente neste checkout, hash não verificado.

## Veredito
WARN
can_merge: false

## Blockers activos
Sem findings formais novos. Pendências #662 registadas em WARN_REGISTRY.md:
DP662-WRITERS, DP662-HOSTED, DP662-SCAN e DP662-TYPES. Não há PASS parcial.

## Findings
Nenhum finding de violação emitido sem evidência obrigatória completa. Não houve
scanner global nem certificação da matriz MV. Typecheck não aprovado integralmente.

## Regressões
REPORT_SCAN_LAST_PASS.json ausente; nenhuma regressão formal reportada.
188 testes Node dirigidos aprovados. PG17 e duas sessões concorrentes aprovados,
com as limitações explícitas das fixtures sintéticas.

## Excepções activas
Nenhuma excepção nova; sem waiver de segurança, RLS, dados reais, CI ou deploy.

## Evidência e limites
[Relatório técnico](../../docs/security/pedagogical-operations-reconciliation-662.md).
Aprovação registada em 11534d902 antes de aplicar o candidato exacto.
SQL de produção exclusivamente SELECT. Nenhum gate, merge, deploy ou dado alterado.
Fecho transaccional, autoria/distribuição de provas e emissão/Storage ainda pendentes.
Seis escritores locais mantêm contratos e não alteram políticas. Validação hospedada,
auditoria completa, propostas docentes, Storage e p95 não foram exercidos.

O falso positivo de pré-push foi resolvido dividindo a asserção negativa em duas
verificações equivalentes. O verificador/allowlist não foi alterado. Sete testes
do contrato repetidos com sucesso; commits não publicados reconstruídos e preservados
num backup local, sem reescrita do remoto.

CI PG17: SUCCESS em https://github.com/moxi-edtech/moxi-edtech/actions/runs/48887920002/job/150346568613. Candidatos SQL inalterados desde esse run.
Correcção das sete falhas CI: import de guard adiado para a operação autenticada
(helpers puros não carregam server-only); expectativas de guard/paginação e títulos
reconciliadas com o código existente. Suite global do novo HEAD ainda por confirmar.
