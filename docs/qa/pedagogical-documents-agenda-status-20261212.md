# Director Pedagógico — documentos, agenda e cobertura restante
Data: 2026-12-12
Branch: fix/pedagogical-interface-parity
PR: https://github.com/moxi-edtech/moxi-edtech/pull/667
Estado: entrega incremental; paridade completa e homologação hosted ainda pendentes.

## Implementado nesta etapa
- Mesmo formulário da agenda; consulta paginada e escritor com auditoria atómica, competência, escola, ano, polo e sessão.
- Mesma Central de Documentos Oficiais e mesmo drawer, corrigindo o agrupamento das linhas de pendências por disciplina/trimestre e distinguindo erro de ausência de pendências.
- Selector de turmas e pendências por RPC com âmbito aplicado antes da paginação; nenhum SELECT de BI/NIF/carga contratual.
- Reserva, cancelamento e reprocessamento de lotes pedagógicos com metadados protegidos.
- Reutilização dos escritores canónicos de pautas e documentos finais com o JWT do actor; Storage/renderização continuam no worker existente.
- Download por streaming autenticado; sem URL assinada nem service_role no endpoint pedagógico.
- Certificados e consulta por ano histórico no componente existente.
- Sidebar: percurso Pendentes preserva status na pesquisa, paginação e detalhe. Não é um alias administrativo.
- Ocupação reutiliza a mesma página e cliente; o backend pedagógico consulta o wrapper agregado existente e filtra escola, ano e polo antes de contar/paginar. Preserva filtros, opções de classes e grupos por página.
- Protecção do worker contra dispatch incompleto, actor divergente e revogação antes de publicar o ZIP.

## Evidência já exercitada
- PostgreSQL 17 descartável: agenda, reserva de lotes, publicação canónica, versionamento CAS, ficheiro imutável, auditoria, delegação para certificado histórico, cancelamento/reprocessamento, metadados protegidos e revogação. Sem instalação do novo candidato RLS.
- Suíte local após merge de main: 2.452 aprovados, 4 ignorados, 0 falhas antes das últimas alterações de Pendentes/worker. Revalidação dirigida e CI do novo SHA exigidos.
- A primeira execução real de GoTrue/PostgREST confirmou login e autoridade com JWT assinado. O teste positivo da agenda foi correctamente recusado porque a fixture deixou duas turmas sem polo. A fixture foi corrigida para atribuir todas ao polo inicial e mover depois uma para testar negação. Não se alterou o guard para contornar o bloqueio.
- Os testes SQL não substituem JWT. A fixture HTTP mantém GoTrue, auth.sessions, auth.uid(), auth.jwt() e os helpers canónicos de polo reais.
- As repetições HTTP confirmaram agenda/auditoria/bloqueio de escrita directa, reserva idempotente de documentos, metadados privados, publicação canónica vinculada ao actor e Ocupação antes da paginação. O teste de revogação foi corrigido para exigir literalmente false no RPC booleano, em vez de esperar um HTTP 403 de um contrato que devolve boolean. A execução integral precisa de ficar verde no SHA final.
- Catálogo hosted consultado em leitura nesta etapa: homologação tem ano_letivo_id em pautas_lote_jobs, mas não tem a atestação/fences de privacidade, metadados mínimos nem os novos contratos de agenda/documentos/Ocupação/filas. Produção tem os sete fences anteriores e metadados mínimos, mas não os novos escritores. Não houve aplicação hosted.
- Limites da fixture: catálogo académico reduzido; readiness MED, rotação não exigida e persistência/renderização final de PDF são doubles explicitamente identificados. Não prova emissão legal completa nem a cadeia anual de negócio.

## RLS pendente de aprovação
Candidato: supabase/ops/candidates/pedagogical_document_agenda_read_policies.sql
Diff: agents/outputs/PENDING_APPROVAL_a8670000-0000-4000-8000-000000000001.md
Aprovação: APPROVE: a8670000-0000-4000-8000-000000000001
- SELECT de artefactos oficiais apenas por ficheiro registado, escola, ano, turma/polo, competência e sessão.
- INSERT/UPDATE/DELETE de Storage continuam bloqueados ao perfil.
- Agenda recebe fence restritivo de leitura; o escritor directo já tem trigger.
- Atestação mantém os seis fingerprints de dados pessoais e congela os novos fingerprints por comando.
- Nenhuma aplicação desta proposta em produção, homologação ou ambiente descartável antes da aprovação.

## Percursos da sidebar que ainda não podem ser declarados completos
| Percurso canónico | Situação verificável | Trabalho restante |
| --- | --- | --- |
| Preparar turmas | NextYearClassPlan existe; CLASS_PLAN_ROLES ainda não inclui o perfil | Reconciliar leitor/escritor e gates de planeamento, sem alias |
| Ocupação | Mesmo OcupacaoClient, RPC agregado por competência/polo/ano; PostgreSQL 17 local aprovado | Confirmar JWT/CI e instalar candidato em homologação |
| Classes / oferta formativa | Currículo já usa módulo canónico; gestão autónoma de classes tem outros percursos | Inventariar e reconciliar operações restantes |
| Visão geral académica | Página canónica consulta filas legadas | Usar metadados mínimos autorizados de fechos e documentos |
| Arquivo académico | Hub partilha painel que inclui financeiro; leituras históricas têm guards próprios | Filtrar acções/dados financeiros e reconciliar leitores históricos |
| Pendências pós-virada / reconciliação / finalistas | Páginas existentes, ainda sem aliases no director-routes | Reconciliar cada escritor e respectiva competência, preservar arquivo |
| Virada do ano | Orquestrador/filas protegidas existem | Homologar cadeia anual real, concorrência, revogação e destino canónico |
| Emissão de declarações | Central existente mistura comprovativos, solicitações e faltas | Projecção académica por acção e reconciliação dos escritores existentes |
| Configuração do calendário | Módulo próprio, distinto de criar evento na agenda | Homologar escritor institucional, períodos e contratos canónicos |
| Integração/importação/exportação histórica | Mistura operações administrativas e académicas | Separar por competência e homologar apenas operações pedagógicas |

## Exclusões justificadas
- Mensal Escolar monta RelatorioMensalidadesClient; é financeiro, apesar do nome.
- Matrículas administrativas, acessos, funcionários, subscrição, caixa, propinas e fiscal não pertencem à paridade pedagógica.
- Nenhum link novo serve como prova de autorização no backend.
- O candidato de perfil académico completo conserva o bloqueio de release até à homologação integral.
- Não houve merge da PR, promoção ou alteração de dados reais.
