# Integridade das opções curriculares por turma — matrícula primeiro

Estado: Sprint 0, diagnóstico e contrato de implementação; sem alterações funcionais ou promoção.
Data: 2026-12-06.

## Regra de negócio
Em grupos exclusivos organizados por turma (ex.: Inglês/Francês), a secretaria escolhe a opção na matrícula antes da turma. A escolha limita as turmas disponíveis; a matrícula herda a oferta efectiva da turma. Nunca seleccionar as duas alternativas, nem misturar alunos com opções diferentes na mesma turma. A escola não deve configurar a opção individual de cada aluno depois da matrícula. Para currículos sem grupos exclusivos, manter o fluxo actual sem passos adicionais. Quando só existe uma alternativa válida, pré-seleccionar e apresentar de forma clara. Não equiparar toda disciplina não obrigatória a um grupo exclusivo; a selecção individual já existente permanece para casos legítimos fora desses grupos.

## Evidência e mecanismos a reutilizar
- Auditoria de leitura do Supabase: 139 turmas registadas, zero registos em internal.matricula_curricular_opcoes, gate internal.matricula_curricular_enabled_v1() activo. Três ofertas não obrigatórias, numa turma, classificadas core (Geografia, História e Educação Visual e Plástica). Nenhuma turma com Inglês e Francês simultâneos pela heurística de nome; não é prova de equivalência curricular. Quatro configurações linguísticas escolares nulas. Não fazer backfill por nome nem alterar as três ofertas sem confirmação da escola.
- curso_curriculos, curso_matriz e turma_disciplinas continuam fontes canónicas da publicação e oferta. A configuração escolar de língua estrangeira (20271204030100_lingua_estrangeira_config.sql) não representa múltiplas línguas por escola e não deve ser reinterpretada como escolha da turma.
- tg_fill_turma_disciplinas e curriculo_sync_published_offerings inserem matriz activa/publicada sem filtrar escolha exclusiva; reconciliar ambos, incluindo curriculo_rebuild_turma_disciplinas e curriculo_create_avaliacoes_for_turmas. Referência: 20261130181918_curriculum_publication_integrity.sql e raa_assessment_model_default_readers_v1.sql.
- Reutilizar useMatriculaLogic.ts (carrega /api/secretaria/turmas-simples; confirmação de candidatura actualmente envia turma_id), vw_turmas_para_matricula, matricula_criar_confirmar_por_turma_v1 e klasse_guard_matricula_turma_context_v1 (20271029150000_enrollment_context_atomic_authorized_create.sql). Inventariar todos os chamadores efectivos antes de alterar contrato RPC.
- Reaproveitar internal.matricula_curricular_eligible_v1, matricula_curricular_offers_v1, matricula_curricular_set_v1, guard de movimento/evidência, CurricularSelectionDialog.tsx e mecanismos existentes de publicação. Não permitir que a RPC de selecção individual desmarque a opção exclusiva herdada.
- Importação CRM/tradicional já possui lingua_estrangeira e disciplina_opcional declaradas; resolver apenas mediante ID válido e revisão explícita, sem transformar texto importado em autoridade. Reutilizar rematricula_em_massa, transferir_matricula e os fluxos de correcção de classe; não criar escritores paralelos. Proteger finanças e evidências.

## Ordem de implementação
1. Definir contrato canónico para grupo exclusivo na matriz publicada e escolha da turma, com identidade estável entre versões; aproveitar qualquer estrutura equivalente encontrada. Não duplicar cursos, matrizes, ofertas, configurações escolares nem criar selecções individuais redundantes. Uma eventual extensão mínima do esquema exige verificar equivalentes e FKs por escola/curso/classe/ano/versão. Definir estados incompletos sem inventar defaults.
2. Implementar resolução/validação da oferta na criação de turma e sincronização/publicação. Turma activa com grupo obrigatório deve ter exactamente uma opção válida. Preservar IDs e dependências históricas; bloquear alteração incompatível após evidências. Serializar com os locks canónicos e preservar atomicidade.
3. Matrícula: curso/classe/ano → opção curricular → turmas compatíveis (disponibilidade, capacidade e turno) → confirmação. Reset da turma e orçamento ao mudar opção/contexto; proteger contra respostas fora de ordem. Sem opções, manter fluxo; sem turma compatível, mensagem accionável sem fallback. Validar opção e turma no servidor e na transacção final, não apenas na UI. Não confiar em texto do cliente ou em candidatura preferencial incompatível; guardar intenção no fluxo existente quando necessária, sem segunda fonte de participação.
4. Importação, candidatura, rematrícula, transferências e correcção de classe devem usar a mesma regra, incluindo validação de DML e concorrência. Para mudança de língua, procedimento explícito e protecção de notas/pautas/frequências. Rematrícula resolve a opção pelo currículo de destino, nunca copia UUID de oferta de ano anterior.
5. Professores, horários, avaliações, frequência, pautas, boletins e progressão consomem a oferta efectiva; não frequentar não é falta/zero. Integrar diagnóstico de encerramento do ano, bloqueando grupo inválido ou incompleto e oferecendo acção de regularização. Não reemitir documentos históricos automaticamente.

## Critérios de aceitação e testes
- Turmas A (Inglês) e B (Francês) da mesma classe/curso/ano: seleccionar Inglês mostra A, seleccionar Francês mostra B; API com turma incompatível rejeitada sem efeitos financeiros, matrícula parcial ou notas.
- Opção inexistente, ID de outro tenant/curso/classe/ano, grupo sem escolha ou escolha dupla: falha fechada. Currículo sem grupo continua igual. Disciplina individual legítima não regressa.
- Nova publicação, nova versão e rebuild repetidos preservam a escolha e não recriam alternativa excluída; avaliações apenas nas ofertas efectivas.
- Transferência, correcção de classe, importação em massa e rematrícula validam o mesmo contexto; preservação das evidências, recibos e bolsas; rollback e idempotência.
- Concorrência matrícula x mudança de oferta/publicação/última vaga, isolamento multi-tenant e RLS/grants/RPC autenticadas; fixtures PG17 e HTTP em homologação, typecheck e UI responsiva. Sem replay de migrações financeiras históricas.
- Encerramento e virada anual: sem pendências artificiais de disciplina não frequentada e sem perda de histórico.

Não implementar gate paralelo nem activar novas regras globais antes de homologar os dados existentes. Nenhuma migração aplicada nesta fase.

## Incremento SQL — 06-12-2026

Candidatos não instalados: `curricular_cohort_resolution_v1.sql`,
`curricular_cohort_enrollment_v1.sql` e `curricular_cohort_choice_writer_v1.sql`.
Não modificar as migrações já aplicadas.
A distinção explícita usa `curso_matriz.grupo_opcao_turma` (chave estável
por contexto curricular) e `turmas.opcoes_curriculares_turma` (mapa da
intenção da turma, por ID de disciplina do catálogo). A oferta efectiva
continua em `turma_disciplinas`; nenhuma nova tabela de participação,
nenhum RPC público novo e nenhuma selecção duplicada por matrícula.
O mapa não armazena UUIDs da versão da matriz. Não inferir grupos por
nome, classificação ou obrigatoriedade. A resolução invoker reutiliza
RLS e identidade escola/curso/classe/ano/currículo publicado.

- Substituídas apenas as funções existentes de hidratação, sincronização
  e materialização diferida (incluindo os dois guards que anteriormente
  exigiam todas as disciplinas em todas as turmas). Publicação sem grupo
  anteriormente escolhido falha em vez de recriar ambas as ofertas.
- Reutilizado o guard de contexto da matrícula, com lock de turma NOWAIT
  e verificação das ofertas exclusivas; as projecções e a RPC individual
  tratam a opção herdada como obrigatória, sem gravá-la na tabela de
  selecção individual. O remap individual ignora as opções de turma.
- PG17 isolado: `CURRICULAR_COHORT_RESOLUTION_FIXTURE_PASSED` (wrapper
  atómico existente, validador de baixo nível stubado pelo fixture
  original, constraints diferidas efectivamente verificadas; IDs estáveis,
  reexecução, escolha ausente/inválida, tenant e versão sem grupo).
  `CURRICULAR_COHORT_ENROLLMENT_FIXTURE_PASSED` (guard real de matrícula,
  projecção e RPC de selecção individual; sem duplicação, opção independente,
  turma incoerente). Teste local, não é evidência de CI ou HTTP.
- O fluxo real de admissão utiliza `AdmissaoWizardClient.tsx` e
  `/api/secretaria/admissoes/vagas`; o hook inicialmente identificado
  `useMatriculaLogic` não tem consumidores encontrados nesta revisão.
  Reutilizar a etapa de turma/condições, conversão e escritor de candidatura.
- Bloqueadores de promoção: editar e publicar grupos pelo fluxo existente,
  cópia de metadados entre versões, validar intenção de escolha na
  candidatura e confirmação final, filtro de turmas no wizard/conversão,
  protecção de alteração directa da escolha da turma/ofertas, regularização
  de turmas legadas, todos os escritores de transferência/importação/
  rematrícula, desempenho e concorrência real, cobertura HTTP e RLS
  integral. Não activar apenas estes candidatos em produção.

## Integração do wizard — 06-12-2026

- A etapa existente de turma/condições (AdmissaoWizardClient) pede curso
  e classe, obtém os grupos e nomes reais do catálogo pela API de vagas,
  apresenta um rádio por opção, pré-selecciona alternativa única e só
  depois apresenta turmas compatíveis. Sem grupos, não apresenta campos
  adicionais. Mudanças de contexto/opção limpam a turma; fetches abortados
  ou antigos não restauram resultados. Mantém o rascunho existente, a
  opção de capacidade já existente e o checkout. Não há texto de compliance
  novo na UI nem persistência redundante por matrícula.
- A API existente de vagas recebe curricular=1 no escopo exacto de
  escola/curso/classe/ano. Consulta matriz publicada, catálogo, escolha da
  turma e ofertas efectivas em lotes, com cliente autenticado/RLS. Turmas
  com grupo ausente, opção inválida ou oferta incompatível são excluídas.
  O filtro da escolha do operador é local, sem nova chamada a cada rádio.
  O limite de 50 turmas herdado da API permanece: paginação/medição de
  latência para classes com muitas turmas ainda precisa homologação.
  Ausência de esquema/currículo esperado não é interpretada como ausência
  de grupo: erro, sem fallback silencioso.
- A confirmação existente envia o mapa seleccionado pelo operador à
  API convert. Comparação HTTP para feedback imediato; candidato
  curricular_cohort_admission_v1.sql reforça o mesmo contrato no escritor
  admissao_finalizar_matricula existente sob seu FOR UPDATE de turma,
  antes dos efeitos. Reutiliza o envelope JSON já aceito pela RPC
  (sem alterar a assinatura) apenas como transporte, remove o campo
  antes do processamento financeiro. Patch valida âncora e lock do
  escritor instalado, falha caso baseline diverja. Não há nova RPC.
  Fluxo sem grupos pode omitir o mapa; grupo configurado exige escolha.
- Testes locais: 5/5 unitários (compatibilidade, alternativa única,
  múltiplos grupos, oferta efectiva e legado), transpile de quatro
  arquivos, fixture PG17 CURRICULAR_COHORT_ADMISSION_PATCH_FIXTURE_PASSED.
  Esta última usa a forma/âncora do escritor numa função sintética;
  verifica rejeição da escolha omissa/divergente e remoção do campo
  do envelope, não executa a transacção financeira real. O marcador
  de resolução também voltou a passar por essa fixture.
- Reutilizado workflow Workspace Student Dossier para os testes unitários
  e as três fixtures PG17. Typecheck integral e CI remoto são gates,
  além da homologação HTTP autenticada e visual desktop/mobile.
- Ainda não promover: os três candidatos SQL não estão instalados;
  coordenar schema e app, proteger alterações directas da turma/oferta,
  editor/publicação/cópia de grupos, conversão fora do wizard, aprovação
  e retomada de candidaturas, transferência/importação/rematrícula e
  reconciliação de dados. O wizard restaura a turma preferencial existente
  a partir da sua composição actual; imutabilidade/histórico da intenção
  entre sessões ainda depende da protecção da escolha da turma. Outros
  consumidores antigos da API de vagas mantêm o contrato anterior;
  escritores que não enviam escolha de grupo precisam reconciliação antes
  da activação. Nenhuma migração aplicada, nenhum deploy/merge.

## Editor de currículo da classe — 06-12-2026

- O editor `TurmaCurriculoModal` passou a organizar a matriz da classe em
  “Disciplinas comuns”, secções por `grupo_opcao_turma`
  (“Língua estrangeira · Escolha da turma”) e “Optativas individuais”.
  Criar ou atribuir um grupo reutiliza `PATCH /api/escolas/[id]/disciplinas`
  e `curriculo_assign_cohort_group`; não há segundo editor nem nova tabela.
- Cada turma da classe tem um cartão com um rádio por grupo e um botão
  “Guardar escolha”. O writer candidato
  `curriculo_set_turma_cohort_choice` grava apenas
  `turmas.opcoes_curriculares_turma` (intenção), valida tenant, papel,
  ano activo, rascunho preferido e pertença da disciplina ao grupo, e
  devolve `requires_review` quando já existe oferta materializada de outra
  alternativa. Nenhuma oferta é trocada silenciosamente.
- “Aplicar a todas as turmas” fica bloqueado enquanto houver turma sem
  escolha válida, escolha por guardar ou revisão necessária. Com matriz
  publicada e sem rascunho, guardar a escolha chama
  `curriculo_sync_published_offerings`; com rascunho, a escolha materializa
  no “Aplicar”. A rota devolve 409
  `CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID` com o contexto da classe e
  mapeia `CURRICULAR_COHORT_OFFERING_REVIEW_REQUIRED`.
- Classes antigas com as duas alternativas já materializadas continuam
  sinalizadas para revisão; a regularização permanece fora deste incremento.
  O writer é candidato e não foi instalado em homologação: sem ele, a leitura
  do editor funciona com `cohort_supported:false` e o guardar devolve 503
  `CURRICULAR_COHORT_SCHEMA_UNAVAILABLE`.
- Verificação local: fixtures PG17
  `CURRICULAR_COHORT_RESOLUTION_FIXTURE_PASSED` (writer válido, `{}`, grupo
  inexistente, disciplina fora do grupo, UUID inválido, cross-tenant,
  currículo obsoleto, idempotência e revisão após materialização) e
  `CURRICULAR_COHORT_TEMPLATE_INTEGRATION_PASSED` (A=EN/B=FR, alteração
  divergente bloqueada no sync, restauro idempotente e escritor a preferir
  o rascunho). Teste local, não é evidência de HTTP autenticado ou CI.

## Decisão de simplificação — 06-12-2026

A matriz comum (escola, curso, classe e ano) é a autoridade curricular.
As turmas herdam as disciplinas comuns e escolhem uma alternativa por grupo;
optativas individuais legítimas preservam o contrato existente. Não existe
personalização arbitrária de disciplinas por turma. Ofertas históricas
incompatíveis exigem revisão, sem cópia nem eliminação silenciosa. Duplicação
herda a matriz e opções da turma, sem propagar ajustes curriculares divergentes.
Os candidatos de ofertas adicionais foram retirados da linha activa. Manter
criação, editor de classe, matrícula, publicação, duplicação e virada integrados
com a resolução existente; homologar RLS e HTTP antes de promover.

## P0 — escolha incompatível não persiste

Substitui a anterior gravação de intenção divergente. A RPC verifica o contexto após obter o lock, recusa a alteração quando já existem ofertas de outra alternativa ou quando um rascunho alteraria uma escolha publicada, e não reescreve escolhas idênticas. API devolve 409 e UI preserva o valor anterior. Regularização de ofertas legadas com evidência continua pendente. O teste de integração passa a exigir ausência de escrita parcial. Candidato, sem migração aplicada.

## P0 — protecção do writer contra escrita directa

A RPC definer preserva o controlo existente por polo (`cc_security.allowed_turma`). O trigger invoker impede alterar o mapa de escolhas por UPDATE directo com papéis de aplicação; apenas o proprietário de confiança da RPC pode efectuar essa escrita. INSERT continua a usar a hidratação canónica e as edições que não alteram a escolha permanecem permitidas. Não há GUC de bypass nem alteração de grants da tabela. O fixture cobre recusa do UPDATE directo e polo negado. Não equivale à certificação de todos os escritores de ofertas ou de contas autenticadas reais.

## Estado consolidado do P0 — 06-12-2026

Esta secção é a referência actual e prevalece sobre os estados históricos acima.
PR [#560](https://github.com/moxi-edtech/moxi-edtech/pull/560), branch
`feat/curriculum-template-first`, revisão funcional `afe3d4b`, revisão de testes
`b16e666`. PR aberta em draft, mergeable; sem merge ou deploy de produção.

### Contrato definitivo

Uma matriz curricular por escola, curso, classe e ano lectivo. A turma herda
as disciplinas comuns e resolve uma alternativa de cada grupo (por exemplo,
Inglês ou Francês). Edição curricular transversal à classe; optativas
individuais legítimas mantêm o mecanismo de matrícula existente. Criação e
duplicação usam a matriz publicada, sem copiar docentes, avaliações,
resultados ou ajustes curriculares divergentes. Não há oferta arbitrária
exclusiva por turma. Os três candidatos de personalização foram retirados.

A escolha incompatível é recusada antes de gravar. A API devolve 409 e o
editor mantém o valor anterior. A RPC verifica tenant, papel, polo e contexto
curricular sob lock. O trigger invoker `trg_zz_guard_turma_cohort_choice_write_v1`
protege o UPDATE do mapa de escolhas contra papéis de aplicação, sem GUC de
bypass nem revogar as edições legítimas de outros campos. A autorização
por proprietário de confiança não equivale a certificação de todos os outros
writers privilegiados ou da escrita directa de ofertas.

### Estado efectivo do Supabase isolado

Projecto `klasse-homologacao`, PostgreSQL 17.12. Resolução instalada em
`20261206191205_curricular_cohort_resolution_homologacao_v1`.
A migração `20261206212951_curricular_cohort_integration_homologacao_v1`
foi aplicada com sucesso em transacção única a partir de `afe3d4b`, após
validação DDL com rollback. Incluiu exactamente os sete candidatos:

- `curricular_cohort_choice_writer_v1.sql`
- `curricular_cohort_duplication_v1.sql`
- `curricular_cohort_generation_v1.sql`
- `curricular_cohort_admission_v1.sql`
- `curricular_cohort_enrollment_v1.sql`
- `curricular_cohort_rollover_v1.sql`
- `curriculum_template_first_atomic.sql`

Consulta posterior confirmou registo da migração, RPCs de escolha e duplicação,
trigger activo, EXECUTE autenticado para a escolha e ausência de EXECUTE
anónimo nas RPCs de escolha e duplicação. Não repetir os candidatos já
instalados nem executar replay histórico. Nenhum dado escolar ou esquema de
produção foi alterado nesta frente. A homologação contém zero turmas e zero
utilizadores Auth; isto não prova ausência de divergências em produção.

### Evidência de CI

Snapshot da revisão `b16e666f7227668bf8050070055b43527c153988`: **20/20 workflows aprovados,
0 falhas, 0 em execução**.
O erro de delimitador dollar-quote no fixture de polo foi corrigido em
`b16e666`, sem mudar a implementação SQL instalada.

Workflow [Workspace Student Dossier](https://github.com/moxi-edtech/moxi-edtech/actions/runs/47705276342)
aprovado. Marcadores confirmados nos logs dos jobs PostgreSQL 17:

| Contrato | Evidência |
|---|---|
| Resolução, escolha, UPDATE directo e polo sintético | CURRICULAR_COHORT_RESOLUTION_FIXTURE_PASSED |
| Matrícula e selecção curricular | CURRICULAR_COHORT_ENROLLMENT_FIXTURE_PASSED |
| Admissão e transporte de escolha | CURRICULAR_COHORT_ADMISSION_PATCH_FIXTURE_PASSED |
| Instalação, geração, duplicação e republicação | CURRICULAR_COHORT_TEMPLATE_INTEGRATION_PASSED |
| Concorrência matrícula/publicação | Script curricular_cohort_template_concurrency.py executado no job integrado aprovado |

São fixtures descartáveis, com identidades e partes do contrato sintéticas;
não representam uma sessão Auth real, a transacção financeira integral, ou
homologação HTTP ponta a ponta no ambiente isolado. O job de compatibilidade
com esquema instalado (preparation only) foi skipped; a validação de catálogo
acima é uma verificação separada.

### Critério de encerramento acordado e risco residual

Decisão do responsável pelo produto: não exigir teste HTTP com utilizador
real autenticado como gate isolado, dado que esse cenário não estará disponível.
Registar explicitamente como não executado; não simular uma sessão real nem
activar permissões para contornar a limitação. O critério continua a exigir CI
verde, fixtures PG17 com RLS/identidades sintéticas, validação incremental do
esquema efectivo, concorrência, rollback, idempotência e contratos da aplicação.

- [x] Simplificação e protecção do mapa de escolhas implementadas.
- [x] Sete candidatos instalados e catálogo/permissões verificadas em homologação.
- [x] Fixtures curriculares e regressão de concorrência no CI aprovadas.
- [x] CI integral da revisão funcional/testes.
- [ ] Confirmar paridade de todos os writers/consumidores e reconciliação de
  turmas legadas com evidência antes de activar em escolas com dados existentes;
  não eliminar ofertas históricas ou propagar incompatibilidades.
- [ ] Validar o percurso funcional contra dados sintéticos no esquema efectivo
  de homologação, além da verificação estrutural; sem afirmar que foi executado.
- [ ] Coordenar integração na main, migração incremental de produção e deploy
  em intervenção autorizada, com verificação pós-deploy e plano de rollback.

HTTP autenticado real: **não executado, limitação aceite; não é teste aprovado**.
Nenhuma nova funcionalidade, tabela ou personalização individual será acrescentada
à PR para encerrar este P0. Não declarar produção pronta apenas pelo CI verde.

## P0 — autorização efectiva de criação, edição e duplicação (06-12-2026)

Revisão funcional `e61856a`. A consulta do catálogo em homologação e produção
mostrou somente a política permissiva SELECT e a restritiva de polo em
`public.turmas`: a escrita invoker estava bloqueada mesmo para gestor legítimo.
Não alterar produção nesta intervenção.

O candidato `curricular_cohort_turma_write_authorization_v1.sql` acrescenta
INSERT/UPDATE para o tenant corrente, papel já autorizado pelo contrato de
ofertas, ano activo e turma aberta. Mantém a política restritiva de polo.
Os grants de escrita passam a enumerar os campos da criação/edição/duplicação;
fecho, identidade e configuração docente não podem ser alterados pelo editor
comum. O trigger de escolha canónico permanece activo. Sem nova política DELETE,
sem novo SECURITY DEFINER e sem ampliar papéis de escrita de ofertas. O papel
exacto de secretaria sem vínculo operacional equivalente continua sujeito ao
resolvedor existente; não certificar novos papéis nesta intervenção.
A duplicação usa o mesmo grupo de autorização de ofertas, não copia titular,
regime ou duração docente (defaults da nova turma; configuração pela RPC própria).
Alteração de contexto ou transição de status da turma pelo editor genérico fica
bloqueada: a aprovação/regularização dos rascunhos legados precisa de operação
académica própria com evidência, não uma escrita directa que contorne vínculos.

Instalado incrementalmente em `klasse-homologacao` em transacção única:
`20261206221518_curricular_cohort_turma_write_authorization_homologacao_v1`
(candidato de autorização + substituição da RPC de duplicação, sem replay do
restante lote). A fixture reproduzível
`supabase/ops/tests/curricular_cohort_effective_authorization_v1.sql`
foi executada duas vezes no PostgreSQL 17.12 efectivo: antes da instalação com
DDL/DML revertido e depois da instalação com DML revertido. Ambas retornaram
`EFFECTIVE_CURRICULAR_AUTHORIZATION_PASSED`.

Evidência: matriz publicada com 10 linhas (duas alternativas de língua); 2 turmas
geradas, 1 criada directamente, 1 editada (sala/capacidade), 1 duplicada; 9
ofertas por turma. Retry idempotente, escolha directa recusada pelo trigger,
escolha divergente pela RPC recusada, fecho directo recusado, alteração e
duplicação por aluno recusadas, duplicação cross-tenant recusada. Conta e escola
sintéticas, papel e claims locais à transacção, sem sessão HTTP. Rollback
confirmado: zero turmas e zero utilizadores Auth após o teste. Catálogo confirma
UPDATE nome permitido, UPDATE status_fecho e TRUNCATE negados ao authenticated,
e ambos os triggers activos. O caso de polo restrito permanece coberto pelo
fixture sintético do CI, não foi repetido no esquema efectivo nesta execução.

A validação funcional de criação/edição comum/duplicação deixa de estar
pendente no esquema efectivo. Não generalizar para todo escritor de ofertas,
matrículas reais, aprovação de rascunhos legados ou todos os perfis. CI anterior
(documental `d396dec`) 20/20, novo CI de `e61856a` pendente de conclusão no
momento da alteração. HTTP autenticado real continua dispensado como gate,
não executado. Sem merge ou deploy e sem alteração persistente de dados escolares.

## P0 — retirada da aprovação operacional de turmas

Decisão: novas turmas nascem activas; não criar novos rascunhos de importação. A consulta de produção encontrou 130 turmas activas, 9 arquivadas e zero rascunhos. O backfill existente prepara exclusivamente turmas com classe e currículo publicados, ano activo e sem grupo de escolha por resolver; alternativas exigem criação pela estrutura académica. O importador v4 não cria nem altera turmas; mantém o onboarding de alunos sem matrícula e exige turma activa para migração. O configurador deixa de escrever turmas; as duas assinaturas de aprovação são retiradas da execução pelos papéis de aplicação no candidato incremental. Preservados os estados e dados históricos, sem nova RPC de aprovação. O candidato incremental deriva das definições efectivas de homologação, sem replay de metadados. Validação funcional/CI ainda necessária; não instalado nesta revisão.

### Evidência de homologação — importadores sem rascunhos (06-12-2026)

Candidato `curricular_cohort_import_no_drafts_v1.sql` da revisão `f93b4af` instalado incrementalmente em `klasse-homologacao`, PostgreSQL 17.12, migração registada `20261206222649_curricular_cohort_import_no_drafts_homologacao_v1`. Substitui o estado anterior de instalação pendente. Sem replay histórico.

Testes transaccionais contra as funções efectivas, sem mocks das RPCs, com identidades sintéticas e rollback:

- Antes da instalação: `EFFECTIVE_IMPORT_PASSED` (currículo não publicado bloqueado; backfill cria uma turma activa com ofertas; retry cria zero; migração importa um aluno e uma matrícula activa, zero erros e zero turmas criadas pelo importador; configurador antigo recusado).
- Antes da instalação: `EFFECTIVE_COHORT_IMPORT_PASSED` (grupo de língua por resolver impede criação e execução; sem alunos/turmas parciais; turma criada pelo fluxo académico com Francês é reutilizada; uma matrícula activa, zero erros, nenhuma oferta da alternativa rejeitada).
- Depois da instalação: `EFFECTIVE_IMPORT_POST_INSTALL_PASSED` (currículo por publicar e escolha ausente bloqueados; execução sem turma recusada; mesma revisão de staging reutilizada após preparar turma; migração matricula um aluno; onboarding regista outro aluno sem criar matrícula ou turma; zero erros; configurador recusado).

Catálogo posterior confirma ambas as assinaturas de `aprovar_turmas` sem EXECUTE para authenticated, configurador sem EXECUTE anónimo, importador v4 sem EXECUTE directo para authenticated e sem INSERT de turmas. As identidades e dados dos testes foram revertidos. CI da revisão funcional no momento desta consulta: {"in_progress":1,"success":19}. Nenhum merge, deploy ou alteração em produção. Não equivale a teste HTTP real nem a homologação integral de todos os caminhos CRM e fluxos financeiros; não declarar paridade de todos os escritores/consumidores a partir destes cenários.

## Reconciliação pré-publicação — 06-12-2026

Consulta somente leitura no PostgreSQL 17.6 de produção: 86 turmas activas em anos activos, 774 linhas previstas e 774 ofertas exactas, zero diferenças e zero currículos por classe ausentes. As 43 divergências inicialmente contabilizadas pertencem exclusivamente a anos inactivos (2025); há ainda 9 turmas arquivadas em ano activo com 18 ofertas históricas adicionais. No total, 53 turmas históricas, 702 ofertas, 585 matrículas, 3249 avaliações e 4 pautas oficiais; nenhuma oferta sem contexto escola/curso/classe válido. Sete matrículas ainda activas em ano inactivo ficam para o processo próprio de fecho, não para esta PR. Não reactivar anos, remover ofertas, gerar notas ou reclassificar matrículas para impor a matriz corrente.

Alteração proposta: restringir sincronização, escolhas e criação de avaliações a turmas activas abertas, sem eliminar a protecção de identidade da publicação nem os vínculos históricos. Adicionado cenário de republicação com turma arquivada à fixture. O candidato complementar de avaliações foi derivado da função efectiva de produção; instalar após os candidatos curriculares. Validar em homologação antes da publicação. Sem alteração persistente de produção.

### Evidência de preservação histórica em homologação

PostgreSQL 17.12 efectivo, revisão funcional `18e1a04`: substituições temporárias das funções de sincronização, guardas, escolha e avaliações em uma transacção com dados sintéticos e ROLLBACK. Os períodos oficiais já materializados pelo fluxo académico foram reutilizados; nenhum trigger de calendário foi desactivado. Resultado `EFFECTIVE_HISTORICAL_PRESERVATION_PASSED`: 9 ofertas arquivadas integralmente preservadas (JSON completo), 81 avaliações históricas integralmente preservadas (JSON completo), 9 IDs operacionais preservados na republicação, escolha em turma arquivada recusada, nova sincronização sem inserts/updates. Não foram testadas individualmente todas as dependências de notas/frequências/pautas; a evidência de preservação de IDs não equivale à execução desses fluxos. Sem instalação persistente deste último lote nem escrita de produção. Fixture reproduzível em `supabase/ops/tests/curricular_cohort_effective_historical_preservation_v1.sql`. Corrigido o delimitador DO da fixture do CI; a falha PAP `future act accepted` na frente Gracefulness Academic Carryovers permanece por investigar separadamente, sem alteração da regra PAP.


## Decisão de produto vigente — 07-12-2026 (#565)

A escola pode adaptar o catálogo KLASSE no seu currículo comum versionado por escola, curso, classe e ano: disciplinas, cargas, classificações e optativas. A turma herda a matriz publicada; a única diferenciação pretendida por turma é a escolha de língua estrangeira definida no currículo. Optativas individuais continuam no contrato de matrícula. Não existe oferta adicional exclusiva de turma nem cópia de ajustes locais divergentes da matriz.

A revisão #565 retira os candidatos de personalização por turma e as respectivas alterações nos leitores, geradores, duplicação e interface, restaurando os contratos integrados pela #560. Mantém apenas o filtro activo/aberto da consulta de escolhas e testes de regressão. Turmas históricas, ofertas, docentes, matrículas, avaliações, notas e pautas não são alteradas. Não instalar os candidatos retirados, nem executar DROP ou replay. Divergência legada permanece bloqueada para revisão pelo fluxo académico existente, sem perda de dados.

O motor de grupos exclusivos existente é genérico. A restrição de novos grupos à língua estrangeira exige revisão transversal dos escritores e classificação explícita das disciplinas, não inferência por nomes. Consulta somente leitura em produção e homologação: nenhum grupo materializado; área curricular maioritariamente nula em produção. Não declarar essa restrição semântica implementada por esta revisão. Nenhuma migração nova é necessária para remover o escopo de personalização.


## Auditoria de produção — 09-12-2026: componentes de língua estrangeira

Consultas exclusivamente de leitura: 0 matrizes activas publicadas com grupo exclusivo; 93 turmas activas/abertas com disciplinas detectadas por nomenclatura de língua estrangeira. As 11 turmas com dois nomes pertencem a Ciências Humanas (8 Colégio Zinga, 3 Escola KLASSE), com dois componentes independentes do preset: Língua Estrangeira (3 tempos), Língua Estrangeira II (4 tempos), ambos core. Não são uma duplicação demonstrada. Não fundir estes componentes, não inferir a língua real a partir de um nome genérico e não converter automaticamente dados históricos. Os grupos exclusivos escolhem uma alternativa por componente; o mesmo curso/classe pode ter turmas com alternativas diferentes. A segunda língua de Ciências Humanas deve conservar o seu componente próprio. O candidato #630 impede o agrupamento dos dois componentes oficiais distintos com base no preset, não no nome editável do catálogo. Para adoptar grupos nos currículos existentes, é indispensável identificar a alternativa efectivamente ensinada em cada turma e reconciliar vínculos antes da publicação. Não houve escrita de produção.


## Plano de reconciliação institucional — CRM Zinga e escola de teste (09-12-2026)

Fonte: onboarding Zinga, `cursos_curriculares` e secção CRM `estrutura`, revisão 2 pendente. As classes 10–12 de Ciências Económico-Jurídicas (CEJ), Ciências Físicas e Biológicas (CFB) e Ciências Humanas (CCH) listam Inglês e Francês. Comunicação Social, 12–13, não lista língua estrangeira. Não atribuir língua a este último curso. Não inferir uma escolha de turma do facto de ambas constarem do CRM. A importação de alunos não conservou o valor de língua estrangeira em staging. Há indícios documentais individuais de Inglês em CEJ-11-M-A, CEJ-11-N-E, CFB-11-T-D e CCH-11-M-C; não são confirmação institucional.

Plano inicial expressamente autorizado pelo responsável KLASSE: Inglês como default provisório, determinístico e reversível (não uma declaração de língua efectivamente ensinada). Nos cursos gerais com um componente, disponibilizar Inglês/Francês e escolher inicialmente Inglês por turma. CCH tem dois componentes oficiais independentes de 3/4 tempos: preservar ambos, proposta provisória Inglês no primeiro e Francês no segundo; não transformar ambos num único grupo. A permuta futura entre componentes é uma operação conjunta que deve manter duas línguas distintas e preservar a evidência. Não aplicar a regra de uma língua global a este curso.

| Curso Zinga | Turmas actualmente activas/abertas em 2026 | Plano |
|---|---|---|
| CEJ | CEJ-10-M-A, CEJ-10-N-E, CEJ-10-T-I, CEJ-11-M-A, CEJ-11-N-E, CEJ-11-T-I, CEJ-12-M-A, CEJ-12-N-E | Inglês provisório; Francês disponível |
| CFB | CFB-10-M-D, CFB-10-M-H, CFB-10-N-G, CFB-10-T-DD, CFB-11-N-G, CFB-11-T-D, CFB-11-T-DD, CFB-12-T-D | Inglês provisório; Francês disponível |
| CCH | CCH-10-M-C, CCH-10-N-F, CCH-11-M-C, CCH-11-M-I, CCH-11-N-F, CCH-11-T-I, CCH-12-M-C, CCH-12-N-F | Inglês I / Francês II provisórios |

Divergência CRM vs operação: CCH-10-T-I consta do CRM mas não foi encontrada entre as turmas activas com oferta de língua estrangeira; CCH-11-M-I aparece na operação mas não na secção CRM. Não criar, eliminar ou fundir turmas com base nesta comparação. Consultar a estrutura institucional antes de corrigir.

Apenas a Escola KLASSE está activa com nome semelhante ao indicado para a escola de teste; não existe registo com nome literal Colégio Clássico. Plano de teste, sujeito à confirmação de identidade: Inglês nos 16 componentes genéricos primários, Francês nos 3 componentes II de CCH, manter os 2 componentes já nomeados Língua Inglesa; contabilizar 18 turmas/21 componentes (19 genéricos, incluindo 3 II, e 2 explícitos).

Curtume: 7 turmas activas no ano 2026 têm provas aprovadas de Inglês associadas à matriz da classe (série A; confirmar cobertura B). Manter ofertas, horários e docentes existentes; não adicionar Francês apenas para forçar um grupo. A configuração escolar genérica de idioma permanece vazia nas três escolas; não usar este campo global como substituto da escolha por turma.

Preflight de produção (só leitura, turmas activas/abertas de anos activos): Zinga 32 ofertas, 270 avaliações, 74 referências de horário, zero notas/aulas/docentes nas ofertas identificadas; Escola KLASSE 21 ofertas, 72 avaliações, 33 referências de horário, zero notas/aulas/docentes; Curtume 7 ofertas, 16 referências de horário, 2 ofertas com docente. Os contadores de horário incluem versões existentes e são referências, não necessariamente tempos publicados únicos. Mesmo sem notas, as ofertas e avaliações têm identidade; a substituição genérica por nova disciplina não deve criar uma segunda oferta nem destruir IDs. A fronteira actual rejeita mudança de escolha divergente de oferta existente e a operação atómica de grupo rejeita turmas não reconciliadas. Logo, a adopção necessita de reconciliação transaccional homologada, incluindo a preservação de IDs de turma_disciplinas e avaliacoes, referências de horários e matrículas, versão oficial esperada, bloqueios canónicos, tratamento de ambas as línguas e auditoria de escolha provisória versus confirmada. Não simular sessão institucional, desactivar guardas, alterar catálogo partilhado ou usar SQL directo para contornar o escritor. Não houve alteração de produção; plano documentado, não aplicado.


### Preflight executável de reconciliação — 09-12-2026

`supabase/ops/curricular_language_reconciliation_preflight.sql` foi executado somente em leitura na produção. Escopo por UUID das três escolas activas, ano activo 2026, turmas activas abertas, componentes de língua reconhecidos pela identidade actual. Gera manifesto por oferta com currículo/matriz/identidade de oferta exactos, escolha provisória ou preservação, bloqueios detectados e fingerprint observacional (não é autorização de escrita nem prova integral de ausência de dependências). Resultado:
- Zinga: 24 turmas, 32 componentes (24 Inglês provisório, 8 Francês II provisório), 32 bloqueados; 32 snapshots de avaliação, 270 avaliações, 42 referências em horários publicados, 23 arquivados, 9 rascunhos. Fingerprint `025201664dcbf085192d7b3e0d5d9b3a`.
- Escola KLASSE: 18 turmas, 21 componentes (16 Inglês provisório, 3 Francês II provisório, 2 explícitos preservados), 11 bloqueados, 8 sem os bloqueios consultados; 72 avaliações, 11 referências em horários publicados, 12 arquivados, 10 rascunhos. Fingerprint `0f513ca745aa6e5815be480eb1846a4b`. A escola de teste não tem autorização implícita para editar histórico.
- Curtume: 7 componentes preservados; 12 referências de horário publicado e 4 arquivadas. Fingerprint `d54929a7c15b730ff290473836c8cf9c`.

Bloqueios confirmados no corpo efectivo: `internal.raa_offering_snapshot_guard_v1` exige equivalência da matriz para oferta com snapshot; `trg_validate_quadro_published_conflicts` protege horários oficiais contra alterações directas; `internal.guard_curriculum_matrix_write` torna matriz publicada imutável; o escritor de escolha e a publicação canónica não têm uma operação explícita de troca de identidade da oferta genérica. Não aplicar `UPDATE` global ao catálogo (afectaria histórico), não desligar triggers, não simular sessão, não usar rebuild destrutivo. A existência de 8 componentes sem os bloqueios consultados não torna o conjunto de uma classe automaticamente elegível. A futura reconciliação deve avaliar também vínculos de matrícula, calendário de avaliações, exames, pautas, dependências e atribuições legadas, confirmar a equivalência dos contratos e usar versões de horários. Apenas depois poderá ser instalada uma operação incremental homologada. Esta revisão ainda não disponibiliza um escritor de reconciliação.

Diferença estrutural CRM: CCH-10-T-I não existe na oferta activa de Humanas; CCH-11-M-I existe e tem uma matrícula, CCH-11-T-I tem seis. Não mover estudantes ou corrigir identidade de turma com base apenas na diferença entre os dois inventários. Todas as ofertas mantidas. Nenhuma escrita em produção.


## Implementação candidata da transição inicial — 09-12-2026

`supabase/migration_candidates/curricular_language_transition_v1.sql`: operação atómica por escola/curso/classe/ano, com versão publicada esperada e manifesto explícito para todas as turmas activas. Utiliza o executor RLS-bound `klasse_curriculum_writer`, sessão viva, capacidade curricular, escopo de pólo, locks de currículo/docentes/horários e locks de linhas de turma, matrículas, ofertas, avaliações e matriz. A leitura privada de evidências não devolve dados de alunos; não concede DML sobre notas, frequências nem horários oficiais. O candidato acrescenta um lock por oferta a aulas (a relação efectiva não tem FK para a oferta), sem lock de tabela. As funções auxiliares privadas não são executáveis por anon/authenticated/service_role. A entrada pública permanece sem EXECUTE para os papéis da aplicação até homologação efectiva; nenhuma DDL aplicada em produção.

- Cria versão editável por escritor canónico, reutiliza catálogo apenas com metadados equivalentes e nunca renomeia a disciplina genérica histórica.
- Num componente único, cria as alternativas Inglês/Francês na matriz e utiliza o escritor de grupo e de escolha da turma. Em dois componentes oficiais, a primeira transição é Inglês I/Francês II, mantendo as cargas distintas; não suporta permuta arbitrária por turma em Ciências Humanas nesta revisão.
- O guard de snapshot ganha uma excepção estrita para o executor fixo, transição de genérico para língua nomeada entre matriz publicada e rascunho sucessor, equivalência de política e ausência de evidência realizada. O snapshot, modelo e ID da oferta ficam intactos; a identidade da disciplina de avaliação é resolvida pelo trigger existente. Preserva todas as avaliações pré-existentes por ID e conteúdo.
- Publica por `curriculo_publish_atomic_v2`, sem rebuild. Para os horários afectados, cria nova versão oficial pelo par `ensure_horario_versao` / `upsert_quadro_horarios_versao_atomic`; preserva versão anterior e respectivos itens, remapeia rascunhos existentes pelo mesmo escritor e rejeita qualquer alteração não autorizada a slot, sala ou docente. Falha em qualquer fase reverte o conjunto inteiro da classe.
- Preflight confirma os hashes exactos dos corpos instalados antes de alterar o guard e usar os escritores. O candidato é incremental, não é uma migração final.
- Auditoria somente leitura: 32/32 snapshots Zinga coincidem com o resolvedor actual, tipo trimestral. Nos 32 componentes Zinga e 19 genéricos Escola KLASSE consultados não existem calendários de avaliações, provas, escolhas individuais por matrícula, atribuição legada, docente em horário activo, conclusões de pauta ou dependências directas detectadas, e a identidade de avaliação coincide com a disciplina original. Não é uma aprovação de escrita. A Escola KLASSE tem um conflito adicional: o catálogo genérico tem modelo legado atribuído, mas o Inglês já existente não tem o mesmo valor. O candidato bloqueia essa incompatibilidade, sem alterar o catálogo global; é preciso homologar a equivalência e os consumidores legados.
- Job PG17 isolado `language-transition-postgres`: fixture acrescenta os corpos efectivos de avaliação/horários/cohort consultados e mantém doubles explícitos de identidade/sessão, pólo, tipo técnico e contexto de auditoria. Asserções cobrem escolha Inglês/Francês em turmas diferentes, identidade das ofertas e avaliações, snapshots, histórico de horários, rascunhos, rollback depois da publicação curricular, sessão revogada, tenant errado, escopo parcial e ACL de activação. O job não reexecuta migrações históricas. Execução e concorrência com esquema efectivo/autenticação HTTP continuam critérios de aprovação, não resultados presumidos.

Pendente: CI integral, teste concorrente dos produtores de evidência, reconciliação com main, homologação com schema efectivo e sessões autorizadas, compatibilidade de catálogo da Escola KLASSE e activação controlada. Curtume permanece intocado. Alteração posterior de língua já explicitamente leccionada exige outro fluxo de revisão de evidência; não é autorizada pela transição inicial. A revisão CRM continua pendente. Nenhuma escrita em produção.
