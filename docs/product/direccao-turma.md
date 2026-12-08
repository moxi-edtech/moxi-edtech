# Direcção de turma — base do portal

## Contrato
- Não há novo papel de autenticação. A relação é contextual: escola, ano lectivo activo, professor e turma.
- A leitura usa `professores.id` (mesma identidade do calendário), derivado da sessão e não de input do cliente.
- `turmas.diretor_turma_id` é o vínculo de direcção; o booleano legado `teachers.is_diretor_turma` não concede acesso.
- A API só devolve turmas dirigidas no ano activo da escola explícita, através do cliente autenticado sujeito a RLS. Erros e listas incompletas não são apresentados como zero.
- A navegação desktop/mobile e o cartão do início partilham a leitura no layout, com separação de actor/escola e actualização no foco e pull-to-refresh. Sem subscrição Realtime ou polling.
- A primeira entrega mostra turmas, turno, sala e acesso ao calendário. Nenhum indicador académico fictício.

## Antes da integração em produção
1. Reconciliar `teachers`, `professores` e o identificador utilizado pelo formulário legado. Em produção foram observados nove docentes marcados e zero turmas atribuídas. Não inferir atribuições a partir do booleano.
2. Criar mecanismo atómico de atribuição/substituição/remoção, com verificação do gestor, escola, professor activo, ano e turma, concorrência e auditoria. Remover o gate indevido de QR Code. Manter escrita directa restrita.
3. Homologar escola A/B, professor comum, director com e sem disciplina na turma, revogação, troca de actor/tenant, ano encerrado e ausência de ano activo. Verificar RLS e acesso HTTP real em ambiente descartável; nenhuma migração histórica deve ser reaplicada.
4. Acrescentar leitores agregados de notas, assiduidade e alunos em risco, restritos à direcção da turma. Não conceder escrita em notas de outros docentes, alterações de matrícula ou acesso financeiro.
5. Evoluir ocorrências, encarregados, pautas e relatórios mediante autorização própria e reutilização dos serviços canónicos.
