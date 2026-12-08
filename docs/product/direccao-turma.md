# Direcção de turma — base do portal

## Contrato
- Não há novo papel de autenticação. A relação é contextual: escola, ano lectivo activo, professor e turma.
- A leitura usa `professores.id` (mesma identidade do calendário), derivado da sessão e não de input do cliente.
- `turmas.diretor_turma_id` é o vínculo de direcção; o booleano legado `teachers.is_diretor_turma` não concede acesso.
- A API só devolve turmas dirigidas no ano activo da escola explícita, através do cliente autenticado sujeito a RLS. Erros e listas incompletas não são apresentados como zero.
- A navegação desktop/mobile e o cartão do início partilham a leitura no layout, com separação de actor/escola e actualização no foco e pull-to-refresh. Sem subscrição Realtime ou polling.
- A primeira entrega mostra turmas, turno, sala e acesso ao calendário. Nenhum indicador académico fictício.

## Backend incremental
- Migração `20280128000300_class_direction_atomic.sql`: FK composta (escola, professor), índice parcial para o ano activo e RPC transaccional de atribuição, substituição e remoção. A versão foi colocada depois do ledger actual, não no timestamp anterior gerado pela CLI.
- Escrita apenas por sessão viva, escola corrente e gestor com vínculo explícito: admin, admin_escola, admin_financeiro, admin_secretaria, admin_secretario, diretor e staff_admin. Secretaria/financeiro operacional e docente comum não escrevem.
- O cliente apresenta o director anterior para compare-and-swap. Bloqueios por turma/ano e auditoria na mesma transacção. Repetição do mesmo estado é idempotente.
- A API administrativa deixou de depender de QR Code. Lista de candidatos paginada (30 por página) com pesquisa; professor elegível tem vínculo, perfil não eliminado, conta não banida e registos académicos consistentes.
- Pautas e detalhes de turma passam a consultar `professores.id` na escola. A flag legada não é alterada automaticamente nem concede acesso. Na produção observámos nove flags e zero atribuições; não inventamos os vínculos.
- A FK protege o histórico: eliminação física do professor referenciado fica bloqueada. Homologar os fluxos legados de desactivação/eliminação antes da promoção.
- O novo CI usa fixture PostgreSQL 17 e aplica exclusivamente esta migração.

## Antes da integração em produção
1. Homologar escola A/B, professor comum, director com e sem disciplina na turma, revogação, troca de actor/tenant, ano encerrado e ausência de ano activo. Verificar RLS e acesso HTTP real em ambiente descartável; nenhuma migração histórica deve ser reaplicada.
2. Acrescentar leitores agregados de notas, assiduidade e alunos em risco, restritos à direcção da turma. Não conceder escrita em notas de outros docentes, alterações de matrícula ou acesso financeiro.
3. Evoluir ocorrências, encarregados, pautas e relatórios mediante autorização própria e reutilização dos serviços canónicos.
