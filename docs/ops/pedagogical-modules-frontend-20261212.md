# KLASSE — Consolidação do frontend pedagógico
Data: 2026-12-12
Branch: `fix/pedagogical-interface-parity`
Base: `f889e29fb33912285493e543f67658314c7aab93`
Estado: composição local implementada; homologação autenticada e publicação pendentes.

Este relatório descreve as alterações locais, incluindo a continuação da entrega de Alunos. Não é um PASS global do contrato de engenharia nem autoriza merge. A evidência de componentes e APIs fictícias não comprova permissões PostgreSQL, RLS ou operações em produção.

## Composição canónica

| Domínio | Implementação reutilizada | Acções e fronteiras |
| --- | --- | --- |
| Alunos | AlunosListClient e AlunoPerfilPage | Consulta académica, pesquisa, filtros, ordenação e paginação; contexto preservado na ficha. Sem criação administrativa, credenciais ou dados financeiros. |
| Turmas | SecretaryCardView em TurmaDirectoryCards, TurmaForm e o gerador de CurriculumConfigurationWorkspace | Os dois portais importam os mesmos cartões. Editar, gerir docentes, consultar currículo e horário partem do cartão. A edição pedagógica usa a variante académica do formulário canónico e o PATCH com expected_updated_at. |
| Professores | ProfCard, ProfDetailDrawer e TeacherWorkloadEditor | Mesmos cartões, drawer e edição de carga; BI, contactos privados, contrato e credenciais não são apresentados na variante pedagógica. Valores desconhecidos não são apresentados como zero. |
| Atribuições e regimes | TurmaAtribuirProfessoresModal | Atribuição individual e em lote, substituição, monodocência/misto e remoção do vínculo. Acções filtradas separadamente por assign, replace, remove e regime. Os endpoints e os parâmetros de concorrência existentes são preservados. |
| Currículo | CurriculumConfigurationWorkspace | DisciplinaModal, CurricularChoiceEditor, CurriculumBatchEditor, classes, gerador e publicação. Sem consultas de setup/impact, setup/status, commit global ou auto-resolve no modo pedagógico. Exclusão de classes persistidas fica fora dessa variante. |
| Horários | HorariosWorkspace, SchedulerBoard e o adaptador pedagógico existente | Consulta, edição e publicação conforme o contrato do editor existente. Configuração estrutural e atalhos não autorizados do montador não são concedidos pela composição. |
| Notas e reaberturas | GradeOverview, ActivityPautaPreview e NotasReaberturaPanel | Mesmos leitores e painéis canónicos; nenhuma nova competência de escrita de notas é concedida. |
| Provas | ProvasPortalPage e ProvasWorkspace | Uma implementação de revisão, autoria, editor e distribuição; a apresentação respeita os flags devolvidos pelo guard e pela API. Não se força author/admin/distribute no frontend. |
| Planos de aula | PlanosAulaReviewPanel | Consulta, aprovação e devolução com motivo. A Central de Aprovações aceita planos apenas quando a autoridade os inclui. |
| Frequência | AttendancePeriodClosure | O detalhe canónico da turma e o portal pedagógico usam a mesma confirmação e escritor de fecho. Estado desconhecido continua por confirmar; erros são mostrados dentro da confirmação. |
| Fechos académicos | AcademicClosingWorkspace, AcademicClosingReadinessWorkspace e AcademicClosingChecksWorkspace | Assistente, cockpit e sanidade partilhados com as rotas existentes; contexto institucional nos breadcrumbs e regresso. A variante pedagógica não apresenta contactos privados do cockpit. |
| Calendários | SchoolCalendarAgenda e CalendarioAvaliacoesClient | Agenda institucional em consulta. Planeamento e mutações do calendário de avaliações dependem de calendar.manage; sem essa competência não surgem as acções de escrita/publicação. |
| Relatórios | MapaAproveitamentoClient | Mesmo formulário de turma/período e tabela do relatório académico, sem relatórios financeiros. |
| Documentos oficiais | DocumentosOficiaisBatchClient | Tipos académicos explícitos: trimestral, anual e boletim_trimestral. Certificados e lançamento de notas não são concedidos pela variante. Download apenas com URL devolvida pela API; lote concluído sem URL não é anunciado como ficheiro disponível. |
| Avaliação e frequência | AvaliacaoUnificadaClient | Mesmo formulário e escritor canónico de regras pedagógicas, em composição contextual. |

O menu parte da sidebar canónica. Os aliases são exactos e sujeitos a canAccessDirectorArea; não há equivalência do Director Pedagógico com admin_financeiro. As implementações antigas de leitura/edição administrativa continuam a ter o seu papel próprio. Dados académicos incompletos são identificados como tal; não são preenchidos com valores financeiros, zeros ou uma saúde presumida.

## Verificação executada

- 95 testes na selecção alargada: apresentação, navegação por competência, turmas, docentes, atribuições em lote, documentos, calendário e contrato de execução de fechos.
- 5 testes da listagem académica de alunos.
- TypeScript: `tsc --noEmit --pretty false -p apps/web/tsconfig.json` terminou com código 0.
- ESLint com `--quiet` em todos os ficheiros TypeScript/TSX alterados e novos de src terminou com código 0.
- `git diff --check` sem erros.
- Remote Desktop Commander executou uma verificação real do diff no dispositivo autorizado; a linha com whitespace encontrada foi corrigida e a verificação local final ficou limpa.

Os 100 testes aprovados são uma contagem de testes, não uma percentagem de cobertura nem homologação integral.

## Percursos observados no Chromium

Os componentes são reais. Identidade, respostas HTTP e dados são fictícios. As interacções não escreveram dados no Supabase.

| Percurso | Resultado observado |
| --- | --- |
| Professor pedagógico em 390 px | Drawer abre, editor de carga aparece; BI, email privado e carga contratual ausentes; zero overflow horizontal. |
| Professor do Director-Geral em 390/1280 px | Campos pessoais e contratuais e acções administrativas continuam presentes na sua apresentação. |
| Cartão canónico de turma em 390 px | Abre directamente TurmaForm; guardar fecha a modal. A acção de docência abre a modal canónica. Sem overflow horizontal. |
| Falha 503 na edição de turma | Modal permanece aberta com o erro e o valor de sala escrito. Cancelar permite preservar ou descartar a edição. |
| Remover e voltar a atribuir docente | DELETE inclui professor_anterior_id e scope=subject; a releitura mostra disciplina sem professor, apresenta o selector, e o POST de atribuição repõe o vínculo na fixture. |
| Falha 503 na remoção | Mensagem aparece dentro da confirmação; vínculo e contexto são preservados. |
| Docência sem competências de escrita | Zero botões de gerir regime, substituir, remover e atribuir a outras turmas. |
| Currículo em 390 px | Modal de disciplinas e formulário completo de nova disciplina abrem; validam nome/sigla e submetem ao escritor canónico. |
| Gerador de turmas | Pedido com curso, ano, capacidade e quantidade verificado. Após uma resposta 503, a segunda tentativa do mesmo corpo usa exactamente a mesma Idempotency-Key. |
| Fecho de frequência | Estado começa por confirmar, consulta o backend fictício, abre a confirmação e passa a fechado após resposta positiva. |
| Revisão de plano | Devolução sem motivo é impedida; motivo é preservado e a resposta positiva actualiza a lista. |
| Relatório | Selecção de turma e período produz tabela com resultado académico fictício; sem overflow a 390 px. |
| Avaliação | Alteração de presença mínima é submetida e apresentada na vista de regras após sucesso. |
| Documentos | Certificado ausente no perfil pedagógico e presente no geral; lote sem URL mostra acesso ainda indisponível. |
| Calendário de avaliações em consulta | Agenda e impressão presentes; planeamento e publicação ausentes. |
| Provas e fechos | Componentes canónicos e formulários inspeccionados; não foi executado um ciclo completo de publicação/emissão/fecho com autenticação real. |

As primeiras verificações usaram uma fixture temporária. A prova posterior dos cartões de turmas, remoção/reatribuição e repetição idempotente também foi executada com a fixture guardada no repositório.

## Reproduzir

Na raiz do checkout:

```sh
node apps/web/node_modules/vite/bin/vite.js --config apps/web/visual-harness/pedagogical-parity/vite.config.mjs --host 127.0.0.1 --port 5188
```

A fixture identifica os dados como fictícios e só usa os seus handlers locais. A acção administrativa de TurmaForm é substituída por uma função que falha explicitamente se for chamada. O formulário pedagógico deve usar exclusivamente o PATCH canónico.

Exemplos de parâmetros da página inicial:

- `?module=turmas&role=academic`: cartões, edição e docência.
- `?module=docencia&role=academic&readonly=1`: acções de escrita ocultas.
- `?module=docencia&role=academic&failure=write`: falha do escritor dentro da confirmação.
- `?module=curriculo&role=academic&failure=once`: comparar os dois pedidos e a chave de idempotência em “Pedidos”.
- `?module=professores&role=admin` e `role=academic`: comparar as projecções.
- `?module=calendario&role=academic&readonly=1`: agenda sem escrita.

A fixture não valida sessões, RLS, grants, assinaturas, PDFs ou durabilidade PostgreSQL. Dados de apresentação e flags simulados não constituem prova de que a autoridade real já os concede.

## Limites e critérios por fechar

1. Homologação com JWT real dos dois perfis numa escola de teste, incluindo isolamento, dados pessoais e retorno dos escritores.
2. Ciclos completos de substituição, regimes, publicação curricular/horário, autoria/distribuição de provas, emissão/download oficial e execução/polling de fecho.
3. O guard local de provas ainda devolve author:false e distribute:false para o Director Pedagógico; esta passada não alterou essa decisão do backend.
4. As APIs legadas de sanidade/fecho e os restantes contratos ainda bloqueados têm de ser reconciliados e homologados pelo trabalho de backend. Composição de frontend não é prova de autorização.
5. Paridade de filtros/operações que dependem de leitores ainda não homologados deve ser medida com o contrato real; a grelha de turmas usa a paginação e a pesquisa académicas já disponíveis e não consulta indicadores financeiros.
6. CI remoto, build completo e validação de deployment não foram executados nesta entrega local.
7. Esta passada não encerra os P0 anteriores relativos a grants de dados pessoais, ordem de migrações e regressões em produção.

Não houve commit, push, merge, deploy, SQL, alteração de permissões ou escrita de dados reais nesta passada. Trabalho pré-existente no checkout foi preservado. O scan global anterior não foi substituído por um PASS derivado destes testes.
