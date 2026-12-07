# Personalização curricular — Template-First

## Contrato de produto

A escola selecciona um modelo do catálogo KLASSE e confirma a matriz herdada.
Só edita diferenças; não inicia um currículo existente em branco. Curso sem modelo
requer modelo central validado. O catálogo global não é alterado pela escola.

- Catálogo: curriculum_presets / curriculum_preset_subjects (só activos para novas instalações).
- Matriz efectiva: curso_curriculos + curso_matriz, por escola, curso, classe e ano.
- Proveniência: preset_subject_id deve sobreviver à criação de rascunho e republicação.
  Uma disciplina adicionada pela escola não necessita de inventar uma origem global.
- Escolhas de turma: integrar a frente feat/curricular-cohort-integrity.
- Turma: turma_disciplinas como projecção da matriz publicada e das opções resolvidas.
  A instalação não deve voltar a aplicar o catálogo sobre personalizações existentes.

## Incremento inicial nesta branch

1. Reutilização do helper ensureEditableCurriculoForClass pelas entradas existentes.
   Validar a classe no tenant e curso, validar o ano no tenant e impedir edição
   de uma classe vinculada explicitamente a outro ano.
2. Preservação da proveniência, excepção de avaliação e metadados de avaliação/horário
   ao clonar a matriz publicada (helper e instalador legado).
3. Filtrar sujeitos inactivos do catálogo no instalador legado.
4. Testes de regressão e extensão do workflow existente.

## Próximos incrementos / gates bloqueantes

- Inventariar escritores directos e efectivos: instalação orquestrada, apply-preset,
  onboarding, editor por turma/classe, edição de disciplinas, publicação, virada e
  importação. A existência de helper partilhado não prova SSOT.
- Materializar rascunho e cópia em transacção única. Hoje a sequência REST permite
  um rascunho visível antes de a cópia terminar; não tratar uma cópia parcial como válida.
  Consolidar mecanismo existente, sem criar publicadores concorrentes.
- Reinstalação deve detectar currículo escolar existente antes de escrever; nunca
  repor silenciosamente disciplinas desactivadas, cargas ou modelos adaptados.
- Resolver classificação, alternativas e facultativas; integrar escolhas da turma
  com a frente curricular-cohort-integrity, sem reintroduzir ofertas excluídas.
- Revisar curriculo_publish_atomic_v2, curriculo_sync_published_offerings,
  curriculo_rebuild_turma_disciplinas, gerar_turmas_from_curriculo e tg_fill_turma_disciplinas.
  Actualização incremental, preservando IDs referenciados, docentes, horários,
  avaliações, notas e resultados publicados; conflitos devem bloquear só a mutação insegura.
- Editor único: seleccionar modelo, comparar com matriz escolar, ajustar só diferenças,
  adicionar/remover, editar carga e opções, prévia de impacto e confirmação. Abrir
  o mesmo editor a partir de Cursos, Disciplinas, Turmas e onboarding.
- Validar em ambiente isolado, com PostgreSQL 17, concorrência, RLS, rollback,
  idempotência, ano lectivo e isolamento entre escolas. Homologar também
  cursos CEJ, CFB e CCH do Zinga e o modelo Comunicação Social quando validado.

Este incremento não certifica sincronização automática nem SSOT integral. Sem
migração aplicada, merge ou alteração de dados de produção.

## Acompanhamento do Sprint 3 — revisão da branch

Referência examinada: `fe8c138d3198d41fc0d90b8ceb2fb7cee67c323a`.
O inventário abaixo descreve código existente; não é homologação nem certificação
de que os candidatos SQL estão instalados num ambiente partilhado.

| Item | Estado observado | Evidência e pendência |
|---|---|---|
| Criação em massa | Implementação consolidada, por homologar | Commit `03a2818db` converge os caminhos legado e explícito. Validar os fluxos autenticados. |
| Duplicação individual e seleccionada | Implementada, por homologar | `TurmasListClient.tsx` reutiliza a selecção e chama `/api/escolas/[id]/turmas/duplicar`. Validar administração e secretaria. |
| Nomes, códigos e designações | Implementados, por homologar | O diálogo e `curricular_cohort_duplication_v1.sql` recebem e validam os dados de cada cópia. |
| Herança de disciplinas e ajustes | Implementação parcial, por homologar | O candidato exige correspondência com a matriz publicada e copia carga, classificação, períodos, horário e média. Turmas com ofertas divergentes são bloqueadas; personalizações fora desse conjunto exigem análise. |
| Dados operacionais | Implementação para não copiar, por homologar | O candidato cria nova turma e não copia atribuições docentes nem identidades de avaliação; verificar os demais consumidores no ambiente de teste. |
| Atomicidade e isolamento | Testes existentes, resultado actual por confirmar | `curricular_cohort_template_integration_v1.sql` contém cenários de rollback e tenant; executar no PostgreSQL 17 e validar permissões efectivas. |
| Editor de disciplinas | Existente, por homologar | Confirmar preservação de ajustes e comportamento na republicação com dados académicos relacionados. |

Os candidatos SQL permanecem sujeitos a validação incremental, permissões e RLS,
homologação autenticada e aos gates de merge. A existência dos testes não comprova
que foram executados neste levantamento. Os restantes itens dos Sprints 0–10
permanecem no backlog apresentado na PR até serem revistos com evidência própria.

### Validação local posterior — duplicação

- O candidato compara agora todas as ofertas da origem com a matriz esperada.
  Oferta adicional ou legada sem identidade correspondente bloqueia a duplicação,
  evitando uma cópia que perderia disciplinas silenciosamente. A cópia automática
  dessas ofertas continua pendente.
- Em PostgreSQL 17 descartável, `curricular_cohort_template_integration_v1.sql`
  passou com o cenário de oferta extra e sem escrita parcial. O fixture anterior
  usava um vínculo nulo que não representa o `NOT NULL` do esquema histórico;
  o cenário foi substituído por uma oferta com vínculo válido à outra alternativa. O teste
  existente de concorrência entre matrícula e publicação também passou.
- O fixture utiliza identidade e validador de publicação sintéticos; não prova RLS
  e permissões reais, HTTP autenticado nem aplicação dos candidatos em homologação.
- Em `klasse-homologacao`, consulta apenas de leitura confirmou `curso_matriz_id`
  obrigatório e ausência das funções de duplicação e resolução de opções. Sem os
  candidatos instalados, não há teste autenticado ponta a ponta dessa versão.
  Copiar uma oferta de outra alternativa como extra pode contradizer a escolha
  curricular e os validadores de matrícula; distinguir essa divergência de uma
  personalização legítima antes de permitir a cópia automática.

### Aplicação incremental em homologação — 2026-12-06

- Aprovação `FA3C7DE3-765F-47AA-8B29-E74941A0B434`: candidato
  `curricular_cohort_resolution_v1.sql`, SHA-256
  `c205958b44d654b4c5126b87538300866af4b18f4074f199b2a00a590d42cd50`.
- Aplicado ao projeto `klasse-homologacao`, migration
  `20261206191205_curricular_cohort_resolution_homologacao_v1`. Consulta posterior
  confirmou as duas colunas, a função de resolução e EXECUTE para `authenticated`,
  sem EXECUTE para `anon`.
- Duplicação ainda não instalada. Essas verificações não provam permissões RLS
  efectivas, sessões reais, percurso HTTP, nem preservação de ofertas adicionais.
  Outros candidatos e homologação completa continuam pendentes.

### Duplicação de ofertas de versão anterior

O candidato de duplicação aceita uma identidade anterior apenas quando ela tem
correspondência única com a matriz publicada e os mesmos atributos de matriz,
seguindo o critério de equivalência do sincronizador. A cópia usa a identidade
publicada e preserva os ajustes editáveis da oferta, sem copiar docente. Oferta
sem equivalente, alternativa incompatível ou equivalência ambígua permanece
bloqueada. A preservação de disciplinas efectivamente fora da matriz publicada
continua pendente.

O fixture integrado PostgreSQL 17 passou com versão equivalente, preservação de
ajustes, versão alterada rejeitada, alternativa incompatível e rollback. O teste
de concorrência matrícula/publicação também passou; é um fixture sintético e não
substitui teste autenticado ou validação de permissões reais. Esta revisão do
candidato de duplicação não foi instalada em homologação.

### Identidade de oferta personalizada

O candidato `curricular_turma_personalizada_v1.sql`, aprovado no run
`DFCF8A67-DEED-44FF-9B73-D755DCD95DEE`, adiciona um indicador que inicia em
`false`. O fixture PostgreSQL 17 passou e verificou que as ofertas existentes
não são automaticamente classificadas como personalizadas. O candidato ainda
não foi instalado. Nenhuma oferta é copiada por causa deste indicador: faltam
escrita autorizada e auditada, validação contra alternativas rejeitadas e
integração dos leitores que exigem matriz publicada antes de ativar o fluxo.
O fixture também verifica que marcar como personalizada uma alternativa
rejeitada não permite a sua duplicação; neste momento isso acontece porque
todas as ofertas extras continuam bloqueadas.

### Leitores de matrícula — candidato local

Uma função candidata valida a marca de personalização, escola, turma, curso,
classe e ano. Por segurança, aceita apenas matriz activa sem grupo, pertencente
a currículo arquivado, sem a mesma disciplina na matriz publicada. Os leitores
de opções e de transferência passam a usar essa validação. Não há autorização
automática para opções curriculares rejeitadas nem para ofertas históricas sem
marcação. O fixture de matrícula em PostgreSQL 17 confirmou leitura e seleção
de oferta válida, exclusão de alternativa rejeitada e isolamento entre escolas.

A duplicação de ofertas adicionais está implementada em candidato local. A
integração dos demais consumidores continua pendente. Nenhum destes candidatos
foi instalado em homologação e o fixture não comprova RLS efectivo nem HTTP
autenticado.

### Duplicação de ofertas adicionais — candidato local

A função candidata copia ofertas marcadas que passem a validação de contexto e
não correspondam a disciplina da matriz publicada. A cópia não transfere o
professor; preserva os campos editáveis e confirma a oferta na mesma transacção.
O fixture PostgreSQL 17 passou com uma oferta adicional legítima e alternativa
rejeitada marcada. A marca ainda não tem escrita autorizada e auditada, e a
geração de avaliações e os demais consumidores ainda não foram integrados.
Não instalar este candidato isoladamente: falta homologação com esquema, RLS e
permissões reais e o fluxo académico completo.

### Protecção da marca e avaliações — candidatos locais

O trigger candidato valida e audita a marca em inserções e alterações directas,
recusa remoção sem reconciliação e verifica nova escola, turma ou matriz quando
a identidade muda. O gerador candidato reutiliza o contrato de modelo de avaliação
existente e considera ofertas personalizadas válidas. No fixture PostgreSQL 17,
a marca válida foi auditada, uma escrita não autorizada e uma alternativa
rejeitada foram recusadas, e as avaliações trimestrais foram geradas sem
duplicação; o modelo anual não gerou avaliações trimestrais.

Faltam uma entrada de aplicação para adicionar/marcar a oferta, validação dos
outros consumidores, testes com RLS e sessões reais e homologação integral.
Os testes usam identidade e partes do modelo sintéticas. Os candidatos não foram
aplicados em homologação.

### Escolha por turma no editor da classe — candidato local

O editor de currículo da classe já mostra os grupos exclusivos
(`curso_matriz.grupo_opcao_turma`), permite criar a escolha com
`curriculo_assign_cohort_group` e guardar uma alternativa por turma em
`turmas.opcoes_curriculares_turma` através do writer candidato
`curriculo_set_turma_cohort_choice`. A composição comum continua a ser a
mesma para todas as turmas da classe; só a alternativa do grupo varia.
A aplicação é bloqueada até todas as turmas terem escolha válida e
guardada, e uma escolha divergente de oferta já materializada fica
sinalizada para revisão em vez de ser trocada automaticamente. O writer
não está instalado em homologação; sem ele, o editor mantém a leitura e
recusa a escrita com 503. Continua a faltar a regularização automática de
classes legadas com as duas alternativas materializadas.

### Decisão de simplificação — 2026-12-06 (substitui os incrementos de oferta adicional)

O currículo comum pertence à escola, curso, classe e ano lectivo. As turmas
herdam a matriz publicada e escolhem apenas alternativas previstas nessa matriz.
As optativas individuais legítimas continuam no contrato de matrícula.
A edição de disciplinas, carga, períodos e classificação é transversal à classe.
A escola mantém a personalização do currículo comum face ao catálogo.

- Retirar da linha activa os três candidatos de marca/guard/avaliações de ofertas
  personalizadas e as dependências. Os relatórios anteriores são evidência
  histórica de trabalho substituído, não instruções de instalação. Não executar
  DROP nem alterar dados reais.
- Duplicar usando a resolução publicada, incluindo equivalência inequívoca entre
  versões. Oferta histórica extra, ambígua ou incompatível bloqueia a cópia;
  a origem fica intacta. Os campos curriculares vêm da matriz, não de ajustes
  divergentes da origem. Não copiar docentes, resultados ou modelos congelados.
- Manter o gerador existente de avaliações e os leitores de matrícula e
  transferência sem a excepção de personalização por turma. Preservar histórico.
- Backlog P0: regularização de turmas legadas, escritores directos, permissões,
  escolha/sincronização/publicação concorrentes, paridade dos consumidores e
  validação incremental PG17/RLS/HTTP. Sem gate adicional.

Este incremento altera candidatos e fixtures, não o esquema instalado. CI do
novo commit e homologação autenticada permanecem obrigatórios.

### P0 — escolha incompatível

O writer de escolha recusa divergência antes da persistência, mesmo perante rascunho; API/UX devolvem conflito e mantêm escolha existente. Os fixtures passaram a exigir rollback, não apenas sinalização. A regularização de turmas históricas e a homologação real permanecem gates.

### P0 — escrita directa e polo

A protecção da escolha passa a ser instalada junto da RPC existente: trigger invoker, sem revogar as edições legítimas de outros campos e sem parâmetro de sessão que possa ser forjado. A RPC aplica a autorização de polo já existente. Testes sintéticos de escrita directa e polo adicionados; validar CI e homologação efectiva.

### Estado consolidado — 06-12-2026

O [estado consolidado do P0](../curricular-cohort-integrity.md#estado-consolidado-do-p0--06-12-2026)
é a fonte actual para a PR #560, substituindo as indicações históricas de
candidatos não instalados e de personalização por turma. Regista a instalação
incremental em homologação (20261206212951), a evidência de CI em `b16e666`,
a decisão de não bloquear exclusivamente pela ausência de utilizador Auth
real, os riscos residuais e os critérios de integração. Não houve deploy ou
merge de produção.


### Decisão vigente — 07-12-2026

A decisão de simplificação permanece: catálogo adaptável por escola, currículo comum versionado, turmas com a escolha linguística prevista na matriz e optativas individuais na matrícula. A PR #565 não introduz oferta adicional por turma. Os candidatos de personalização e as respectivas alterações foram retirados da linha activa; a implementação canónica da #560 permanece. Consulte a decisão de 07-12-2026 em docs/curricular-cohort-integrity.md para limites e evidências. A restrição semântica do mecanismo genérico de grupos não é certificada por esta revisão.
