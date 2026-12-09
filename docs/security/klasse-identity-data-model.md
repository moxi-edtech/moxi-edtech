# KLASSE Identity — revisão do modelo de dados K12

> Decisão posterior implementada: catálogo global partilhado, atribuições por
> membership existente, utilização e delegação separadas. A alternativa de
> catálogos tenant-local abaixo está substituída. Ver
> [base executável](identity-core-foundation.md) e candidato
> `supabase/ops/candidates/identity_core.sql`. Ainda sem instalação ou cutover.

Data: 08/12/2026. Estado: escopo da primeira entrega definido pelo responsável do produto; DDL, matriz de negócio e activação ainda sujeitos a homologação. Escopo K12; Formação fora do escopo. Baseline main 1c065592ef9d704f27f861ebb6b4ee48afe9e025, #550 5d3ae5fb60cedc68b14567a62bb6bb9575dadd98. Auditoria SELECT em produção; nenhum DDL ou dado pessoal lido. Esta proposta sucede ao objectivo de papel único da #550; o candidato actual não deve ser promovido como arquitectura final.

## 1. Evidência do schema efectivo

- auth.users e profiles partilham user_id; profiles.user_id é PK/FK para auth.users. Identidade de autenticação não é um vínculo escolar nem uma prova de autoridade.
- escola_users tem PK id, UNIQUE(escola_id,user_id), papel text NOT NULL com CHECK fechado, role text legado, tenant_type e created_at. Não possui estado de pertença nem várias atribuições. A view escola_usuarios não é uma segunda tabela de vínculos. escola_user_polos já usa FK composta para escola_users.
- roles: id inteiro PK, nome UNIQUE global; permissions: id inteiro, role_id FK, recurso, acao CHECK read/create/update/delete e UNIQUE(role_id,recurso,acao). Ambos vazios. Pesquisa dirigida dos consumidores SQL/RLS e chamadas .from no web/auth não encontrou consumo directo; não equivale a prova exaustiva de ausência de dependências. DDL histórico concede leitura global autenticada e grants amplos; não reutilizar como catálogo tenant-scoped sem fechar ACL/RLS.
- Contagens K12 (incluem escolas K12 independentemente do estado; não são total de alunos): 71 memberships: admin 1, admin_escola 7, admin_financeiro 5, aluno 36, financeiro 3, professor 16, secretaria 3. 15 têm papel diferente de profiles.role (12 professores, 3 alunos; diferença não é necessariamente corrupção). 0 memberships sem profile; 0 pessoas com >1 vínculo K12 no snapshot; 2 profiles activos não globais apontam a escola K12 sem membership; 0 registos escola_administradores K12 sem membership. Não transformar profile hint nem cargo CRM em atribuição.
- 68 ligações turma_disciplinas_professores K12; 0 turmas K12 com diretor_turma_id preenchido. turmas tem ano_letivo_id e FK composta ano/escola; professor_titular_id tem FK composta escola/professor; diretor_turma_id não tem FK observada no schema efectivo. professores(escola_id,id) UNIQUE; teachers e professores ligam profile_id. Verificar #610 antes de escolher representação de direcção de turma.
- school_staff_suspensions tem PK(school_id,user_id) e UNIQUE(user_id); snapshot contém papel e perfil antigos. Writers actuais rejeitam identidades com outra escola ou registo docente/aluno; desactivação remove membership, altera profile para guest, bane auth.users globalmente e revoga sessões. Apropriado como protecção legada, incompatível com um IAM multi-institucional. Nunca remover tais protecções antes de substituição efectiva.
- audit_logs existe; reutilizar contrato de auditoria e rever grants, retenção e atomicidade. Não criar outro directório, auth provider ou audit log genérico.

## 2. Decisão de arquitectura

Separar principal, membership, role definition, permission, assignment e resource context. Grupos ficam reservados para uma fase futura, não fazem parte do schema inicial. A autoridade é a união de atribuições activas aplicáveis ao recurso, limitada por restrições de segurança e de domínio. Não inferir autorização de perfil, sidebar, título, metadados JWT, CRM ou posse de UUID. Negação por defeito. O papel principal de navegação pode permanecer uma projecção de compatibilidade, nunca a fonte de grants após cutover.

### Modelo lógico proposto (nomes candidatos, não schema instalado)

| Entidade | Decisão | Contrato |
|---|---|---|
| auth.users | Reutilizar | Identidade global UUID; credenciais e sessão. |
| profiles | Reutilizar | Dados do directório; role/escola actuais legados/contexto; separar administração da plataforma de papéis escolares. |
| escola_users | Evoluir | Um vínculo estável por (escola_id,user_id), estado pendente/activo/suspenso/encerrado, versão de autoridade e timestamps. Não apagar vínculo por suspensão. |
| roles | Evoluir se auditoria transversal confirmar | Definições tenant-local K12 com id existente, escola_id, chave estável, estado e versão. Nesta entrega existem apenas papéis institucionais predefinidos, geridos pelo KLASSE; não implementar editor de papéis personalizados nem atribuição entre tenants. UNIQUE(escola_id,id), UNIQUE(escola_id,role_key). Sem renomear códigos que consumidores usam. |
| permissions | Evoluir se auditoria transversal confirmar | Associação papel-capacidade (role_id, recurso, acao), expandir acções de negócio e validar contra catálogo de operações conhecido. FK composta ao role tenant-local; UNIQUE(role_id,recurso,acao). Não aceitar wildcard arbitrário. |
| role_assignments | Novo, necessário | escola_id, role_id, membership user_id obrigatório, escopo tipado, valid_from, valid_until, revoked_at, actor/proveniência, idempotency key. FK composta ao membership e role. Não incluir group_id ou grant por grupo na primeira entrega. |
| identity_groups | Adiar | Não criar tabela, endpoints nem grants nesta entrega. |
| identity_group_members | Adiar | Não criar tabela nem lógica de herança nesta entrega. |
| Escopo | Reutilizar relações do domínio | Permissões por escopo fazem parte da primeira entrega: escola, turma/curso/ano conforme a matriz de operações e a integridade referencial de cada recurso. Polo só se houver necessidade validada, com FK composta e teste de contenção. Relações docentes e familiares derivam escopo da fonte real; não duplicar vínculo docente/encarregado num IAM paralelo. |
| audit_logs | Reutilizar | Mudança de autoridade, actor, escola, alvo, origem, before/after mínimo, operação idempotente; sem tokens/senhas. |

Reavaliar a necessidade de replicar roles por escola: com papéis predefinidos e sem customização, um catálogo de sistema K12 controlado e versionado, partilhado pelas escolas K12, é a opção mais simples a testar. O tenant pertence ao grant, não ao nome do papel. A variante tenant-local da tabela acima é uma alternativa, não um requisito da primeira entrega; escolher uma única representação após auditar roles/permissions. Não confundir seed de catálogo com outra fonte de autoridade. Se a auditoria de outros produtos impedir evolução das duas tabelas existentes, usar esquema privado K12 isolado, com decisão documentada de reaproveitamento ou substituição; não manter dois catálogos activos para K12.

Não implementar permission_definitions duplicada por defeito: um manifesto versionado de capabilities de negócio, com validação SQL de códigos, pode ser suficiente inicialmente. Se precisar de catálogo dinâmico de operações, decidir uma representação relacional única antes do DDL. Chaves como curriculum.publish, grades.reopen, payments.reverse, identities.assign e audit.read são exemplos propostos, não permissões concedidas.

### Invariantes do modelo

- FK composta (escola_id,user_id) para membership. Se catálogo tenant-local, FK composta (escola_id,role_id); se catálogo K12 de sistema, FK para role protegido e validação do produto. Nenhum principal de grupo nesta entrega. Nenhuma referência só por UUID sem verificação do tenant. Recurso contextual com FK tipada (por exemplo turma_id, ano_letivo_id) e CHECK de forma de escopo; escola não usa id de recurso nulo como wildcard acidental. Não usar scope_type/scope_id JSON genérico sem integridade referencial. Recurso alvo e ano derivam da linha real, não do payload do cliente.
- Datas timestamptz: valid_from <= now < valid_until, null upper bound apenas para grants permanentes, revoke terminal; CHECK de intervalo, unicidade/idempotência para evitar duplicação e serialização das alterações concorrentes. Expiração efectiva na leitura, sem depender de cron. Indexar chaves de tenant/principal/role e lookups de grupo, não índices parciais dependentes de now().
- Uma operação precisa de grant válido para o próprio escopo. Não combinar permissão de uma escola com escopo de outra, nem permissão de um grant com o escopo de outro grant. Grupo inactivo ou membership suspenso não produz grants. Políticas restritivas prevalecem; sem wildcard e sem papéis compostos novos.
- Papéis personalizados não podem conceder operações que o actor não esteja autorizado a delegar; separar uso, delegação, edição de catálogo e aprovação. Não permitir auto-elevação directa ou via grupo/custom role. Avaliar conflito e segregação pelo conjunto efectivo, inclusive caminhos indirectos; pagamento registado pelo próprio actor não pode ser validado por ele quando política de segregação exigir.
- Definições de sistema protegidas; mudanças em role customizado verificam efeito sobre membros e grants, versionam autoridade e auditam impacto. Não permitir editar um papel para contornar uma atribuição proibida. PIM futuro: elegibilidade não é grant; activação exige autorização/aprovação, prazo e eventualmente MFA. Políticas de acesso condicional apenas usam atributos verificáveis; não introduzir linguagem arbitrária de políticas agora.

## 3. Autorização, segurança e ciclo de vida

Evoluir o helper privado e RPC de #550 como a única fronteira de avaliação (nome/signature final a decidir na implementação): auth.uid e sessão viva, senha, escola activa K12, membership activo, grants directos válidos e relações de domínio, restrições, decisão. Capacidade de leitura agregada não implica acesso a dados nominais. Uma decisão negativa/erro nunca autoriza por mapa TypeScript. Não conceder direitos via parâmetros actorId, tenant ou claims. API/UI consomem decisões em lote; RPC e RLS reavaliam no banco a operação real, inclusive old/new rows. Modo preview/diagnóstico não concede acesso. Não criar SECURITY DEFINER escritor privilegiado ou GUC de autorização manipulável para contornar RLS; proteger tabelas de controlo, conceder mínimos privilégios e definir fronteiras de escrita com writers canónicos e testes. Um helper privado de leitura com privilégios mínimos, identidade derivada e search_path fixo pode ser necessário para evitar recursão RLS; validar grants, owners e callers.

Separar sessão/identidade global de vínculo escolar. Suspender vínculo A deve impedir acesso a A imediatamente (mesmo com JWT válido) sem banir identidade ou destruir acesso B. Revogar sessão global só quando necessário por risco de identidade; reautenticação pode ser exigida para alteração sensível, sem tratar isso como suspensão de outras escolas. Preservar histórico e não reactivar grants revogados/expirados. Reactivação exige revisão explícita das atribuições elegíveis; não restaurar cegamente snapshot. Writers existentes devem evoluir para referenciar UUID e membership, não procurar e-mail como identidade da operação. Reconciliar actor/session em chamadas de serviço, e separar worker/service identities de utilizadores humanos. Não duplicar provisionador nem contornar RLS com service_role.

A fronteira do novo modelo não é segura enquanto políticas antigas ainda aceitam papel/claim/projected profile. Resolver por domínio com modo shadow e paridade, depois cutover explícito por escola e domínio; não usar OR legacy/new como fallback. Legacy routing projection não aumenta autoridade. Escopos académicos devem reutilizar a fonte de atribuição docente/direcção de turma da #610 e escritores #611/#618, sem transformar uma função de domínio em grant escolar amplo.

## 4. Plano de transição incremental

1. Inventário completo dos consumidores (DB policies/functions/views, API, Auth, middleware, workers, Storage/Realtime); matriz de operações reais, não só CRUD. Confirmar dependências de roles/permissions e grants. #550 fica draft; congelar activação dos novos cargos de papel único.
2. Prototipar membership/roles/permissions/assignments em PG17 descartável, sem replay. Primeira tranche: escopo escola, atribuição directa, catálogo de sistema. A segunda tranche da mesma entrega inclui escopos contextuais exigidos pelo domínio (turma/curso/ano); não activar o Identity Core antes de validar esses escopos. Grupos ficam fora da entrega. Auditar FKs, índices, lock order e concorrência. Nenhuma mudança em Formação.
3. Seed/backfill idempotente de atribuições explícitas a partir de memberships válidos, por escola, sem inferir grants de profiles. Mapear papéis compostos com equivalência operacional documentada (não distribuir admin_financeiro automaticamente em dois papéis mais amplos); divergências e órfãos ficam em relatório sem auto-elevação. Comparar shadow decisions allow/deny em matriz de produção anonimizada; divergência não autorizada bloqueia cutover.
4. Evoluir writers canónicos e revogação local; estabelecer autoridade única por domínio. Fences de escrita curricular e testes de todas as mutações directas/indirectas. A migração pode preparar tabelas sem efeito, mas não habilitar grants até consumidores e RLS estarem reconciliados. Deploy coordenado SQL antes de app; nunca habilitar RPC ausente.
5. Cutover piloto escola/domínio após CI integral, HTTP autenticado real, comparação de schema, latência/p95 e testes negativos com duas escolas. Não fazer replay de migrations. Rollback seguro: desactivar domínio/novos grants e versão compatível previamente homologada, nunca reabrir acesso revogado por fallback legado; alterações de dados preservadas e auditadas.
6. Consolidar auditoria de acessos e escopos contextuais antes de homologar a entrega. Grupos, roles personalizados, grupos de escolas, federação e SSO externo ficam adiados. UI Identity Admin Center só depois de backend estável. PIM avançado, access reviews e políticas condicionais configuráveis não são requisitos desta primeira entrega.

## 5. Gates de aceitação obrigatórios

- Pessoa A em escolas X/Y, professor e director de turma em X, função diferente em Y; grant contextual não permite escrever outra turma/ano; mudança de scope, substituição, expiração e suspensão X não interferem com Y.
- Dois utilizadores/escolas, ataque a FK cross-tenant, grant revogado, perfil/JWT desactualizado, sessão expirada, permission key desconhecida, recurso inexistente, concorrência grant/revoke e mudança de role definition; self-delegation directa/indirecta negada.
- RLS REST/direct SQL, RPC, APIs com service_role, views/export, Storage signed URLs e Realtime; sem escalada por projecção de compatibilidade. Testar bloqueio das escritas legadas e negação por ausência de rollout.
- Medir EXPLAIN ANALYZE BUFFERS em PG17 representativo para autorização por operação, lista paginada, batch e RLS com cardinalidade realista. Sem chamadas remotas por linha nem cache de grant obsoleto; não introduzir materialização de grants antes de medir e demonstrar revogação.
- Homologação incremental e CI integral; sem merge/activação até matriz aprovada. O presente documento não contém DDL implementado, testes de execução do modelo novo, benchmark ou decisão aprovada de matriz de negócio.

## 6. Decisão de escopo — Identity Core K12

Matriz fornecida pelo responsável do produto em 08/12/2026; prevalece sobre propostas anteriores de um IAM mais amplo.

| Funcionalidade | Decisão |
|---|---|
| Directório de utilizadores | Reutilizar |
| Autenticação centralizada | Reutilizar |
| Ciclo de vida das contas | Consolidar |
| Fonte canónica de autorização | Construir agora |
| Catálogo de capacidades | Consolidar a #550 |
| Papéis institucionais predefinidos | Construir agora |
| Múltiplos papéis por funcionário | Implementar |
| Permissões por escopo | Implementar |
| Auditoria de acessos | Consolidar |
| Papéis personalizados pelas escolas | Adiar |
| Grupos de segurança | Adiar |
| Gestão de grupos de escolas | Adiar |
| Federação de identidades | Adiar |
| SSO para aplicações externas | Adiar |
| Provedor próprio de autenticação | Não construir |

Arquitectura: Supabase Auth (identidade) → KLASSE Identity Core (pertença, operação e escopo) → PostgreSQL/RLS/RPC (enforcement) → Portais KLASSE (projecção da experiência). Identity Core é uma fronteira lógica dentro da infra actual, não um serviço de rede. Sem microserviço adicional, sem outro banco, sem novo provedor de autenticação, sem round trip remoto por permissão. A UI não substitui enforcement.

Entrega backend: inventário e catálogo versionado → vínculos e múltiplas atribuições directas → avaliação SQL canónica com escopos verificáveis → evolução dos writers e auditoria → paridade/cutover por domínio e escola. Sem grupos ou roles personalizados sequer como placeholders funcionais. A compatibilidade do catálogo antigo e a matriz de capacidades por cargo/escopo ainda exigem confirmação técnica e de negócio. Formação fora do escopo. Sem alteração em produção.

## 7. Consultas de reprodução

```sql
SELECT count(*) FROM public.roles;
SELECT count(*) FROM public.permissions;
SELECT eu.papel,count(*) AS n,count(*) FILTER (WHERE p.role::text<>eu.papel) AS profile_diff
FROM public.escola_users eu JOIN public.escolas e ON e.id=eu.escola_id
LEFT JOIN public.profiles p ON p.user_id=eu.user_id
WHERE e.tenant_type='k12' GROUP BY eu.papel ORDER BY eu.papel;
SELECT conrelid::regclass,conname,pg_get_constraintdef(oid)
FROM pg_constraint WHERE conrelid IN ('public.roles'::regclass,'public.permissions'::regclass,
 'public.escola_users'::regclass,'public.profiles'::regclass,
 'klasse_presence_private.school_staff_suspensions'::regclass,'public.turmas'::regclass);
```
