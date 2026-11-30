# Handoff — identidade do aluno e reconciliação

## Escopo desta rodada
- Detectada ausência de normalização transversal de documentos e resolução ambígua na RPC importar_alunos_v4 (LIMIT 1 em BI e nome/data). Não atribuir causalidade histórica sem a origem autenticada dos dados.
- Pré-validação de importação no backend, antes da RPC e dos efeitos académicos/financeiros. Rejeita candidatos múltiplos, divergências de documento, homónimo sem evidência documental, registo arquivado, identidade insuficiente e colisões no próprio lote.
- Leitura paginada e limitada ao tenant, sem alteração de dados existentes. Contrato HTTP 409 e códigos por linha; 503 se a leitura falhar. Sem exposição de BI no payload de conflito.
- Limite temporário: 20 mil registos por leitura, acima disso a operação falha de forma segura. Não é o desenho definitivo para escolas grandes.
- Testes unitários sintéticos no directório tests/unit, já abrangido pelo CI Portal Consolidation. Execução local indisponível (terminal remoto sem resposta).

## P0 ainda bloqueante para merge
1. Substituir o LIMIT 1 do resolvedor SQL por resolução determinística: documento normalizado, nome/data apenas como candidato, conflito explícito e revisão antes de vincular. Não escolher a nota maior nem copiar documentos oficiais.
2. A RPC em produção é SECURITY DEFINER e authenticated tem EXECUTE. Validar auth.uid(), papel operacional, import_migrations.escola_id, e escola_id em TODAS as linhas de staging dentro da RPC; validar chamadas legítimas de service_role. Não confiar exclusivamente no gate HTTP. Testar chamada directa e tenant cruzado.
3. Implementar invariante transaccional de identidade em todos os escritores (cadastro, edição, admissão, importação e reactivação); resolver concorrência com chave/registro único por tenant e documento normalizado. Nome/data não é unicidade global; homónimos legítimos devem ter resolução explícita. Legados em conflito devem ficar identificados sem bloquear updates alheios nem exigir exclusão para aplicar a migração. Não criar índice único que falhe com dados históricos.
4. Mudar a pré-validação paginada para consulta canónica no banco, com índices e validação de completude; hoje existe janela TOCTOU entre leitura e RPC e RLS pode ocultar dados. Não habilitar em produção antes do gate SQL.
5. Revisar efeitos financeiros de importação repetida: não zerar pagamentos existentes ao reaplicar contexto. Validar contadores apenas após sucesso da linha, e não processar registos de importações anteriores por import_id reutilizado.
6. Central de duplicidades e reconciliação: preview com dependências, escolha de cadastro canónico, prova de identidade, resolução de notas e débitos com evidências, trilha append-only, revisão de recibos/documentos, idempotência e arquivamento reversível. Não alterar notas ou ledger por inferência.
7. Homologar concorrência, RLS e isolamento tenant, importação em lote e reexecução, reactivação e performance em banco descartável, antes de qualquer deploy/migration.
8. Revisão do Curtume separada, sem dados pessoais no Git; nenhuma alteração operacional autorizada por esta PR.

## Estado
Draft. Não houve alteração em produção nem reconciliação de dados reais. Supabase CLI indisponível neste ambiente; migration ainda por gerar com CLI e validar contra replay. Não marcar a causa raiz como resolvida até cumprir os gates de banco e todos os escritores.
