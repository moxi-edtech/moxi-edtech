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
