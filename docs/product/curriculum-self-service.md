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


## Incremento 2 — edição em lote e experiência de personalização
- Novo editor contextual dentro do modal existente: Adicionar em várias classes / Substituir, pesquisa e selecção por curso/classe, até 30 classes e 8 disciplinas por operação. Carga semanal e frequência explícitas, avaliação escolar herdada. A revisão mostra nomes efectivos do catálogo, novas disciplinas, classes e turmas activas; erros de escopo identificam a classe quando possível.
- API de descoberta paginada, revisão e aplicação ligada a `curriculo_self_service_batch_v1` (candidato SQL, SECURITY INVOKER). Reutiliza a autoridade de papéis e o tenant activo, `curriculo_ensure_editable_class` e `curriculo_publish_atomic_v2` com versão exacta por classe e locks canónicos. Uma falha deve reverter a transacção completa. Nenhuma mutação do catálogo partilhado neste novo caminho; disciplinas anteriores não são apagadas da matriz publicada/arquivada nem os vínculos operacionais são apagados pelo batch.
- Revisão vinculada ao estado das matrizes e catálogo; repetição desactualizada falha sem reaplicar. Não equivale a idempotência de resposta persistente após perda de conexão. A UI deve actualizar antes de repetir.
- O guard curricular consulta `user_has_role_in_school` com o mesmo grupo dos escritores instalados; não conceder permissões a títulos institucionais não provisionados. Director pedagógico exclusivo e paridade integral de navegação/RLS permanecem pendentes.
- A edição em lote inicial só suporta disciplinas ordinárias, turmas/currículos publicados do ano activo sem rascunho pendente. Escolhas exclusivas de turma e actos profissionais usam mecanismos próprios; não converter PAP em disciplina.
- Fixture incremental PostgreSQL 17 e workflow existentes estendidos; usa materializador/validador downstream sintéticos. CI não confirmado e a preservação real de notas, frequências, horários, atribuições, documentos e RAA exige testes adicionais sobre o esquema efectivo e HTTP.
- Gate de rollout `NEXT_PUBLIC_KLASSE_CURRICULUM_SELF_SERVICE=true` (não activar antes de homologação e instalação incremental do candidato). O servidor também verifica o gate; autorização não depende dele.
- Pendências antes de activar: fechar concorrência com escritores legados, proteger a alteração de catálogo nos caminhos POST/PUT legados, reconciliar efeitos pós-publicação (notificações/eventos/horário) com a API existente, idempotência de resposta, testes de evidência reais e mobile autenticado. Não aplicar migrações em produção nem presumir CI verde.

## Incremento 3 — proteção do legado e efeitos pós-publicação
- POST/PUT de disciplina não alteram identidade do catálogo existente; PUT rejeita alterações de identidade antes de preparar rascunho. DELETE não apaga catálogo global da escola, apenas o vínculo curricular. Instalação legada reutiliza entradas sem sobrescrevê-las. Alteração de identidade deve usar Substituir. Não constitui uma política global de imutabilidade no banco; outros escritores SQL/RLS devem ser auditados antes de activar.
- Publicação individual e em lote usam o mesmo efeito pós-commit (evento por escopo e notificação canónica, sem reverter resultado já confirmado). O batch retorna os IDs e versões exactos publicados. Horários existentes permanecem intactos e a interface mostra turmas activas afectadas, com acesso ao quadro. A revisão é um encaminhamento, não uma proposta de grelha automática nem uma fila durável de retry.
- Corrigida incompatibilidade TypeScript Array.at com o target actual. O CI anterior já aprovou PostgreSQL 17 multi-course transaction. Fixture local PG17 passou após alteração do retorno; execução CI integral da revisão continua por confirmar.
- Homologação efectiva consultada em modo leitura (PG17.12): 6 utilizadores, 0 turmas, RPC de lote ausente, RLS nas 10 tabelas auditadas. A restrição escola_users_papel_check não admite diretor_pedagogico; PR #550 ainda aberta. Não conceder admin_escola como substituto nem considerar esse cargo homologado. A instalação do candidato e teste efectivo com notas/frequências/atribuições reais ainda são gates.

### Evidência de execução (08-12-2026)
- Node: 16/16 testes dirigidos aprovados (curriculo-operacao e curriculum-class-option-groups).
- PostgreSQL 17 descartável: fixture batch aprovada; novo runner com sessões concorrentes aprovou rejeição durante lock docente, rejeição de revisão obsoleta e ausência de duplicação/alteração das matrizes anteriores. Usa doubles downstream, não o esquema hospedado.
- PostgreSQL 17 descartável: runner academic_integrity_joint_concurrency.sh aprovado com RPCs reais de publicação, atribuição e horário e preflight simulado; nota 15, IDs e professor, versões publicadas e separação de tenant preservados. Frequência não exercitada por esse runner.
- Typecheck local incompleto por dependências ausentes no checkout (mathlive, tiptap, katex); a incompatibilidade Array.at reportada pelo CI anterior foi corrigida. CI do novo HEAD ainda por confirmar.
- Não foi alterado o esquema hospedado. Homologação efectiva não tem turmas e tem 6 utilizadores; o candidato batch não está instalado e o cargo director pedagógico ainda não é aceite. PR #550 é dependência aberta. Não activar o gate antes de resolver estas pendências e demonstrar o fluxo com notas, frequências e atribuições no esquema efectivo.

## Incremento 4 — direcção institucional, RLS e frequência (08/12/2026)

- Branch integra a #550 (incluindo correcção da expectativa de virada de ano, que não faz parte das capacidades actuais dos directores). Portal /direccao reutiliza o editor em lote, sem abrir as rotas administrativas. UI/API/batch consultam curriculo_self_service_allowed_v1.
- Candidatos separados e **fora do ledger**: curriculum_director_writer_authority_v1.sql (cinco funções invoker, fingerprints da definição efectiva; os quatro escritores mais curriculo_create_avaliacoes_for_turmas) e curriculum_director_rls_v1.sql (nove políticas curriculares com preflight de fingerprints, bloqueio de alterações estruturais apesar de visibilidade para lock, limites de catálogo e evidências; avaliação canónica apenas com contexto publicado). Não aplicar isoladamente. Não ampliar o resolvedor genérico de papéis. Escola com polo enforcement fica indisponível para os novos perfis nesta fase para não sincronizar subconjuntos.
- PostgreSQL 17 descartável: execução dos cinco corpos reais obtidos da base de produção em modo leitura, com políticas de origem reproduzidas e fixture sintética. PASS ambos os cargos publicando duas classes/cursos e mantendo aula, frequência, nota 15, avaliação e professor do vínculo antigo; geração das novas avaliações; locks sem permitir alteração da estrutura, catálogo, nota e frequência; negação de outra escola, capacidade ausente e polo enforced. Autoridade institucional, contexto JWT, RAA e resolução cohort são doubles nesta fixture; não equivale à homologação HTTP da aplicação nem ao esquema hospedado completo. O teste foi ligado ao CI como job específico.
- Runner conjunto de atribuição/publicação/horário: PASS com 3 frequências, 2 aulas e snapshot integral antes/depois, incluindo a ligação ao mesmo vínculo operacional após rebind; fixture sintética com FK de frequencia para aula conforme esquema efectivo.
- #550 no commit 65fc2dbf3: CI authenticated-http PASS (GoTrue/PostgREST com JWT real, criação, troca de papel, revogação e reactivação dos dois directores); Auth typecheck PASS. Suite integral falhou na expectativa do alias director na virada; novo commit b6dc7e6a6 corrige o contrato explícito (20/20 dirigidos). Novo CI por confirmar.
- Typecheck local integral da #611 bloqueado por seis imports de dependências mathlive/tiptap/katex ausentes; nenhum erro relativo aos ficheiros alterados no log. A última integração necessita novo CI integral. A homologação hospedada PG17.12 tem zero turmas, zero frequências e os candidatos não instalados. Conexão SQL directa do validator indisponível; nenhum replay ou alteração remota.
- Gates continuam fechados. Antes de promoção: validar instalação conjunta no esquema efectivo, restrições de DML directo de turma_disciplinas e transições de versão, cobertura das políticas/triggers reais e RPCs legadas, fluxo HTTP autenticado Next.js de publicação, e preservação de evidência representativa no esquema hospedado. Não considerar a paridade integral concluída.

## Incremento 5 — fronteira de escrita institucional (candidato)
- As três relações curriculares recusam DML directo dos dois directores, incluindo rascunhos. Escritores canónicos mantêm corpos e assinaturas e executam com uma identidade PostgreSQL dedicada, NOLOGIN/NOINHERIT/NOBYPASSRLS, sem propriedade de tabelas nem privilégios de alteração docente. Não é concedida ao authenticator, authenticated, anon ou service_role. Não se usam GUCs como prova de autoridade.
- ACLs por relação/coluna e políticas restritivas de tenant/sessão preservam a RLS; leitura de catálogo continua possível, locks não concedem alterações de estrutura; versões só avançam draft → published → archived. Funções internas de publicação parcial deixam de ser executáveis por authenticated. Perfis legados mantêm o DML existente até à migração explícita dos seus consumidores; não confundir esta fronteira institucional com revogação universal de DML.
- Gate de produção fechado: candidato fora do ledger, testes de comandos directos dos dois cargos e fluxo canónico no workflow PG17 descartável. Validar todos os triggers e ACLs efectivos, integração com sessões reais, RPCs legadas e role creation/ownership no Supabase hospedado antes de promoção. Nenhum replay histórico.

- Inventário em leitura do esquema hospedado: 12 funções SECURITY DEFINER com DML textual sobre as três tabelas e EXECUTE de authenticated (incluindo assign_professor_turma_disciplina_atomic, trocar_professor_turma_disciplina_atomic e prepare_curricula_for_academic_year com diretor nos guards). A RLS isolada não as contém. Trigger invoker nas três relações exige a identidade de execução dedicada para DML por directores, inclusive a partir de RPC privilegiada antiga; verifica escola OLD e NEW. Teste de regressão reproduz owner privilegiado no ambiente descartável e preserva a operação admin legada. A cobertura das funções instaladas e as respectivas sessões assinadas ainda exige homologação efectiva.

## Integração isolada #611 / #612 — preparação contextual

A branch de integração toma como base o candidato de autoridade institucional da #611 e as alterações da #612. Não incorpora o instalador contextual provisório em SECURITY DEFINER privilegiado: a preparação usa o próprio `curriculo_ensure_editable_class`, executado pela identidade restrita `klasse_curriculum_writer`, e o endpoint self-service com a mesma autorização e gate. O instalador global do onboarding mantém-se inalterado. Não existem novos privilégios sobre notas, matrículas, frequências ou atribuições; a leitura de school_subjects fica limitada ao tenant e sessão, preservando políticas restritivas anteriores.

Ordem do resolvedor: reutilizar rascunho não vazio; copiar matriz publicada exacta; recuperar matriz sem versão da classe com ano inequívoco; preparar a classe a partir do modelo associado e dos overrides locais. A recuperação copia os atributos e preserva IDs das linhas históricas; a publicação canónica pode rebindar exclusivamente a referência matricial quando o vínculo operacional é semanticamente equivalente. Curso personalizado com matriz válida funciona sem modelo. Não inferir modelo pelo nome, ressuscitar versão arquivada ou criar uma segunda matriz publicada sobre um currículo de curso inteiro. Uma matriz ambígua ou especial, rascunho vazio ou curso sem modelo nem matriz ainda precisa de resolução explícita. O selector de modelo para esse último caso e a personalização em lote de rascunhos ainda não foram implementados. A edição de campos do rascunho existente da #612 mantém o fluxo administrativo; não concede DML directo aos directores.

O Sistema usa uma chamada de preparação e abre o editor de disciplinas no mesmo contexto; a publicação mantém o gesto explícito e aditivo. O gate permanece fechado. Fixture PG17 usa os corpos canónicos dos cinco escritores, o role restrito, políticas reproduzidas, e doubles de identidade/RAA. Passou recuperação e publicação legada com nota, aula, frequência e professor preservados, aplicação de override local e recusa de inferir modelo. As duas PRs originais permanecem intactas. Não aplicar candidato ou activar gate antes de homologar o conjunto com sessões reais e esquema hospedado, conciliar base/CI e completar os casos acima.

### Selector e edição de rascunhos

O modal do Sistema oferece modelos de classe quando o resolvedor identifica ausência de matriz e modelo. A selecção explícita é aceite apenas nesse estado, para o grau exacto, sem reclassificar o curso nem substituir um rascunho concorrente. O catálogo disponível é limitado a modelos de disciplinas ordinárias compatíveis com o resolvedor; modelos de avaliação especial continuam a exigir tratamento próprio. A fonte de cada disciplina mantém o preset_subject_id. O editor compartilhado distingue Publicados e Por publicar. O modo de rascunho usa o mesmo escritor em lote, com parâmetro explícito de capacidade de schema, revisão que inclui o modo, e locks canónicos. Não publica, sincroniza ou notifica professores. O modo publicado preserva a revisão e publicação aditiva anteriores. A fixture de HTTP usa GoTrue real e PostgREST local, sessões existentes em auth.sessions e revogação efectiva; a autoridade institucional e parte do RAA continuam doubles. Não equivale a homologação do esquema hospedado nem das rotas Next.js.

### Compatibilidade do CI HTTP com PostgreSQL Supabase

O primeiro workflow HTTP falhou antes de criar sessões: o servidor perdeu a conexão ao executar GRANT da role restrita para CURRENT_USER. A issue supabase/postgres#2348 descreve uma falha equivalente no processamento de RoleSpec. A declaração do candidato ainda não aplicado utiliza o mesmo principal, resolvido e escapado como identificador concreto por format(%I), com INHERIT FALSE e SET TRUE. A transacção verifica a associação no catálogo; nenhuma role de aplicação recebe membership. O workflow recolhe logs do PostgreSQL descartável se falhar novamente. Nenhuma configuração ou permissão de produção é modificada.
