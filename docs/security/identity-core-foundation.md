# Identity Core K12 — base executável

Estado: candidato de homologação, sem instalação hosted ou cutover. Estende #550.

O catálogo é global, controlado pela plataforma: Director Geral, Director
Pedagógico, Financeiro, Secretaria, Professor e Director de turma. As atribuições
referenciam `escola_users.id`; `profiles` e Supabase Auth continuam a ser o
directório e o sistema de autenticação. Não há outra tabela de pessoas ou vínculos.

`supabase/ops/candidates/identity_core.sql` é a proposta física, fora do ledger.
O schema privado K12 evita transformar os antigos `public.roles/permissions`
globais de contrato genérico num catálogo misto de produtos. Estes últimos não
são consultados pelo candidato. Formação permanece fora do modelo.

## Autoridade e transição

Uma RPC de preview consulta sessão viva, rotação, perfil activo, escola K12 activa,
membership exacto, estado do vínculo e atribuições válidas no instante da decisão.
Papéis em JWT/profile e o portal seleccionado não conferem capacidades.
Todas as decisões expostas têm `authoritative=false`. Modo ausente é legacy;
Uma RPC batch aceita até 50 capacidades no mesmo recurso por chamada de rede.
somente shadow avalia atribuições. A constraint não aceita enforced. A API de
preview não deve ser usada por guards, RLS de domínio ou escritores de negócio.
O legado continua a autoridade efectiva até cutover de cada domínio.

O contrato TypeScript valida a resposta e compõe candidatos de apresentação.
Director Geral reutiliza Operações; Director Pedagógico reutiliza Admin;
Secretaria e Financeiro preservam os seus ambientes. A mesma pessoa pode ter
mais de um ambiente. Nenhum shell activo é alterado nesta base.

## Escopo e delegação

Escopos suportados: escola, docência e direcção de turma. O código actual do portal
docente resolve atribuições a partir de `turma_disciplinas` com currículo publicado;
o candidato usa essa fonte, em vez de copiar relações para assignments. A consulta
Supabase confirmou também `turma_disciplinas_professores`; reconciliar a sua
sincronização no domínio académico antes de substituir o resolvedor existente.
Direcção de turma consulta `turmas.diretor_turma_id` com professor da mesma escola.
Não se guardam listas de turmas/disciplinas no Identity Core. Curso/ano/polo não
suportados não são aceites como escopos genéricos.

`delegations` é separado de `role_capabilities`: possuir capacidade ou ser Director
Geral não permite atribuir cargos. Não há writer público para criar delegações.
O bootstrap deve ser uma operação controlada da plataforma, com revisão futura.
O writer de assignments exige delegação exacta, proíbe auto-atribuição e limita
o prazo ao da delegação. Alterações são serializadas por escola, idempotentes e
registadas atomicamente em `authority_events`, exclusivamente para autoridade.
Logs de operações académicas/financeiras continuam nos seus contratos existentes.
Não há editor de catálogo nem papéis personalizados.

Suspender/encerrar um vínculo revoga as atribuições desse vínculo e não bane
Auth nem toca noutras escolas. Não existe reactivação implícita. O estado é uma
extensão 1:1 de escola_users; a FK impede apagar memberships com histórico.
O lifecycle legado que apaga memberships precisa ser adaptado antes de qualquer
bootstrap real. Não importar papéis antigos automaticamente nem criar estado
activo para todos os vínculos. O writer novo gere atribuições; não provisiona
contas ou memberships em concorrência com o lifecycle existente.

## Verificação e gates

Runner local: `bash supabase/ops/tests/run_identity_core.sh` (PG17, socket local,
fixture mínima, sem replay histórico). SQL testa dois tenants, múltiplos papéis,
escopo docente, alteração de relação, rotação, sessão revogada, suspensão local,
delegação explícita, auto-elevação, prazo máximo, idempotência e ACLs.
Os helpers de Auth são simulados: isso não prova integração GoTrue/HTTP/RLS de
domínio. Workflow identity-core.yml repete o contrato em PostgreSQL 17.

Antes de promover: homologar matriz de capacidades e segregação receber/validar;
adaptar lifecycle a memberships estáveis; integrar auditoria operacional;
homologar sessão real e concorrência; verificar paridade por operação, RLS,
Storage e Realtime; medir EXPLAIN/p95 com cardinalidade representativa; instalar
por migration incremental aprovada e migrar um domínio de cada vez com uma única
autoridade efectiva. Não há alegação de PASS global nem de produção pronta.

DDL não aplicado: implementar a base não constitui autorização de produção.
