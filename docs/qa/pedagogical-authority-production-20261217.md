# P0 — Director Pedagógico | reconciliação de autoridade (17-12-2026)
Base: a5458b80776f1f7c8ff16858be529bf3fbebadd7 (main, depois de #752).
Estado: candidato incremental, **não instalado**, não promove automaticamente. A paridade integral ainda não foi demonstrada.

## Evidência de produção (read-only)
- Cloudflare `klasse-app`: trace `22343ae8a0945625cbb51b510a63435e`, 21:09:59.900 UTC `GET /api/escolas/…/cursos` 403; 21:10:01.302 UTC `POST /rest/v1/rpc/klasse_pedagogical_structure_page_v1` 403.
- Supabase/PostgreSQL, janela 00:00–23:06 UTC: 30 ocorrências exactas de `permission denied for function institutional_membership_context` (11:46:04–22:39:43 UTC); 3 violações de RLS em notificacoes e 1 falha de current_tenant_escola_id (08:57:45 UTC), não atribuídas automaticamente ao DP. A função current_tenant_escola_id já concede EXECUTE ao escritor curricular.
- `klasse_pedagogical_structure_page_v1` é SECURITY DEFINER, owner `klasse_curriculum_writer`. Chama a RPC pública `klasse_institutional_membership_authority(uuid)` (SECURITY INVOKER). A alteração de identidade acrescentou a chamada à privada `institutional_membership_context(uuid,boolean,text[])` sem actualizar o ACL do owner.
- A consulta de catálogo identificou dois chamadores directos do wrapper com owner restrito: leitor de estrutura e `internal.curriculum_create_assessments_scoped_v1`. O segundo é uma dependência afectada, não uma falha HTTP individual comprovada.
- O writer possui USAGE em klasse_private e EXECUTE no wrapper e na projecção antiga, mas não no contexto. É NOLOGIN/NOBYPASSRLS, não é owner das tabelas críticas. As 12 tabelas verificadas (anos_letivos, avaliacoes, classes, curso_curriculos, curso_matriz, cursos, matriculas, notas, professores, quadro_horarios, teachers, turmas) têm RLS activa. Cursos/classes/anos têm policies restritivas do writer e de sessão.
- Hashes do contexto privado e wrapper público verificados contra o código da main e o catálogo de produção: 0253a1013dde4fd142a9babbe6e91fd6 / 3f7e45916ec58f293d034aa7a5909376.
- Zinga e Escola KLASSE possuem gate institucional activo e restantes gates académicos listados activos, **excepto** pedagogical_academic_close_enabled e pedagogical_academic_documents_enabled (ambos false). Não é o mesmo defeito do ACL.

## Delta
`supabase/ops/candidates/pedagogical_authority_writer_execute_reconciliation.sql`: concede exclusivamente EXECUTE na dependência já existente ao papel interno, com drift guards, sem grant option, sem conceder a anon/service_role, sem editar RLS, sessão, actor, capabilities ou dados. A função mantém auth.uid(), sessão viva, rotação, suspensão, tenant K12, estado de escola e exclusão do legado bloqueado. Não há CREATE/ALTER de funções do negócio nem alteração do frontend para esconder rota.
Rollback se necessário e se este incremento foi o responsável pelo grant: `REVOKE EXECUTE ON FUNCTION klasse_private.institutional_membership_context(uuid,boolean,text[]) FROM klasse_curriculum_writer;` (volta a bloquear o fluxo, não constitui resolução).
CI: estende `school_staff_authority_http.py` com RPC de diagnóstico descartável SECURITY DEFINER do mesmo owner, reproduz o 403/42501 anterior, aplica candidato e exige duas sessões GoTrue independentes, escola própria, negação escola externa/secretaria/anon, gate desligado e revogação. Testa a cadeia de autoridade real, não substitui a homologação de páginas e escritores reais. Sem service role como actor académico; serviço pré-existente só provisiona fixtures.

## Inventário do registry de rotas da main
Fonte: apps/web/src/lib/institutional-access/director-routes.ts (aliases exactos, DIRECTOR_AREA_CAPABILITIES, pedagogicalNavigation e pedagogicalSettingsLinks). A navegação é apresentação, não autorização. A coluna abaixo é triagem, não aprovação.
| Áreas | Dependência/estado | Evidência a obter na sessão DP |
|---|---|---|
| classes, oferta, curriculo, preparar-turmas | classes.read/create/edit + curriculum.read/manage; catálogo 403 confirmado | cursos/classes 200 e conteúdo, filtros, instalação/publicação/preservação de histórico |
| dashboard, visao-academica | dashboard.read, academic.summary | dados e contadores verdadeiros |
| turmas, ocupacao, docencia, professores | classes.read, teachers.read/assign | listas, perfis, primeira atribuição, substituição e remoção |
| horarios | teachers.assign, schedules.read; management e sync próprios | abrir, gravar tempos/salas, publicar, sincronizar |
| notas, lancamento-notas, reaberturas | grades.read/write/reopen | leitura histórica sem depender de publicação actual; escritor válido; fecho e excepção |
| provas | exams.review/approve; author/distribute/print | criar, rever, editar, publicar, imprimir |
| alunos, frequencia, planos | students.read, attendance.read, lessons.review | leitores privados, actividade, revisão |
| calendario, configuracao-calendario, calendario-avaliacoes, avaliacao, fluxos, configuracoes | calendar.read/manage, academic.settings.manage | aliases canónicos, gravação, prévia, revalidação |
| relatorios | reports.academic | mapa de aproveitamento coerente com os resultados oficiais |
| fechos, fechos-cockpit, fechos-sanidade, virada | academic.close, grades.read, attendance.read | gate de fecho desligado; validar fila, CAS, worker, auditoria e cadeia anual antes da activação |
| documentos, declaracoes, exportacoes, arquivo | documents.academic.read/issue, arquivo tem dependências adicionais | gate de documentos desligado; validar geração, emissão e descarga privadas |
| historicos, finalistas, pos-virada | students.read, grades.read, classes.read + readiness específica | comprovar leitores/escritores de histórico com sessão real e sem acesso cruzado |

Não activar gates por conveniência nem reaplicar `pedagogical_full_academic_profile.sql`: contém stop explícito PEDAGOGICAL_CLOSURE_QUEUE_HOSTED_HOMOLOGATION_REQUIRED. O perfil proposto também tem lista antiga sem grades.write; não substituir a projecção instalada por esse baseline. Completar a reconciliação contra o writer real antes de liberar fechos/documentos.

## Critérios obrigatórios antes da promoção
- CI verde no HEAD exacto, sem ignorar testes de autoria/ownership.
- Homologação hosted: dois JWT DP reais e independentes (escolas distintas), sessão revogada, professor/secretaria e financeiro sem ampliação, tenant estrangeiro negado; sem service role para operações académicas.
- Percorrer todos os itens do inventário/sidebar e configurações, incluindo acção real e reconsulta, distinguindo bloqueio de negócio de 403 de autorização; testar concorrência e performance.
- Para fecho/documentos, reconciliar readiness, policies e escritores específicos antes de activação explícita; sem desactivar gates regulamentares.
- Verificar traces/logs pós-promoção e comparar com baseline. A ausência de uma falha em telemetria amostrada não prova integridade do portal.
