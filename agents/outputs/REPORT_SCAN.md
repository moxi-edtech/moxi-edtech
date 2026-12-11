# KLASSE — Codex Scan Report
contrato_versao: 2.0.0
run_timestamp: 2026-12-11T20:52:41.125Z
run_id: b6620000-0000-4000-8000-000000000001
commit: 788ebbee5fd944a4881faafc1035c0c647509585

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

can_merge: false. Revisão dirigida do delta, não auditoria global das rotas
nem homologação de paridade. O scanner legado incompatível não foi reutilizado
como autoridade para declarar PASS.

## Blockers activos
Sem novo finding de violação com evidência completa emitido neste delta.
Pendências de aceitação: DP662-HOSTED, DP662-SCAN, DP662-TYPES, DP662-AUTHORITY,
registadas em WARN_REGISTRY.md com ticket #662. O contrato completo continua pendente.

## Findings
Nenhum finding formal de violação emitido. Não reavaliadas todas as queries e limites
legados das rotas, matrizes de MVs, writers, RLS de domínio, exports ou storage.
A ausência de findings neste delta não significa ausência de problemas no backend.

## Regressões
REPORT_SCAN_LAST_PASS.json inexistente: sem regressões formais a reportar.
Oitenta testes dirigidos existentes aprovados; não equivalem a regressão integral.

## Excepções activas
Nenhuma nova excepção. Aprovação a2f761e4 cobre somente a contenção anterior.
c6620000-0000-4000-8000-000000000001 é proposta pendente de contrato SQL.

## Evidências
Oito testes novos executam guard, snapshot, projecção docente e GET existente.
PG17 executa o candidato do leitor com baseline exacta e helpers reais de polo,
sobre schema/autoridade reduzidos. Gates/sessão/tenant/polo/actor/zero/legado verificados.
SQL remoto apenas SELECT de catálogo. Lint: zero erros, três avisos legados.
Typecheck integral não aprovado por seis imports locais ausentes de Provas;
nenhum erro reportado nos ficheiros alterados após a correcção tipada de RPC.
Nenhuma instalação de candidato, habilitação de gate, merge ou deploy.
Documento completo: docs/security/pedagogical-canonical-backend-662.md.
