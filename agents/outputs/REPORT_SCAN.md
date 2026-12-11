# KLASSE — Codex Scan Report
contrato_versao: 2.0.0
run_timestamp: 2026-12-11T21:05:13.049Z
run_id: c6620000-0000-4000-8000-000000000001
commit: a94c22838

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

can_merge: false. Revisão dirigida do candidato aprovado e da sua paridade com
parser/guards; não é auditoria global ou homologação do backend completo.

## Blockers activos
Sem novo finding de violação com evidência completa neste incremento.
DP662-HOSTED, DP662-SCAN e DP662-TYPES mantêm a aceitação global pendente;
tickets e responsáveis em WARN_REGISTRY.md. DP662-AUTHORITY resolvido para
preparação local com a aprovação a94c22838.

## Findings
Nenhum finding formal emitido. Não reavaliados os writers, RLS de cada domínio,
storage, matrizes de MVs ou todas as queries legadas. Não inferir segurança
integral da ausência de findings neste escopo.

## Regressões
REPORT_SCAN_LAST_PASS.json ausente; nenhuma regressão formal a reportar.
Oitenta testes dirigidos existentes passaram; não são regressão integral.

## Excepções activas
Nenhuma nova excepção. Aprovação exacta c6620000 permite o candidato e a
reconciliação local do parser/guards; não permite SQL em produção ou activar gates.

## Evidências
SQL idêntico ao diff aprovado, SHA256 d4ae88a6c6bbff4467bfe65c226d7ba94b9b4c3ee5b11e98ad89a5e422fae0a8.
Doze colunas boolean NOT NULL DEFAULT false; defaults preservam snapshots antigos.
Treze testes de execução Node e oitenta regressões dirigidas passaram.
PG17 verifica cada gate, quatro dependências, owner/ACL/assinatura, RLS, sessão,
rotação, suspensão, escola, vínculo, papéis legados e negação de escrita cliente.
Dezanove snapshots produzidos pelo SQL da fixture aceites pelo parser TS real;
bateria repetida após replay recusado. Preflight rejeita ausência de contenção
e ACL com escrita authenticated. Nenhum dado/SQL remoto alterado.
Fixture com sessão reduzida e auth.uid simulado: não é JWT assinado nem writer E2E.
ESLint dos três ficheiros de aplicação sem erros/avisos; typecheck integral ainda
limitado por seis imports locais ausentes de Provas, fora dos ficheiros alterados.
Produção mantém hash predecessor, onze colunas e zero policies de contenção deste
candidato; o preflight impede a instalação actual. Não houve merge ou deploy.
Detalhes: docs/security/pedagogical-domain-capabilities-662.md.
