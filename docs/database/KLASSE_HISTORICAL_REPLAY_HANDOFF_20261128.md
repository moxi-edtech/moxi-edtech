# KLASSE — Replay histórico e homologação do esquema instalado

Frente independente após merge da #509 (d8c26fa7); base de trabalho e3543a06.
A excepção formal de integração continua aberta:
https://github.com/moxi-edtech/moxi-edtech/pull/509#issuecomment-7243580976

## Decisões e invariantes

- Nunca executar o replay, db reset, db push, repair ou scripts de incidente em produção.
- Preservar byte a byte todas as migrations versionadas. Ajustes exclusivamente na cópia descartável e manifestados por SHA-256 antes/depois.
- Reconstruir ambiente vazio sem dados escolares reais; não inventar identidades dos incidentes. Scripts de incidente com DML ou asserções dependentes de dados reais são explicitamente classificados como NÃO REPRODUZIDOS. Preservar DDL e asserções estruturais; a homologação comportamental sintética continua obrigatória.
- Separar ledger, fingerprint, segurança SQL/REST/Auth e regressões funcionais. Não declarar paridade por contagem de versões nem por sucesso de um único workflow.

## Evidências desta rodada

- Replay local 1: ultrapassou 20260815220000 após estágio da DDL canónica de configurações pedagógicas, RLS activo sem política permissiva, truncamento revogado. Falhou em 20260827170001 (42601).
- Replay local 2: ultrapassou 20260827170001 após encapsular o corpo, owner e grant originais da função de atribuição docente numa única instrução DO atómica. Falhou no comando psql do incidente 20260924000000.
- Replay local 3: ultrapassou 20260924000000 (RPC e asserções estruturais originais) e falhou em 20260924010000, também psql/data-dependent.
- A quarta tentativa inclui os dois scripts financeiros classificados no manifesto. A parte histórica dependente de alunos, mensalidades, escolas e turmas reais não foi reproduzida; não se trata de homologação desses reparos. A DDL da segunda função e as suas verificações estruturais ainda precisam passar no replay.
- Captura READ ONLY do catálogo instalado: 96 categorias, 13.856 elementos de catálogo; public: 5.514 colunas, 1.792 constraints, 1.456 índices, 792 policies, 479 relações, 840 rotinas, 767 triggers, 22 enums, seis default ACLs e uma categoria schema. Apenas hashes agregados e contagens; não é dump restaurável nem prova de equivalência. Versão de produção PostgreSQL 17.6.1.003.
- Ledger de produção (identificadores apenas): 808 versões, repositório 1.041, intersecção 708, 333 apenas no repositório e 100 apenas em produção. Não presumir que as versões exclusivas precisam ser reaplicadas; investigar equivalência de objectos, versões canónicas/arquivadas e alterações directas.
- Comparador local testado em PostgreSQL 17: catálogo igual passa; alteração RLS faz falhar; URL não-local recusada. A representação estrita inclui diferenças de formatação, ordem de ACL e versões do motor; cada divergência requer classificação, não waiver automático. Não cobre integralmente memberships, parâmetros do serviço, configurações Auth/Storage, todas as classes de objectos, nem comportamento.
- Workflow full-schema mantém os testes ACL/rollback/reapply e GoTrue/PostgREST. Artefacto histórico passa a guardar manifesto e fingerprint quando disponíveis. Nenhuma credencial de produção no CI.

## Gates para encerrar a excepção

1. Replay vazio completo com Supabase CLI 2.79.0 (versão do CI), sem seed e ledger exacto incluindo estágios.
2. Validar DDL e provas sintéticas das operações financeiras dependentes de dados reais, incluindo conservação do ledger e mensalidades sem preço. Separar dados de incidente do modelo de schema; não transportar backups com dados reais.
3. Comparar catálogo restaurado com a referência de produção e classificar todos os desvios de representação/semântica, incluindo RLS/ACL, funções, constraints, índices e extensões. Obter baseline schema-only restaurável e validar dependências e configurações geridas em ambiente autorizado; CLI local ligada a outra conta.
4. GoTrue/PostgREST reais com utilizadores sintéticos, escolas distintas e papéis positivos/negativos; tentativas de escalada, isolamento e contratos de presença/relatórios/diagnóstico. Testes financeiros, académicos e de regressão no esquema completo.
5. Revisar relatório de diferenças, ausência de alterações involuntárias nas migrations históricas e plano de recuperação da base; só então fechar a excepção da #509.

## Execução do comparador local

```bash
PGURL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
python3 supabase/ops/tests/schema_replay_compare.py \
  --baseline docs/database/schema-fingerprint-production-20261128.json \
  --actual /tmp/klasse-local-fingerprint.json \
  --report /tmp/klasse-schema-parity-report.json
```

O comando é apenas de leitura e retorna erro se houver divergência. Não usar as contagens como percentagem de homologação.

## Retoma após a quarta tentativa (28/11/2026)
- A quarta tentativa passou 20260924010000 (DDL e verificações estruturais, não os smoke tests de produção). Falhou em 20261006205358, SQLSTATE 22025: ESCAPE com dois caracteres. Ajustados apenas os três padrões para ESCAPE '!' e underscore literal; teste positivo e negativo dos nomes de exclusão passou.
- Quinta tentativa passou a auditoria e falhou em 20261117195228, SQLSTATE 42601. Encapsuladas em uma instrução DO as duas funções originais, drops e comentário, sem modificar os corpos ou permissões.
- Sexta tentativa passou essa migration e alcançou 491 versões registadas de 1.065 versões no staging (excluída a migration ACL intencionalmente para teste posterior). Última versão 20261128020001. Bloqueio actual: 20261128020002_fix_tenant_profiles_by_ids_role_cast.sql, SQLSTATE 42P13, mudança de tipo de retorno. Inspeccionar assinatura/dependências e fazer DROP+CREATE estritamente controlado no staging, preservando ACL e testes. Não usar CASCADE.
- Execução local usa Supabase CLI 2.72.7, PostgreSQL 17.6; CI mantém 2.79.0. As tentativas 5–6 foram incrementais no banco local descartável, não prova de replay limpo completo. O staging final foi comparado byte a byte com uma geração fresca. A instância descartável foi desligada; o ambiente local anterior ficou intacto.
- PR #510 em Draft. Aguardar CI do novo HEAD. A equivalência integral continua por demonstrar, assim como smoke tests sintéticos financeiros, GoTrue e paridade de catálogo. Nenhum DDL/DML de produção, merge ou deploy.

## Retoma 28/11/2026 — contratos completos e avanço do replay no CI

- Desktop Commander: chamada de retoma expirou sem resposta do Mac. Nenhuma nova instância local iniciada nesta rodada. Trabalho feito no GitHub, CI Supabase CLI 2.79.0. Main e produção não alteradas.
- 92095ec: 42P13 de 20261128020002 resolvido na cópia descartável por DROP RESTRICT + CREATE da função original, preservando owner, comentário e ACL efectiva via aclexplode e comparação bidireccional. O CI 46182998660 ultrapassou a função e chegou a 532 tentativas; falhou em 20261201210000, 55000 (MV não populada).
- ba240821: refresh exclusivamente da MV histórica real internal.mv_secretaria_matriculas_status quando não populada. CI 46183222155 ultrapassou o rebuild de KPIs e chegou à tentativa 572; falhou em 20261218100001, 42703 (tenant_type ausente).
- 429634c2: estágio exacto da definição school-only de tenant_type da migration 20270407194500, com guarda de escola vazia e verificação da classificação no ponto original. CI 46183414797 ultrapassou o seed RAA e chegou à tentativa 595: 20270403180000, 42601. O job operational-reports passou nestas três execuções. Contagem de tentativas, não de ledger confirmado no replay final.
- d5a38089: encapsulamento atómico das 11 instruções originais de 20270403180000 (tabela, índice, quatro funções, trigger/drop e três grants). CI novo ainda por confirmar.
- 38bb3294 / 62c752b9 / 4cb4c41f: reforço da fixture financeira integral e concorrência. ID do pagamento pendente capturado como owner antes de assumir o papel negado; não testar NULL por efeito de RLS. Comparações null-safe, estados finais e conservação; perfis sintéticos actualizados se o trigger Auth já os criar.
- 22500ac7 / 304c6d57 / ddd84c1a: contrato schema_replay_auth_contract.py usa GoTrue real, sessões de duas escolas, administrador global e global revogado; metadata forjada pelo próprio utilizador, acesso positivo/negativo a escolas/RPCs, mutações indevidas, presença e quatro relatórios. Reproduz sinteticamente geração sem tarifa, tarifa de 100 Kz, idempotência, lançamento pré-marcado pago com título pendente, conservação e negação entre tenants. Não executado no esquema completo: replay ainda bloqueado. Não declarar estes contratos homologados.
- 0e44944d / 64388944: comparador offline de artefacto, job schema-parity separado e fail-closed; captura de catálogo antes das fixtures; workflow inclui GoTrue/RLS, finanças e race em duas ligações após o replay/ACL. A execução 46183414797 teve schema-parity em falha por replay incompleto, não por comparação conclusiva de catálogo.
- 3df9705b: reconciliação inicial ledger por versão e nome normalizado, inclusive arquivos/legacy. Produção 808 versões (58 sem nome), repo 1041, 708 comuns. Dos 100 exclusivos de produção: 19 candidatos únicos, 81 sem candidato, 0 ambíguos. Das 333 versões exclusivas do repo, 21 têm candidato por nome. Candidatos não provam equivalência de SQL nem autorizam alteração de ledger. Relatório schema-ledger-reconciliation-candidates-20261128.json.
- Gates restantes: passar todo o replay limpo e ledger, executar contratos financeiros e Auth reais, produzir diff de catálogo e reconciliar semanticamente cada divergência, obter baseline schema-only restaurável e confirmar configurações geridas. Não utilizar db push/repair em produção. Excepção #509 continua aberta e #510 Draft.
