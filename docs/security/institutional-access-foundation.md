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
