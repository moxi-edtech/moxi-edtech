# Fundação de perfis institucionais — implementação preparatória

Complementa a PR #549 (roadmap). A branch parte da main, sem depender do merge do CRM. Não há alteração de papéis efectivos, JWT, API, Auth, PostgreSQL, RLS ou produção.

## Entrega

- Catálogo tipado de capacidades e oito presets de intenção: director geral, assessor, director da escola, subdirector pedagógico, chefe da secretaria, auxiliar administrativo, RH, responsável financeiro.
- Composição de navegação sobre sidebarConfig, com lista de rotas exactas e intersecção obrigatória entre capacidade e rota expressamente aprovada. Rotas não mapeadas, badges e aliases antigos não passam automaticamente. Reutiliza Sidebar no desktop e PortalBottomNav no mobile, sem cópias por perfil.
- Catálogo de indicadores, selecção anterior à serialização e projecção de valores por capacidade. InstitutionalMetricGrid reutiliza KpiCard e PortalEmptyState. Zero é valor válido; ausência mostra travessão, sem inventar dados.
- Contrato de projecção do workspace: rejeita snapshot ausente ou escola/utilizador/portal divergentes. Não autentica o snapshot.
- Pré-visualização exclusivamente no visual-harness (8 perfis, dados sintéticos), sem rota de aplicação pública, sem chamadas a APIs reais e sem alterar AppShell. Testes unitários e browser.

## Limites e decisões

Os presets são propostas conservadoras, não um mecanismo de autorização. Por exemplo, aprovar provas, publicar/fechar notas, estornar, fechar caixa, mudar preços e gerir acessos exigem delegação e confirmação separadas. Perfis executivos não recebem consulta nominal por inerência. Indicadores agregados não implicam autorização para listagens ou exportação. A função candidateRouteTemplates destina-se exclusivamente a testes e planeamento: nunca deve fornecer approvedRouteTemplates de um pedido real. A projecção não substitui minimização na query; nunca enviar um payload administrativo completo ao cliente.

Os menus usam somente rotas existentes seleccionadas, não representam cobertura final. Planos, notas, frequência, transferências, carga docente e pessoal exigem validar se os painéis/rotas canónicos expõem dados e mutações adequadamente antes de os publicar. Gestão não docente, férias, contratos e indicadores ainda sem fonte canónica continuam fora desta entrega. Não se alteram componentes activos nem se atribuem novos perfis de Auth.

## Gate de integração efectiva (próxima PR)

1. Reconciliar o catálogo com o hardening de autorização e inventariar roles.ts, permissions.ts, portalAccess.ts, middleware, route guards, writers de memberships, RPC/RLS/Storage/Realtime no esquema efectivo.
2. Implementar fonte canónica de capacidades por vínculo activo escola-utilizador, delegação limitada, revogação com JWT antigo, auditoria e compatibilidade legada. Não inferir permissões de cargo, perfil CRM ou do portal escolhido.
3. Resolver no servidor capacidades e rotas explicitamente autorizadas para escola/utilizador actuais. Usar o contrato de projecção somente depois da autenticação e autorização; testar mismatch e ausência. Compor AppShell e dashboard somente para perfis homologados. Bloquear acesso directo a rotas, APIs, RPC, documentos, exportações e mutações proibidas independentemente da UI.
4. Implementar fontes de dados mínimas e verificadas para cada indicador; auditar rotas que hoje carregam payload misto académico/financeiro antes de reutilizar. Reutilizar cards, sidebars e workflows existentes.
5. Homologar com dois tenants e perfis diferentes; validar concorrência, revogação, não elevação, performance e regressões em desktop/mobile. Não activar novos papéis antes da validação.

Não há migração nesta PR. A implementação real da autoridade de RBAC e a ligação ao runtime continuam pendentes.

## 6. Fonte canónica — implementação incremental (04/12/2026)

A inspecção read-only do projecto Supabase PostgreSQL 17 confirmou: escola_users tem unicidade (escola_id,user_id), papel textual com CHECK fechado, tenant_type, mas não tem coluna de actividade. A identidade activa vem do perfil não arquivado e da sessão Auth; a escola deve estar activa. A PR de hardening local (commit c6a686c84) introduz a revogação por vínculo, geração de sessão, escritor canónico e restrições de escrita. Na produção inspeccionada, as três policies permissivas de escrita em escola_users ainda incluem contexto de escola; os limites restritivos dessa frente ainda não estão instalados. Não ampliar a superfície antes de reconciliar essa dependência.

O candidato SQL em supabase/ops/candidates/20280128000000_institutional_membership_authority.sql cria uma RPC SECURITY INVOKER e um helper SECURITY DEFINER em klasse_private (search_path vazio, execute só authenticated). O sujeito é auth.uid(); a escola é UUID explícito. Não recebe user_id, cargo, papel, permissões ou indicação do CRM. Usa os mecanismos do hardening: live_session_allowed, klasse_password_rotation_status, has_access_to_escola_fast (inclui tombstones de revogação), vínculo exacto escola_users, tenant K12 e escola activa. Falha fechada para sessão revogada, senha pendente, perfil arquivado, escola suspensa, vínculo inexistente, papel desconhecido e acesso sem vínculo. Não contém bypass de Super Admin. Não muda o tratamento de Super Admin nas rotas existentes.

A matriz efectiva inicial no SQL é deliberadamente uma intersecção conservadora de indicadores para papéis existentes, não um novo grant de acesso a tabelas ou rotas. Director legado (diretor) fica sem resolução institucional até validar a inconsistência de aliases; os novos oito presets continuam propostas, sem mudança do CHECK de papéis nem escritor alternativo. Nenhuma rota está aprovada por esta entrega. Não atribuir perfis novos usando os papéis administrativos antigos como disfarce. A próxima PR, após fechar os escritores e homologar as policies de domínio, pode estender o papel canónico e as capacidades por perfil; não criar outra tabela de vínculo ou aceitar autorização derivada de CRM.

No servidor, authority.server.ts usa cliente autenticado por pedido (sem service role, sem cache, sem fallback para profiles/current_escola_id e sem confiar em metadata). authority-contract.ts valida sujeito, escola, formato, papéis legados e catálogo, e rejeita qualquer aprovação de rota nesta fase. O resultado pode alimentar composeInstitutionalWorkspace depois de auditar a integração. O AppShell, APIs de negócio, middleware e políticas de domínio actuais continuam intocados; o resolvedor de tenant legado ainda contém cache/fallback na main inspeccionada e não deve ser utilizado como autorização do novo perfil.

### Gate de migração e homologação

O ficheiro está fora do ledger intencionalmente: a main não contém as dependências do hardening (incluindo uma versão de migração que precisa ser reconciliada com o CRM). A instalação recusa ausência da tabela de vínculos revogados, revogação de sessões, funções de acesso e das três policies restritivas de membership. Promover ao ledger somente após verificar a ordem de migrações instalada, a definição efectiva dos helpers, grants, writers, índices e a cobertura real de RLS/Storage/Realtime; não fazer replay histórico. Não aplicar em produção nesta PR.

Teste incremental local: HARDENING_ROOT=/caminho/checkout-hardening PG17_BIN=/caminho/postgresql17/bin bash supabase/ops/tests/run_institutional_membership_authority.sh. O runner cria cluster PG17 descartável, executa o contrato existente live_session_revocation.sql, importa definições exactas de helpers da branch de hardening, testa a recusa da instalação sem dependências e aplica o candidato. Casos: dois tenants, papéis diferentes no mesmo utilizador, perfil/metadata falsos, acesso negado a formação/escola suspensa, self-elevation, vínculo revogado, sessão antiga, sessão nova, rotação pendente, professor, perfil arquivado e grants. Não é teste do serviço Auth/Realtime hospedado nem prova de cobertura integral do esquema de produção.

A integração restante inclui: reconciliar hardening com main; fechar escritores; homologar guards e rotas de cada capacidade em SQL e HTTP; aprovar registry de rotas no servidor; activar perfis apenas com RLS/Storage/Realtime e revogação verificadas. A autoridade é consultiva para a composição até que cada operação use o contrato dentro do seu próprio limite transaccional.


## Reconciliação com contratos existentes (05/12/2026)

A referência única de produto e inventário de reutilização é a [secção 10 do roadmap #549](https://github.com/moxi-edtech/moxi-edtech/blob/docs/school-access-rbac-roadmap/docs/security/school-institutional-access-roadmap.md#10-reconciliação-auditada--05122026-548--550). Não duplicar o inventário aqui. Esta fundação permanece exclusivamente consultiva: não introduzir segundo escritor de memberships, segundo motor de autorização ou sidebar/dashboard paralelo. A paridade papel/portal/capacidades entre SQL e TS, o hardening acessível e o registry de rotas autorizado são gates de integração efectiva; a UI sintética não os substitui. A main auditada avançou nove commits; revalidar a combinação antes de qualquer promoção. Não activar perfis nem aplicar o candidato.

## Reconciliação da autoridade instalada (08/12/2026)

A branch foi reconciliada com a main beeb33d4f sem conflitos. A consulta read-only de produção confirma `klasse_auth_session_live()`, `school_staff_lifecycle_v1`, `klasse_presence_private.school_staff_authorized_v1`, trigger de autoridade de membership activo e policy restritiva `klasse_live_session_guard`. O hardening alternativo referenciado na secção 6 não está instalado: não promover nem executar o candidato anterior sem reconciliá-lo com o contrato efectivo. Reutilizar os escritores de pessoal e sessões já instalados; não criar outro escritor.

A restrição de `escola_users.papel` aceita diretor, mas não diretor_pedagogico. O enum `profiles.role` não contém nenhum dos dois. Não há vínculos director em produção na auditoria. A normalização legada de diretor para admin_escola é incompatível com um perfil institucional exclusivo. O cargo pedagógico não deve ser provisionado como administrador, nem derivado de cargo CRM.

Escopo de integração com #611: intenção de produto curriculum.read e curriculum.manage para director da escola e subdirector pedagógico, com rotas académicas explicitamente homologadas, sem herança de finanças ou gestão de acessos. A autorização final precisa ser aplicada no servidor e nas operações transaccionais e políticas de domínio, não no preset ou no menu. Preservar Super Admin e os papéis existentes, sem alterações silenciosas. Gate fechado até reconciliação do candidato, escritor de ciclo de vida, acesso a rotas, revogação e testes negativos em dois tenants. Sem alterações de produção, sem replay histórico.

### Incremento: autoridade reconciliada e contrato dos directores

O candidato read-only passa a utilizar classe de sessão instalada `klasse_auth_session_live()`, estado de rotação, presença de vínculo exacto e suspensão canónica. A verificação de pré-requisitos usa os escritores de pessoal, trigger de autoridade e policy restritiva de sessão instalados. O snapshot dos papéis director e director pedagógico tem apenas dashboard.read, academic.summary, curriculum.read e curriculum.manage; nenhum template de rota é aprovado. O parser rejeita capacidades excedentes, escola diferente e portal incorrecto para ambos. O contrato de intenção não habilita operações nem provisiona novos papéis. Os 12 testes unitários dirigidos passaram.

O antigo runner HARDENING_ROOT da secção 6 deixou de ser o contrato de validação desta revisão, pois aponta para uma implementação de segurança não instalada. A validação incremental foi ligada ao workflow School staff — authenticated HTTP contract, reutilizando o ambiente GoTrue/PostgREST descartável já existente, sem replay histórico. Acrescentados casos de resolução do vínculo real de secretaria, negação de outra escola e JWT revogado. A execução HTTP da nova revisão ainda não está confirmada; o teste SQL local não foi executado. Os dois directores ainda não podem ser provisionados; falta alterar o escritor canónico, remover aliases, auditar e aprovar as rotas, políticas e RPC curriculares. A #611 permanece com gate fechado. Não aplicar o candidato em produção.

### Provisionamento dos directores (incremento seguinte)

- O formulário existente de Funcionários ganha Director da escola e Director pedagógico, com nomes claros na listagem; não há novo fluxo de cadastro nem novo escritor.
- O contrato dedicado aos escritores de pessoal aceita os papéis exactos. Convite, alteração e toggle mantêm complete_school_staff_provision_v1 e school_staff_lifecycle_v1. Atribuir os novos cargos é reservado aos administradores escolares exactos ou ao actor global autorizado. A modalidade Novo secretário mantém o seu escopo. Os dois directores não ganham autorização de gestão de utilizadores por inerência.
- Candidato forward-only supabase/ops/candidates/institutional_director_staff_lifecycle.sql amplia enum e check de papel, e reutiliza as funções instaladas de criação/ciclo de vida, mantendo a identidade exacta, revogação de sessões e restauro do perfil. Não há alteração das migrações históricas nem atribuição automática de cargos. Antes de instalar, comparar as definições efectivas dos escritores e a constraint actual, e validar todas as dependências de Auth/roles.
- Gate NEXT_PUBLIC_KLASSE_INSTITUTIONAL_STAFF fechado por defeito. Não aplicar o candidato SQL antes da homologação dos portais e do rollout coordenado: o gate de UI/API não substitui autorização SQL nem bloqueia todos os caminhos administrativos legados (por exemplo, activação sem papel explícito). O alias global legado e o encaminhamento de Auth/middleware ainda necessitam reconciliação. Não anunciar acesso académico funcional nem activar a #611 por causa deste incremento.
- 21/21 testes Node dirigidos aprovados (autoridade institucional, provisionamento, secretários, acesso de alunos). O workflow HTTP descartável foi ampliado para verificar criação idempotente, papéis exactos, âmbito de escola, alteração de cargo, revogação e reactivação para ambos. A sintaxe Python foi validada; o Docker local está indisponível e a execução PostgreSQL/GoTrue da nova revisão depende do CI. O candidato permanece fora do ledger.
