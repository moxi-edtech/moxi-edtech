# KLASSE Identity Admin Center V1 — integração das áreas existentes

Estado: candidato de leitura, sem activação hosted. K12; Formação fora do escopo. A composição de referência do produto (Direção: funcionários em cartões, pesquisa, convite e perfil; Super Admin: quatro métricas e actividade recente) orienta a UI. Não criar directório, novo provider, escritor de papéis paralelo ou espelho académico.

## Reutilização e fronteiras

- Super Admin mantém `/super-admin/usuarios`, `UsuariosListClient`, Command Center/Workspace, criação de utilizadores e API `/api/super-admin/users/list`. Um lote de até 25 identidades visíveis acrescenta vínculos reais e papéis predefinidos; sem N+1 RPC e sem usar profile.escola_id para inferir autoridade. O directório legado ainda tem o seu limite histórico de 5000 perfis; a paginação do enriquecimento não elimina esse débito de performance. O mesmo perfil partilhado é modal na página e conteúdo inline dentro do workspace existente (sem modal aninhado).
- Direção e Gestão Pedagógica reutilizam `FuncionariosPage`, `ModalShell`, botão e formulário canónico `NovoFuncionarioPage`, e API `/api/escolas/[id]/funcionarios`. Secretários legados mantêm a experiência e permissões específicas. A lista geral usa cartões com nome, papéis e escopos; o formulário existente não recebe um escritor adicional. No modo candidato o convite está desactivado até a homologação de provisionamento com múltiplas atribuições e delegação. Corrigido fecho do formulário embutido e nova submissão depois de sucesso.
- `/escola/[id]/operacoes/gestao-acessos` e `/escola/[id]/admin/gestao-acessos` são entradas exactas para a mesma página de funcionários. Não abrir os layouts genéricos de Operações/Admin aos directores: ainda têm guards e menus legados. Reutilizar o Sidebar e o shell da landing institucional. As rotas legadas de funcionários continuam intactas; consolidar os endereços depois da reconciliação das permissões por domínio. Navegação resulta da capacidade de consulta, nunca da simples posse de um papel no perfil.
- O novo `/super-admin/identidades` é uma visão geral, não um segundo directório: contagens agregadas sobre todos os vínculos geridos nas escolas K12 activas opt-in, identidades distintas (uma pessoa em duas escolas não conta duas vezes), atribuições e delegações vigentes, suspensões e últimos 10 eventos. "Identidade activa" significa identidade com pelo menos um vínculo gerido activo, não sessão Auth activa nem total de contas da plataforma.
- Perfil: dados existentes de profiles/escola_users, atribuições do Identity Core, escopos nomeados consultados directamente nas relações académicas usando o mesmo predicado privado do motor, e últimos 25 eventos da auditoria canónica. Nenhuma cópia de turmas/disciplina, tabela de auditoria ou mecanismo de suspensão adicional. O helper parametrizado por sujeito é privado, sem EXECUTE para API principals; não pode autorizar operações como terceiro. Detalhe limitado a 30 atribuições recentes e 10 turmas mais indicador de excedente.
- Sem data fictícia; erro de RPC não é lista vazia nem fallback de autorização. As capacidades propostas não são decisões efectivas sobre módulos: `authoritative:false`. A página de funcionários é paginada por cursor de 25 + sentinel; pesquisa SQL antes do LIMIT. Enriquecimento global limitado a 25 identidades e 500 vínculos por resposta (excesso rejeitado pelo contrato).
- `identity_admin_read.sql` candidato, instalado depois de Identity Core e fences de revogação no ambiente descartável. Projecções privadas, wrappers invoker e funções de leitura com identidade/sessão derivadas e search_path fixo; ACLs explícitas e nenhum grant de tabelas às APIs. Read-only opt-in por escola via `domain_transition`, domínio `identity_admin`, modo `read_only`; duas capacidades predefinidas de consulta, director geral institucional e director pedagógico restrito a relações académicas. Super Admin exacto no perfil vivo; sem service_role. A aplicação usa `KLASSE_IDENTITY_ADMIN_READ=true` apenas para homologação controlada; não habilitar em produção.
- Os caminhos existentes de edição/remoção global, quando o read-plane está habilitado, recusam utilizadores com vínculo gerido mesmo se a escola não está opt-in. Não é uma nova operação de escrita nem prova de fronteira transversal: chamadas directas/legadas de outros domínios ainda exigem auditoria antes de cutover. Não modificar mecanismos de recuperação de senha ou de convite global nesta tranche.

## Validação e pendências

PG17 descartável sem replay: contratos anteriores + testes da consulta administrativa, sessão expirada/rotação, tenant, perfil académico sem financeiro, autorização de ambos os portais, agregação acima de 25 membros e deduplicação de identidade em duas escolas, escopo removido imediatamente da projecção, ACLs negativas. Contratos TS dirigidos e typecheck dos ficheiros envolvidos. Workflow GoTrue/PostgREST ampliado com fixtures reais de login e leitura administrativa, aprovação do CI ainda necessária. Não houve homologação visual browser/E2E nesta tranche. A instalação, backfill e a matriz de domínio permanecem não autorizados.

Pendente: integração de convite/múltiplas atribuições no provisionador canónico, operações de atribuição/revogação via modal com delegação validada, catálogo/gestão de delegações e sessões, auditoria operacional, comparação real da autorização de domínio, testes HTTP/visual e benchmark. Não renderizar páginas de menu sem funcionalidade. Não instalar candidato hosted, nem activar flags, antes de gates e matriz aprovados.

## Evolução do editor global — separação de responsabilidades

O directório `UsuariosListClient` mantém-se único. Quando o read-plane candidato está habilitado, a acção Gerir abre o editor de identidade com cinco secções; a página normal usa ModalShell e o Command Center usa conteúdo inline (sem modal aninhado). A componente AuthorityProfileModal existente é reutilizada como detalhe de autoridade/histórico por vínculo. Formação mantém o fluxo anterior.

- **Perfil:** leitura actual de profiles e edição de nome/telefone, inclusive para utilizadores geridos. O mesmo endpoint users/update recebe um comando estrito `mode:profile` com apenas os dois campos e valores esperados. A operação SQL invoker usa a RLS de profiles e os triggers instalados; revalida a identidade administrativa viva na mesma instrução, nega vínculos Formação/mistos, recusa conflito de edição e telefone exacto já associado. O lock serializa este comando, não todos os escritores de telefone; não é uma garantia de unicidade global de identificador de login. E-mail fica visível mas não editável até reconciliar alteração Auth/profile, identidade de login, concorrência e compensação. Sem escrever Auth, papel, escola, grants ou metadata por este comando.
- **Papéis e acessos:** consulta das atribuições, capacidades propostas e escopos canónicos, por vínculo habilitado. A autoridade de domínio continua não efectiva. Não promover o Super Admin a actor com delegação implícita: atribuição/revogação global exige contrato de delegação homologado no escritor Identity Core. O fluxo legado de alteração de papel permanece separado para utilizadores não geridos de até um vínculo K12 e sem Formação; o endpoint recusa combinações de campos pessoais e de autoridade, e recusa mudanças legadas que possam apagar múltiplos vínculos. Formação-only preserva o fluxo legado.
- **Vínculos:** consulta de todos os vínculos K12 reais, inclusive escolas sem opt-in de autoridade; não inferir vínculos a partir de profiles.escola_id. Alterar vínculo/suspender/reactivar continua dependente do lifecycle canónico homologado, não do editor pessoal.
- **Segurança:** presença da conta Auth, bloqueio global e contagem de sessões registadas não expiradas (não equivale a presença online). O pedido de recuperação reutiliza users/reset-password e o emissor Auth actual; exige perfil e conta Auth com o mesmo e-mail/UUID, sem fornecer senha temporária. Não activa bloqueio global/revogação de sessões nem entrega credenciais por outro caminho. O fluxo de recuperação ainda precisa de auditoria global consolidada: recordAuditServer ignora escolaId nulo, e o novo pedido não afirma ter gravado esse evento.
- **Histórico:** authority_events por vínculo e últimos 25 eventos administrativos existentes de audit_logs, apenas metadados da operação/data, sem snapshots ou segredos. A auditoria de produção de profiles já possui trg_audit_profiles e audit_dml_trigger; o subject é profiles.user_id no before/after, não entity_id (profiles não tem id). A leitura usa índices candidatos, sem duplicar a tabela. A fixture PG17 testa a projecção e RLS reduzida; não substitui homologação do trigger real nem do writer Auth em hosted.
- As rotas de leitura/mutação e a UI são candidatas; não instalar nem habilitar em produção. Testes locais PG17 incrementais e unitários, typecheck dirigido; workflow HTTP ampliado para confirmar edição pessoal por JWT real, isolamento, conflito de edição e preservação dos dois vínculos. CI final, auditoria de todos os escritores, homologação visual e benchmark ainda necessários.

## Incremento — atribuição múltipla, 11/12/2026

Candidato `identity_assignment_batch.sql` exige Core com ACL endurecida (#621).
A RPC invoker apenas compõe o escritor canónico: 1–6 papéis distintos por
vínculo gerido existente; uma transacção, IDs de operação individuais, motivo
obrigatório, prazo finito, rollback integral se qualquer delegação falhar.
Retries mantêm os IDs e payload originais; não é um novo identificador de
idempotência de lote. Cada atribuição conserva o evento canónico de auditoria.
Nenhuma capacidade se torna efectiva; a resposta contém authoritative=false.

O endpoint PATCH existente /api/escolas/{id}/usuarios/update aceita um
comando estrito mode=institutional_assign, userId, reason e grants
(role, operationId, validUntil). O servidor deriva actor do JWT, não usa
service_role nem recorre ao writer legado em falha. Flag KLASSE_IDENTITY_ASSIGNMENTS
é gate de disponibilização da API, não substitui a autorização SQL.
Nenhum convite novo, vínculo, delegação inicial ou mudança de papel legado
é criado por esta operação. Interface de convite permanece desactivada.
Bootstrap/adopção auditados de vínculos existentes e delegações iniciais
continuam bloqueantes, seguidos pela integração com o provisionador existente
e pelo modal. Sem instalação hosted ou activação.


## Decisão de rollout — Super Admin primeiro (13/12/2026)

A central canónica é `/super-admin/identidades` → `/super-admin/usuarios` → editor global existente → Papéis e acessos, Vínculos, Segurança e Histórico. Não criar um segundo directório nem novos escritores no portal da escola. O CTA leva directamente ao directório existente, preservando o padrão visual; detalhes continuam no mesmo editor, sem modais aninhados.

O candidato `identity_admin_read.sql` passa a distinguir os modos do domínio `identity_admin`:
- `legacy`: leitura candidata fechada;
- `platform_read_only`: piloto de consulta exclusivamente global. `admin_global()` verifica perfil vivo, sessão e rotação de senha; `admin_scope()` recusa ambos os portais escolares mesmo perante atribuições escolares válidas. A visão geral, enriquecimento e perfil usam o mesmo conjunto de escolas K12 activas opt-in.
- `read_only`: posterior fase de consulta delegada na escola, com as capacidades já previstas; não seleccionar este modo para o piloto.

O bloqueio do directório escolar ocorre no PostgreSQL (incluindo chamadas RPC directas); os menus continuam derivados de `klasse_identity_admin_portals`. Não altera a autoridade efectiva de nenhum domínio nem habilita escritas. Não confundir consulta global com autorização para atribuir cargos. Manter as flags de atribuição/lifecycle desligadas até instalação e homologação. Não criar membership artificial do Super Admin: `change_authority` actualmente exige vínculo gerido e delegação viva do actor, e as políticas do executor usam o mesmo predicado. A próxima tranche deve formalizar o bootstrap/adopção e a autoridade global explícita por escola/papel no escritor canónico, com motivo, evento atómico, proibição de auto-atribuição, prazo e revogação, sem bypass de RLS ou serviço privilegiado. Preparar aprovação formal do delta RLS antes de o aplicar.

Testes acrescentados em `supabase/ops/tests/identity_admin_read.sql`: actor escolar com dois cargos negado nas duas rotas/RPCs do piloto, tentativa de forjar portal global negada, Super Admin autorizado no modo piloto e sem fallback escolar, perfil global conserva o opt-in. Testes anteriores mantidos para a fase delegada e para revogação. Não executados localmente nesta intervenção: estação remota não respondeu; CI necessário. Nenhuma alteração hosted, RLS instalada, dados reais, flags, replay histórico, dependências ou custos. Uma verificação adicional de modo por consulta escolar indexada pela chave existente; sem polling ou N+1 novos. Benchmark, HTTP com JWT real e validação visual permanecem gates de promoção. A central ainda não executa atribuições/revogações de cargos pelo actor global.
