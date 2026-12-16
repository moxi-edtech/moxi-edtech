# Direcção de turma — base do portal

## Contrato
- Não há novo papel de autenticação. A relação é contextual: escola, ano lectivo activo, professor e turma.
- A leitura usa `professores.id` (mesma identidade do calendário), derivado da sessão e não de input do cliente.
- `turmas.diretor_turma_id` é o vínculo de direcção; o booleano legado `teachers.is_diretor_turma` não concede acesso.
- A API só devolve turmas dirigidas no ano activo da escola explícita, através do cliente autenticado sujeito a RLS. Erros e listas incompletas não são apresentados como zero.
- A navegação desktop/mobile e o cartão do início partilham a leitura no layout, com separação de actor/escola e actualização no foco e pull-to-refresh. Sem subscrição Realtime ou polling.
- A primeira entrega mostra turmas, turno, sala e acesso ao calendário. Nenhum indicador académico fictício.

## Backend incremental
- Candidato SQL `supabase/migration_candidates/class_direction_atomic_v1.sql`: FK composta (escola, professor), índice parcial para o ano activo e RPC transaccional de atribuição, substituição e remoção. O SQL permanece fora do ledger até homologação do predecessor, das referências legadas e da autoridade efectiva.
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

## Acompanhamento académico
- O resumo por disciplina e trimestre é carregado sob demanda no mesmo drawer, reutiliza `PortalStatCard`, a API de alunos, calendário verificado e resolvedor de regime académico. Não há worker, cache persistente, tabela ou MV nova.
- `read_directed_class_overview` agrega a MV privada do boletim em uma chamada, cruza as matrículas activas e a elegibilidade curricular actual. Não altera a fórmula de notas nem as permissões de escrita. A média por disciplina usa apenas classificações completas; alunos com notas em falta são distintos por matrícula. Não há taxa de aprovação inventada.
- Não utilizar `mv_professor_pendencias` como verdade para todos os modelos: a sua grelha fixa MAC/NPP/NPT e o denominador geral da turma podem gerar falsos positivos para optativas, modelos personalizados ou matrículas alteradas. Usar `has_missing`, `missing_count`, `total_avaliacoes`, `needs_config` do boletim. Distinguir sem resumo, sem avaliação, configuração pendente e isenções; não tratar como zero ou atraso.
- A fonte é materializada e pode estar desactualizada. Pendências referem-se às avaliações existentes no último resumo, não são prova de prazo vencido nem detecção de todos os componentes ainda não criados. Não inferir aprovação, faltas de chamada ou docente responsável sem evidência canónica.
- Fixture incremental cobre nota completa, média sem nota parcial, matrícula sem resumo, disciplina não elegível, turma/período indevidos e substituição do director. Antes do merge validar typecheck, CI PG17, RLS/HTTP e EXPLAIN com turmas representativas.

## Propostas de alteração do horário
- O director contextual pode enviar uma descrição da alteração pretendida (10–1500 caracteres), ligada à versão e instante de publicação que consultou. Não recebe permissão de alterar o quadro, criar rascunhos, substituir docentes ou publicar horários.
- A RPC `class_timetable_proposals` verifica sessão, escola corrente, vínculo, ano activo, turma aberta e versão publicada. Regista propostas e decisões append-only em `horario_eventos`, preservando os tipos e grants anteriores. UUID de pedido para retry idempotente; decisão única por proposta; recusa exige motivo. Não amplia RLS nem concede INSERT directo.
- O gestor pedagógico autorizado abre as propostas no editor existente. Aceitar significa aceitar para tratamento, não aplicar nem publicar. Continua a editar, validar conflitos e publicar exclusivamente pelos escritores canónicos. Proposta desactualizada pode ser recusada, mas não aceite.
- Consulta paginada sob demanda (30 itens + 1), cursor composto por data/ID; sem worker, cron, Realtime, notificações automáticas nem tabela nova.
- A primeira entrega usa uma descrição textual, não um diff executável de tempos. Não há associação automática da proposta à publicação seguinte nem uma caixa global de entrada. O estado "Aceite para tratamento" não comprova execução.
- Fixture PG17 incremental inclui submissão e retry, leitura contextual, decisão e retry, professor comum, revogação, versão antiga, proibição de decisão pelo director e invariância do horário publicado. Homologar HTTP dos dois perfis e CI web antes de promover.
