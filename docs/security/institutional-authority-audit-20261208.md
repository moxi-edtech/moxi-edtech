# Auditoria de autoridade institucional — Fase 1

Data: 2026-12-08 | Estado: auditoria estática e catálogo hosted concluídos para o escopo abaixo; homologação dinâmica e reconciliação histórica integral pendentes. Complemento factual ao [roadmap institucional](./school-institutional-access-roadmap.md), não um segundo roadmap.

## Baseline e método

- Main fixada em [1c065592ef9d704f27f861ebb6b4ee48afe9e025](https://github.com/moxi-edtech/moxi-edtech/commit/1c065592ef9d704f27f861ebb6b4ee48afe9e025), merge #617, posterior a #615.
- Supabase produção: projecto wjtifcpxxxotsbmvbgoq, eu-north-1, PostgreSQL 17.6. Homologação identificada, não consultada para schema. Consultas SELECT a pg_catalog, pg_policies, information_schema, ledger, agregados de vínculos e cron. Sem dados pessoais individuais, sem DML, DDL, replay, alteração de configuração ou deploy.
- Evidência estática não equivale a teste autenticado, comprovação de exploração, auditoria completa de todos os consumidores ou confirmação do SHA servido por Vercel.
- #550: head 5fb486035a42a1a7912847410bbc8e08cda22e64, comparação com a main: 12 commits à frente, 10 atrás, diverged. Já contém candidato SQL, contratos TS, navegação, rotas, testes e integração de provisionamento. Descrição da PR não reflecte necessariamente todo o diff actual. Reusar, não criar outro motor.

## 1. Inventário de identidade e papéis

Fontes fixadas: [roles.ts](https://github.com/moxi-edtech/moxi-edtech/blob/1c065592ef9d704f27f861ebb6b4ee48afe9e025/apps/web/src/lib/roles.ts), [permissions.ts](https://github.com/moxi-edtech/moxi-edtech/blob/1c065592ef9d704f27f861ebb6b4ee48afe9e025/apps/web/src/lib/permissions.ts), [middleware](https://github.com/moxi-edtech/moxi-edtech/blob/1c065592ef9d704f27f861ebb6b4ee48afe9e025/apps/web/src/middleware.ts).

| Camada | Evidência |
|---|---|
| TS | PAPEIS_ESCOLA_VALIDOS inclui diretor mas não diretor_geral nem diretor_pedagogico. normalizePapel converte diretor/gestor/administrador para admin_escola. admin_financeiro herda financeiro, secretaria, admin, staff_admin, admin_escola. admin_secretaria recebe ADMIN_PERMISSIONS. |
| profiles.role | Enum user_role: super_admin, global_admin, admin, professor, aluno, secretaria, financeiro, formacao_admin, formacao_secretaria, formacao_financeiro, formador, formando, encarregado, secretaria_financeiro, admin_financeiro, admin_escola, staff_admin, guest, admin_secretaria. Não contém os dois directores nem diretor. |
| escola_users | papel e role são text; unique(escola_id,user_id). CHECK papel admite admin, staff_admin, financeiro, secretaria, aluno, professor, admin_escola, admin_financeiro, secretaria_financeiro, diretor, formacao_admin, formacao_secretaria, formacao_financeiro, formador, formando, admin_secretaria, admin_secretario. Não admite os dois directores. |
| Dados | 89 vínculos observados: aluno 36, professor 16, formacao_secretaria 10, admin_escola 7, admin_financeiro 5, secretaria 3, financeiro 3, formacao_admin 3, formador 3, admin 3. admin_financeiro: 5 vínculos em 4 escolas. Nenhum vínculo dos dois directores. role=staff em 88 vínculos; papel é a dimensão operacional, não role. Não inferir número de alunos ou utilizadores únicos desses agregados. |
| Catálogo SQL | public.roles e public.permissions têm RLS, mas consulta de roles LEFT JOIN permissions devolveu agregado nulo (roles sem linhas visíveis ao executor); não é fonte comprovada de autorização actual. |
| Sessão | klasse_auth_session_live verifica auth.sessions, identidade, deleted_at, banned_until, not_after; política RESTRICTIVE instalada nas sete tabelas auditadas. |

## 2. Paridade dos guards e portais

| Componente | Observação | Risco |
|---|---|---|
| [portalAccess.ts](https://github.com/moxi-edtech/moxi-edtech/blob/1c065592ef9d704f27f861ebb6b4ee48afe9e025/apps/web/src/lib/portalAccess.ts) | assertPortalAccess lê profiles.role e escola actual; não é vínculo institucional exacto. | P0: perfil global/antigo não deve conceder autoridade escolar. |
| [authz.ts](https://github.com/moxi-edtech/moxi-edtech/blob/1c065592ef9d704f27f861ebb6b4ee48afe9e025/apps/web/src/lib/authz.ts) | getUser por guard local, bypass super admin, membership, RPC user_has_role_in_school, fallback TS roleMatchesAllowedRoles. | P0: testar paridade e negação explícita; não usar fallback para contornar negativa. P1: medir round trips. |
| [assertEscolaAccessAndPermissions.ts](https://github.com/moxi-edtech/moxi-edtech/blob/1c065592ef9d704f27f861ebb6b4ee48afe9e025/apps/web/src/lib/api/assertEscolaAccessAndPermissions.ts) | resolve contexto e lê profiles, escola_users, escola_administradores em paralelo; aceita vínculo básico por caminhos legados. | P0: separar identidade, contexto e autorização efectiva; não tratar vínculo legado como grant. |
| [resolveEscolaIdForUser.ts](https://github.com/moxi-edtech/moxi-edtech/blob/1c065592ef9d704f27f861ebb6b4ee48afe9e025/apps/web/src/lib/tenant/resolveEscolaIdForUser.ts) | cache 5 min e fallback para profiles/escola_users mesmo após RPC sem autorização. | P0 se usado como autorização: cache de contexto não prova vínculo vivo; testar revogação. |
| SQL user_has_role_in_school | lê escola_users.papel, expande admin para admin_financeiro, financeiro para compostos e secretaria para compostos/admin_secretaria/admin_secretario; bypass check_super_admin_role. | P0: semântica exacta distinta da herdada; alias TS e SQL não idênticos. |
| SQL current_user_role / current_tenant_escola_id | lê claims; tenant retorna claim antes de validar membership, fallback em profiles/escola_usuarios/escola_users. | P0: leitura baseada somente no tenant deve provar membership vivo; sessão viva não equivale a vínculo vivo. |
| SQL raa_has_exact_school_role | comparação exacta do papel por escola e auth.uid(). | Reusar sem ampliar; verificar sessão e escopo do consumidor. |
| Middleware / sidebarNav | /operacoes continua shell existente com gates legados; grupos de Direcção não criam autoridade. /admin, /secretaria, /financeiro mantêm allowlists distintas. | P0: testar URL/API/RPC mesmo se menu oculto; preservar contexto e produto K12/formação. |

## 3. RLS e privilégios efectivos

Confirmado por pg_policies, has_table_privilege, pg_trigger, pg_get_functiondef:

| Tabela | authenticated / anon | RLS/trigger |
|---|---|---|
| curso_curriculos | SELECT INSERT UPDATE DELETE | Políticas I/U/D aceitam admin_escola, admin, admin_financeiro, admin_secretaria, diretor, super_admin, global_admin + tenant; SELECT por tenant. Triggers de integridade/publicação. |
| curso_matriz | SELECT INSERT UPDATE DELETE | Mesma allowlist I/U/D; SELECT inclui is_membro_escola. Trigger internal.guard_curriculum_matrix_write verifica locks, estado, identidade e parent; não é gate de autoridade institucional. |
| turma_disciplinas | SELECT INSERT UPDATE DELETE | Mesma allowlist I/U/D; SELECT inclui is_membro_escola. Triggers de atribuição, snapshots e integridade. |
| escola_users | SELECT INSERT UPDATE DELETE | Políticas legadas amplas; trigger klasse_presence_private.guard_school_authority_write bloqueia auto-elevação e delegação directa de staff para actores não globais e limita escritores operacionais de aluno/docente. |
| profiles | SELECT INSERT UPDATE DELETE | Triggers de autoridade escolar e global impedem alterações directas sensíveis por utilizadores não globais. |
| roles, permissions | SELECT INSERT UPDATE DELETE | Políticas SELECT authenticated; guarda de sessão RESTRICTIVE; não foi identificada política permissiva de mutação nesta consulta. |

Todos os grants acima são privilégios de tabela, não autorização efectiva: RLS, triggers, constraints, exposição Data API e contexto ainda se aplicam. Não há prova de acesso anónimo ou elevação consumada. Não revogar grants globalmente sem inventariar consumidores e preservar escritores/fluxos legítimos.

P0 curricular: políticas directas aceitam funções administrativas amplas mesmo com guard de sessão e integridade. Restringir fronteira I/U/D, incluindo caminhos legados, sem novo escritor privilegiado genérico ou flag GUC manipulável. Provar transacções, publicação, atribuições docentes, histórico e frequência preservados; não remover indiscriminadamente writes operacionais de turma_disciplinas.

P0 autoridade: guard de staff e RPCs complete_school_staff_provision_v1 e school_staff_lifecycle_v1 já instalados, ambos SECURITY DEFINER e sem EXECUTE para anon/authenticated. Reusar os contratos canónicos, auditar invocadores privilegiados e validar delegação, limites por cargo e revogação. Não substituir por RPC concorrente.

P1 RPC: curriculo_create_avaliacoes_for_turmas possui EXECUTE para anon/authenticated; inspecção do corpo e testes negativos pendentes. EXECUTE isolado não demonstra acesso aos dados.

## 4. Ledger e dependências

- Ledger: 893 registos; árvore main: 1110 ficheiros SQL numerados em supabase/migrations. Comparação por versão encontrou 339 ficheiros sem versão no ledger e 122 registos sem versão na árvore; contagem de ficheiros não equivale a versões únicas. Diferenças históricas não são autorização para aplicar/replay ou apagar migrations; reconciliar manifests, baselines e hashes.
- Janela >=20280124000000: nenhuma diferença observada de versão/nome normalizado entre os conjuntos. Última instalada 20280128000200 school_catalog_skip_unchanged.
- Instaladas: 20280126000000 school_staff_authority_guard, 20280126000100 school_staff_lifecycle, 20280126000200 school_staff_effective_read_scope, 20280126000300 school_staff_session_guard.
- Candidato #550 supabase/ops/candidates/20280128000000_institutional_membership_authority.sql usa número já ocupado por school_branding_select_scope. Não mover para migrations com esse número; preservar histórico e gerar uma versão nova apenas quando autorizado. Candidato é projecção, não grant de domínio.
- pg_cron: 52 jobs, 46 activos. Sem alteração; não foi medida carga ou inspeccionada execução/autoridade dos jobs.

## 5. Coordenação das PRs

- [#550](https://github.com/moxi-edtech/moxi-edtech/pull/550) base institucional; reconciliar main primeiro; integrar contratos existentes, não duplicar portal, catálogo ou escritor.
- [#611](https://github.com/moxi-edtech/moxi-edtech/pull/611) e [#618](https://github.com/moxi-edtech/moxi-edtech/pull/618): guard curricular e integração de rascunhos; gate fechado, não aprovar produção até fronteira SQL e perfis exclusivos homologados. #618 tem base na #611, não main.
- [#612](https://github.com/moxi-edtech/moxi-edtech/pull/612): pendências de setup; preservar acções legítimas e distinção consulta/mutação.
- [#610](https://github.com/moxi-edtech/moxi-edtech/pull/610): direcção de turma; escopo professor + turma + ano; não elevar a administrador.
- [#614](https://github.com/moxi-edtech/moxi-edtech/pull/614): contexto financeiro/navegação. Preservar fixes e shell existente.
- Todas abertas no momento da consulta; CI, mergeability efectiva e deploy não validados nesta fase.

## 6. Plano de saída da auditoria

| Prioridade | Gate | Critério verificável |
|---|---|---|
| P0 | Catálogo exacto | director_geral e director_pedagogico (identificadores previstos: diretor_geral/diretor_pedagogico) reconhecidos TS, Auth, enum/constraint e escritores; sem alias para admin_escola; compatibilidade legada explícita. |
| P0 | Autoridade viva | vínculo exacto por escola e actor; falha fechada, sessão revogada, perfil desactivado, troca de escola e JWT antigo negados; bypass global separado. |
| P0 | Escrita | limitar DML directo e RPC legadas por operação; preservar writers; impedir auto-elevação e delegação indevida. |
| P0 | Leitura mínima | dados financeiros/nominais, notas, documentos, export, Storage e Realtime por capacidade; visão agregada não concede mutação nem PII. |
| P0 | Homologação | duas escolas, perfis puros/compostos/legados e directores, HTTP/SQL/Auth real em ambiente descartável; testes positivos e negativos incluindo revogação. |
| P1 | Performance | baseline p50/p95, número de queries, EXPLAIN representativo; uma resolução por request; sem cache de grants entre requests, N+1 ou polling adicional. |
| P0 | Release | CI integral e migração incremental PG17 sem replay; reconcile ledger de migrations novas; rollback operacional/compatibilidade; activação explícita por escola. |

Não converter os cinco vínculos admin_financeiro automaticamente: são direitos existentes em quatro escolas; confirmar atribuição institucional com cada escola e estratégia de transição. Nenhuma política de negócio nova foi aprovada aqui.

## 7. Reprodutibilidade

Consultas utilizadas (somente leitura; completar inventário por domínio na próxima revisão):

```sql
SELECT papel, role, count(*), count(DISTINCT escola_id)
FROM public.escola_users GROUP BY papel, role;
SELECT tablename, policyname, permissive, cmd, roles, qual, with_check
FROM pg_policies WHERE schemaname='public'
AND tablename IN ('curso_curriculos','curso_matriz','turma_disciplinas','escola_users','profiles','roles','permissions');
SELECT c.relname,r.rolname,
 has_table_privilege(r.oid,c.oid,'SELECT') AS sel,
 has_table_privilege(r.oid,c.oid,'INSERT') AS ins,
 has_table_privilege(r.oid,c.oid,'UPDATE') AS upd,
 has_table_privilege(r.oid,c.oid,'DELETE') AS del
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN pg_roles r
WHERE n.nspname='public' AND c.relname IN ('curso_curriculos','curso_matriz','turma_disciplinas','escola_users','profiles','roles','permissions')
AND r.rolname IN ('anon','authenticated','service_role');
SELECT n.nspname,p.proname,pg_get_functiondef(p.oid)
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE p.proname IN ('user_has_role_in_school','current_tenant_escola_id','klasse_auth_session_live','guard_school_authority_write','guard_curriculum_matrix_write');
SELECT version,name FROM supabase_migrations.schema_migrations ORDER BY version;
SELECT count(*),count(*) FILTER (WHERE active) FROM cron.job;
```

Veredicto: GO para reconciliação técnica de #550 e desenho de gates, NO-GO para activação dos cargos ou alterações de grants em produção. Auditoria não exaustiva: falta inventário integral das rotas/RPCs e políticas, comparação de corpos/hashes das migrations, schema de homologação, teste autenticado real, Storage/Realtime, cron detalhado, CI e desempenho. Nenhuma mutação funcional efectuada.


## 8. Segunda revisão independente — 08/12/2026

Baseline main e produção reconfirmados, sem mudança de SHA. Apenas SELECT e leitura GitHub. Esta revisão complementa e qualifica o veredicto anterior; não constitui homologação de segurança.

### Achados novos e prioridade

| ID | Prioridade | Evidência observada | Acção/gate |
|---|---|---|---|
| IA-01 | P0 | `formacao-comprovativos`: bucket public=true, 6 objectos, política INSERT anon/authenticated sem filtro de escola; DELETE por membership sem papel. | Tratar em frente de privacidade própria. Classificar objectos sem divulgar conteúdo; validar clientes, trocar para acesso privado autorizado e upload com escopo/rate limit; considerar URLs já divulgadas e cache. Não assumir incidente confirmado. |
| IA-02 | P0 | `candidaturas`: bucket privado, 10 objectos; SELECT e DELETE TO public aceitam membership escolar sem cargo; INSERT público apenas por bucket. | Testar aluno/professor/secretaria, paths e políticas combinadas; upload público deve ter contrato de candidatura, limite, validação e prevenção de abuso. Não quebrar página pública. |
| IA-03 | P0 | `has_access_to_escola_fast` usa membership OU profiles.current_escola_id/escola_id. `current_tenant_escola_id` retorna claim antes de validar vínculo. | Remover uso como autorização viva, preservar resolução de contexto. Testar perfil órfão, sessão antiga, troca de tenant, revogação e reads baseados apenas em tenant. |
| IA-04 | P0 | #550 candidato de lifecycle adiciona enum `diretor` e `diretor_pedagogico`, não `diretor_geral`. `institutional-staff.ts` usa os mesmos nomes. | Decisão de produto pendente: recomendação de identificador explícito diretor_geral; não redefinir silenciosamente o alias legado nem introduzir um terceiro cargo institucional. Reconciliar enum, CHECK, normalização, Auth, writers, UI e RLS. |
| IA-05 | P0 | 659 funções SECURITY DEFINER em public; 421 com EXECUTE efectivo para authenticated; 47 para anon (incluindo RPCs públicas legítimas e funções trigger). | Inventário por assinatura, tipo de retorno, owner, search_path, grants directos/herdados, exposição API, chamadas encadeadas, autoridade de actor e escola, sessão e efeito. Contagem não equivale a 47 vulnerabilidades. |
| IA-06 | P0 | Única view public com SELECT concedido a anon/authenticated sem security_invoker=true: vw_boletim_por_matricula (authenticated, security_invoker=false, security_barrier=true). Tem filtros explícitos de escola e helpers de grade; lê MV interna. | Não mudar para invoker cegamente. Homologar fronteira da view, helpers, grants da MV e sessão revogada; distinguir consulta agregada, nominal, publicação e export. Helper grade_staff inclui diretor_pedagogico e papéis legados, não diretor_geral. |
| IA-07 | P0 | Homologação PG17.12, 45 entradas ledger, última 20280127000600; produção PG17.6, 893 entradas, última 20280128000200. Ambas têm 362 políticas klasse_live_session_guard e não têm RPC public.klasse_institutional_membership_authority(uuid). | Verificar baseline/manifest da homologação, reconciliar incrementalmente definições, grants e migrations recentes; contagem diferente não demonstra schema incompleto por si só. Nunca replay histórico. |
| IA-08 | P1 | Oito tabelas em supabase_realtime: admin_activity_events, atividade_entregas, atividades_pedagogicas, aula_eventos, aulas, notificacoes, outbox_notificacoes, planos_aula. Todas têm RLS e guarda de sessão restritiva. | Testar socket já aberto após revogação, mudança de escola e cargo; eventos DELETE, canais broadcast/presence e payload mínimo. Não adicionar subscrições; medir custo. |
| IA-09 | P1 | RPC curriculo_create_avaliacoes_for_turmas é INVOKER e verifica tenant, user_has_role_in_school, ano activo; EXECUTE anon permanece, mas corpo rejeita ausência de contexto/autorização normal. | Reclassificar achado original: grant excessivo a rever, não bypass anónimo confirmado; testar chamada anónima e remover grant se não necessário. Guard continua amplo para papéis administrativos. |
| IA-10 | P1 | Cron: 52 jobs, 46 activos, 2 activos com schedule a cada minuto/segundos segundo filtro textual. | Inventariar actors/owners e funções dos jobs, idempotência, limites de tenant, sobreposição e latência real; sem alterar frequência nesta revisão. |

### Controlos positivos

- Nenhuma tabela regular/particionada no schema public com SELECT para anon/authenticated e RLS desactivado foi encontrada. Nenhuma tabela public com RLS e SELECT para authenticated sem política denominada klasse_live_session_guard foi encontrada; a consulta por nome não comprova semântica/restritividade de todas as políticas.
- Storage.objects possui guarda de sessão RESTRICTIVE para authenticated; isso não torna buckets públicos privados. Há guardas adicionais para comprovativos de propinas/assinatura e pautas oficiais. Rever composição permissiva/restritiva por bucket, não apenas política individual.
- `escola_usuarios` é uma view de `escola_users` filtrada pelo membership do actor. Logo não é uma segunda tabela de vínculos; corrigir interpretação do caminho legado. `is_membro_escola` consulta essa view; rever semântica e permissões, sem duplicar fonte.
- `is_super_admin` e `is_global_admin` instalados verificam profiles.role e deleted_at por auth.uid(), não apenas claims. A cobertura de sessão dos consumidores ainda precisa de teste.
- #550 candidato authority.server.ts declara sem cache, sem fallback de profile e usa RPC de projecção. Lifecycle candidato reutiliza writers, tem gate por escola, revoga sessões em troca de papel/suspensão. Validar limites de actor e caminhos de serviço antes de integrar.

### Gates adicionais de aceitação

1. Matriz de operações por cargo e domínio, incluindo leitura nominal/agregada, CSV/PDF, pesquisa, signed URL, notificações, storage, Realtime, jobs e RPCs indirectas; instituição K12 e Formação não podem herdar permissões inadvertidamente.
2. Verificar actor no servidor antes de service_role; testar escalada via argumentos p_actor_id, autoridade de delegação, destino do cargo, chamadas internas e mudança concorrente. Não confiar em flag de sessão manipulável.
3. Provar revogação de sessão e vínculo em REST, Next.js, RPC, view, Storage e conexão Realtime já aberta; considerar validade residual de signed URLs e caches HTTP.
4. Usar homologação incremental reconciliada e duas escolas de teste; comparar esquema efectivo, função por assinatura e grants, não só nomes no ledger.
5. Separar contenção de privacidade IA-01/IA-02 da evolução institucional. Não atrasar triagem de exposição potencial até o merge #550; qualquer alteração funcional exige validação dos consumidores e autorização.
6. Verificar a autoridade real de cada rota e escritor, role transitions/rollback e CI integral. Nenhum resultado de teste HTTP/Storage/socket, advisors ou benchmark foi produzido nesta revisão.

### Consultas de reprodução adicionais

```sql
SELECT count(*) AS total,
 count(*) FILTER(WHERE has_function_privilege('anon',p.oid,'EXECUTE')) AS anon,
 count(*) FILTER(WHERE has_function_privilege('authenticated',p.oid,'EXECUTE')) AS authenticated
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.prosecdef;
SELECT id,public FROM storage.buckets ORDER BY id;
SELECT bucket_id,count(*) FROM storage.objects
WHERE bucket_id IN ('formacao-comprovativos','candidaturas') GROUP BY bucket_id;
SELECT policyname,cmd,permissive,roles,qual,with_check
FROM pg_policies WHERE schemaname='storage' AND tablename='objects';
SELECT schemaname,tablename FROM pg_publication_tables WHERE pubname='supabase_realtime';
SELECT pg_get_viewdef('public.vw_boletim_por_matricula'::regclass,true);
SELECT current_setting('server_version'),max(version),count(*)
FROM supabase_migrations.schema_migrations;
```

Veredicto revisto: GO para reconciliação da #550 com gates fechados e triagem de privacidade; NO-GO para activação institucional ou declaração de auditoria completa. Não foi alterado código funcional, dados, schema, políticas, buckets ou produção. Não foram acedidos ficheiros de alunos/financeiros. A revisão é de catálogo e código dirigido, não pentest exaustivo.
