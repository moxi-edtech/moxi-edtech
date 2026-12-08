# Currículo Self-Service — plano de implementação

Estado: primeiro incremento implementado na branch; CI, escrita em massa e homologação pendentes.
Origem: auditoria de 08-12-2026 ao código e à configuração curricular do Colégio Zinga.

## Resultado pretendido
O director da escola e o responsável pedagógico autorizados conseguem seleccionar cursos/classes, adicionar, substituir, remover ou configurar disciplinas, rever o impacto e aplicar num único fluxo. O currículo padrão KLASSE continua fonte de referência; as personalizações são locais à escola e ano lectivo. Não obrigar o operador a compreender versões, rebuild, RPCs ou estrutura da base.

## Reutilização obrigatória
- `DisciplinaModal.tsx`, `CurricularChoiceEditor.tsx`, `TurmaCurriculoModal.tsx`, `StructureMarketplace.tsx` e página admin/configuracoes/turmas; convergir consumidores sem criar editor ou motor paralelo.
- APIs de disciplinas e currículo da classe, publicação e sincronização de ofertas; inventariar a implementação efectiva em produção antes de alterar contratos.
- `curso_curriculos`, `curso_matriz`, `disciplinas_catalogo`, `turma_disciplinas`; preservar RAA, escolhas por turma e elegibilidade individual.
- Reaproveitar autoridade institucional, guard pedagógico, RLS, auditoria, versionamento e funções de publicação/sincronização canónicas, incluindo `curriculo_sync_published_offerings` quando disponível. Não ampliar permissões por aliases sem confirmar o contrato real dos cargos.

## Sprint 1 — autorização e integridade (P0)
- [ ] Mapear cargo institucional → capacidade → navegação → API → RPC → RLS; corrigir inconsistências dos directores sem conceder privilégios financeiros ou globais. Testar revogação e isolamento entre escolas. Confirmar provisioning dos cargos reais, sem atribuir papéis automaticamente.
- [ ] Auditar edição de catálogo partilhado; substituir/duplicar apenas quando necessário, sem modificar nomes históricos ou outras classes. Não tratar equivalência por nome como autorização para migrar evidências.
- [ ] Consolidar escrita multi-curso/multi-classe numa operação transaccional reutilizando os escritores canónicos. Escopo escola/ano/curso/classe explícito; idempotência, lock/versão esperada, concorrência, rollback integral, deduplicação, validação de conjuntos e auditoria.
- [ ] Publicação e sincronização de ofertas num fluxo seguro; preservar IDs/vínculos de professores, notas, frequências, horários, avaliações, matrículas, documentos e escolhas curriculares. Não reconstruir turmas por defeito. Se houver impacto incompatível, devolver resolução accionável sem perda de dados.
- [ ] Verificar permissões em todos os caminhos legados, incluindo criação que usa canManageEscolaResources e edição via authorizeDisciplinaManage; não enfraquecer RLS.

## Sprint 2 — experiência self-service (P1)
- [ ] Entrada clara em Académico/Disciplinas e via turma, com componentes compartilhados; seleccionar cursos e classes por contexto, sem duplicação de lógica.
- [ ] Lista de disciplinas com pesquisa; adicionar existente/nova, substituir uma por uma ou várias, remover, alterar carga e obrigatoriedade. Reutilizar catálogo local; não editar preset global.
- [ ] Distinguir disciplinas comuns, escolha por turma e facultativas individuais; permitir Inglês e Francês simultâneos quando confirmado; não inferir obrigatoriedade por nome.
- [ ] Herdar regras da escola por defeito; configurações avançadas recolhidas; carga horária e opções pedagógicas só quando necessárias.
- [ ] Pré-visualização clara de alterações e turmas afectadas; uma acção “Aplicar alterações”. Não expor rebuild, versões ou linguagem técnica; feedback accionável de conflitos e pendências; não ocultar erros como sucesso.
- [ ] Mobile-first, modal-first para administração, sem modais aninhados, preservar tokens KLASSE e acessibilidade; paginação e pedidos consolidados.
- [ ] Diferenciar PAP/estágio/projecto de disciplina convencional segundo autoridade académica existente. Não inventar acto de conclusão nem duplicar avaliações.

## Sprint 3 — homologação e histórico (P1/P2)
- [ ] Cenário Zinga em ambiente descartável/homologação: três cursos, nove classes do II Ciclo e Comunicação Social; substituir línguas genéricas, configurar Psicologia, facultativas, nomenclatura, remover disciplina não declarada quando confirmada e reconciliar PAP via mecanismo adequado.
- [ ] Declaração CRM revisão 2 pendente não autoriza alterações automáticas em produção. Confirmar se Inglês/Francês são simultâneas ou alternativas e resolver outras divergências com escola.
- [ ] Testar ambos os cargos autenticados, utilizador sem capacidade, outra escola, ano lectivo arquivado, edição concorrente, retries, falha a meio, remoção com evidência, publicação e sincronização sem duplicados. Verificar todos os consumidores de notas/frequência/horário/pauta/portal.
- [ ] Validar desktop e mobile, incluindo estados vazios, loading, erros e confirmação; medir passos e latência. Meta de UX: seleccionar escopo, editar e aplicar, sem saltar entre páginas nem suporte técnico.
- [ ] Histórico auditável e reversão por nova versão compatível com evidências; sem rollback destrutivo.
- [ ] Typecheck, testes unitários e integração PostgreSQL 17 incremental (sem replay histórico), CI e homologação antes de merge. Não aplicar migrações nem promover produção nesta abertura.

## Fora de escopo
Reescrever o motor curricular, modificar presets globais, reimportar alunos, recriar turmas, alterar dados do Zinga sem confirmação, mudanças comerciais/financeiras.

## Critério de conclusão
A escola consegue personalizar autonomamente e aplicar a múltiplas classes/cursos sem intervenção do KLASSE; a operação é autorizada, atómica, idempotente, isolada por tenant e preserva evidências. Nenhuma aprovação de PR substitui a homologação do fluxo real.


## Incremento 1 — implementação
- POST de disciplina reutiliza authorizeDisciplinaManage; leitura permanece inalterada. A matriz de cargos/RLS ainda precisa de homologação, incluindo director pedagógico.
- A edição encaminha para “Rever e aplicar”; publicação usa contrato aditivo explícito, sem rebuild nem criação automática de turmas. A criação de turmas continua como acção separada.
- Um único modal de disciplina activo; avaliação avançada recolhida quando herdada, sem fórmula fixa ou estimativa anual artificial. A remoção na lista exige confirmação; erros de gravação preservam o formulário.
- Testes de contrato adicionados a curriculo-operacao.spec.ts e curriculum-class-option-groups.spec.ts. A execução completa de CI permanece por confirmar.
- Não há migração neste incremento. Continuam pendentes a transacção multi-curso/multi-classe, substituição segura e isolamento das alterações de catálogo partilhado, matriz institucional e homologação HTTP.
