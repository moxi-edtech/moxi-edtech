# KLASSE — Evolução dos acessos institucionais (K12)

Estado: proposta de arquitectura; não altera permissões por si só.
Referência: PR #548 (cargos institucionais flexíveis). Caso motivador: Colégio Zinga.

## 1. Decisão de produto

Separar cargo institucional (texto escolhido pela escola), órgão/departamento, categoria de contacto, intenção de acesso e autorização efectiva. A lista de responsáveis do CRM/onboarding é informativa; nem o envio nem a aprovação do contacto cria contas, memberships ou permissões. A indicação de perfil não substitui a confirmação explícita por operador autorizado. Uma pessoa pode ser contacto sem ter conta. Não criar um portal por cargo: reutilizar Administração, Operações, Secretaria, Financeiro e Professor.

A fase 1 usa o JSON existente em onboarding_requests.utilizadores.contactos_primeiro_acesso: nome, email, telefone, funcao (categoria), cargo, departamento, perfil_sugerido. Preservar chaves legadas e não converter automaticamente a lista em utilizadores. Em caso de vários contactos de direcção, exigir escolha explícita do administrador inicial. O cargo livre nunca entra em guards, claims ou policies.

## 2. Matriz-alvo (a confirmar com cada instituição)

| Cargo | Portal existente | Acesso proposto | Não conceder por defeito |
|---|---|---|---|
| Director Geral | Administração | indicadores institucionais; administração se expressamente autorizada | Super Admin; operações financeiras não delegadas |
| Assessor | Administração | indicadores e relatórios de consulta, preferencialmente agregados | edição, exportação de dados pessoais, gestão de acessos |
| Director da Escola | Administração/Operações | gestão académica, coordenação de pessoal, relatórios | gestão financeira transaccional ou permissões globais não delegadas |
| Subdirector Pedagógico | Operações | turmas, currículo, horários, atribuição, revisão de provas, frequência, pautas e fechos autorizados | pagamentos, cobranças, utilizadores privilegiados |
| Chefe da Secretaria | Secretaria | supervisão de matrículas, documentos, transferências e atendimento | administração global; finanças sem delegação |
| Auxiliar administrativo | Secretaria | operações de balcão explicitamente autorizadas | decisões finais, alteração de notas, bolsas ou excepções sem autorização |
| Chefe de RH | Operações/Pessoal | cadastro de pessoal autorizado, carga e assiduidade docente | dados financeiros de alunos, notas, permissões de administração |
| Responsável financeiro (a confirmar) | Financeiro | cobranças, recebimentos, recibos, reconciliação, fecho segundo delegação | notas, decisões pedagógicas, alteração de acessos |

A posição hierárquica não implica herança automática de todas as permissões dos subordinados. A matriz não é uma atribuição de acessos aprovada. Confirmar competências do assessor, do director geral e titular da responsabilidade financeira.

## 3. Dívida técnica identificada na main (auditoria estática)

- apps/web/src/lib/roles.ts: papel diretor declarado; papéis exclusivos de pedagogia, consulta e RH ausentes.
- apps/web/src/lib/permissions.ts: normalizePapel converte diretor em admin_escola; getDefaultK12PortalPathForRole não contempla diretor explicitamente; admin_secretaria recebe ADMIN_PERMISSIONS. Secretaria inclui lançamento de notas e transferências.
- apps/web/src/lib/portalAccess.ts: listas de portal não incluem diretor explicitamente; administração/secretaria/financeiro utilizam papéis compostos. Auditar comportamento conjunto com normalização, middleware, helpers, API e RLS antes de alterar.
- apps/web/src/lib/crm/school-contacts.ts: categoria do contacto não equivale a papel de autorização.
- Confirmar caminhos reais, tipos de claims, policies e RPC no esquema efectivo antes de afirmar exposição ou revogação efectiva. Não há evidência de exploração ou teste de produção nesta documentação.

## 4. Arquitectura-alvo e limites

Usar vínculo escola-utilizador activo como escopo canónico, com catálogo versionado de capacidades por produto e presets de perfil geridos pela plataforma. Modelar capacidades por recurso e operação (por exemplo, provas.rever, provas.aprovar, matriculas.criar, pagamentos.validar, acessos.gerir). Nomes ilustrativos; inventariar contratos antes de fixar identificadores. Evoluir para atribuições de perfis por escola com unicidade, integridade referencial e auditoria. Avaliar reutilização do esquema actual antes de criar tabelas. Não depender de dados editáveis pelo utilizador, cargo, UI, localStorage ou JWT antigo para autorizar. Evitar duas fontes concorrentes de verdade.

Permitir composição somente dentro de um catálogo e limites de delegação: quem concede não pode conceder capacidades que não tem direito de delegar; administração da plataforma nunca delegável pela escola. Proteger o último administrador legítimo, operações concorrentes e atribuições entre escolas. Autorização negativa por defeito para perfis/capacidades desconhecidos. Guardar actor, escola, alvo, alteração, motivo e data; não registar PII desnecessária. Revogação efectiva mesmo com JWT emitido antes da alteração; validar Storage, Realtime, RPC e caches. Não considerar sidebar uma fronteira de segurança.

Performance: consultas de vínculo e capacidades indexadas, resolução por pedido e sem N+1 no dashboard; medir p95 e planos de execução de RLS antes/depois. Caches apenas com invalidação/versionamento e sem prolongar autorização revogada. Evitar subscrições Realtime adicionais só para desenhar menu.

## 5. Plano incremental (PRs independentes)

| Frente | Prioridade | Entrega / saída |
|---|---|---|
| F1 CRM/onboarding (#548) | P0 | Recolha de cargos e intenção de acesso; sem migração ou RBAC novo; CI/visual aprovados antes do merge |
| F2 Fundação de autorização | P0 | Inventário de guards/API/RPC/RLS/Storage/Realtime; harmonizar diretor e heranças; presets/capacidades e atribuição transaccional; compatibilidade legada |
| F3 Gestão pedagógica e consulta institucional | P0 | Perfil académico sem mutações financeiras; leitura institucional sem mutações e com limites de dados/exportação; reaproveitar portais |
| F4 Secretaria granular | P0 | Distinguir chefia/auxiliar; permitir delegação controlada; proteger notas, transferências, documentos e pagamentos segundo responsabilidade |
| F5 Pessoal/RH | P1 | Gestão docente e dados de pessoal restritos; folha salarial/contratos completos fora do MVP |
| F6 UX de gestão de acessos | P1 | Presets, pré-visualização de acesso, sidebar/dashboard por capacidades, estados vazios e auditoria; interface simples, sem texto de compliance |

F2 deve ser coordenada com a frente de hardening de Auth/rotação de senha; não duplicar escritores ou introduzir caminhos alternativos. F3-F6 dependem da fundação. Nenhuma escola recebe novas permissões automaticamente. Não bloquear a activação do Zinga por RH completo; provisionar apenas papéis actualmente suportados e confirmados.

## 6. Critérios de homologação e rollout

- Testes positivos e negativos por perfil e operação, incluindo URL/API directa, chamadas RPC e SQL com utilizador autenticado, Storage/Realtime quando aplicável.
- Dois tenants e utilizadores distintos: tentativa de trocar escola/alvo/identificador, ler dados pessoais de outro tenant, auto-elevar privilégio e delegar fora do limite; tudo negado.
- Revogação com JWT antigo, sessões concorrentes, caches e refresh; alteração de senha obrigatória continua válida. Operações repetidas idempotentes; alterações concorrentes não removem último administrador nem criam estados divergentes.
- Testar fluxos existentes de matrícula, provas, notas, documentos, pagamentos/recibos, bolsas e atribuição docente; não alterar dados académicos/financeiros ou migrações históricas.
- Homologar incrementalmente no PostgreSQL 17 contra esquema efectivo (sem replay histórico como requisito desta frente); validar typecheck, builds e fluxos autenticados em desktop/mobile.
- Rollout por escola e perfil, com equivalência documentada para utilizadores existentes; preservar Curtume. Activar novos presets apenas após testes. Reverter aplicação/flag de activação sem reintroduzir privilégios revogados. Revisar mudanças com responsáveis da escola.

## 7. Decisões em aberto

Quem aprova provas/pautas? Quem autoriza alteração de notas e documentos? Quem gere finanças e quem pode validar/estornar? O assessor precisa de dados individualizados? O RH cobre docentes e demais funcionários? Quem tem autoridade para administrar utilizadores? Confirmar antes de implementar presets definitivos.

Próxima acção: abrir PR de fundação F2 somente após inventário e reconciliação com a auditoria de segurança em curso. Esta documentação não autoriza mudanças em produção.
