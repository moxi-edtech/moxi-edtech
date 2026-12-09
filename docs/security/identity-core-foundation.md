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
O lifecycle autenticado preserva memberships geridos. O writer legado que apaga
memberships continua bloqueado para esses vínculos; não importar papéis antigos
automaticamente nem criar estado activo para todos os vínculos. O provisionamento
e o bootstrap de memberships continuam uma entrega separada.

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


## Hardening pós-auditoria de 5bbf5431

- Executor dedicado NOLOGIN/NOBYPASSRLS, não dono das tabelas, sem associação aos papéis API, grants de coluna mínimos e políticas de escrita por tenant. A leitura privada continua a derivar a identidade de auth.uid(); nenhuma tabela de negócio é escrita. Validar ACLs efectivas e privilégios do instalador hosted antes de migração.
- Suspensão/fecho revogam papéis e delegações, incluindo expirados e futuros, exigindo delegação do actor para cada papel afectado. A PK de delegações mantém a necessidade de definir renovação no futuro escritor de plataforma. Reactivação autenticada é explícita e não restaura autoridade.
- Locks por escola e memberships em ordem estável; lock das delegações, revalidação da identidade e clock_timestamp após espera. Falta integrar o protocolo com lifecycle legado, revogação Auth e domínio. Não remover FKs nem usar CASCADE. Bootstrap e instalação hosted bloqueados.
- Renovação de grant expirado marca superseded_at, preserva validade original e liga evento ao grant anterior. Idempotência inclui papel em revoke; comandos com parâmetros incompatíveis são rejeitados. Um segundo `assign` de um role ainda activo devolve `IDENTITY_ASSIGNMENT_ALREADY_ACTIVE` (22023), não a violação crua do índice parcial.
- Batch resolve membership uma vez, escopos distintos e capacidades em conjunto; preview simples usa o batch. Resposta vincula turma e td. Comparador TS recebe decisão legada real. Primeiro observador em GET curriculo/status, somente para o guard de leitura; opt-in KLASSE_IDENTITY_SHADOW_COMPARE=true, por defeito desligado, timeout 500 ms, sem alteração da decisão e sem IDs pessoais no log. Não compara RLS efectiva ou outros domínios; não activar hosted sem pré-requisitos.
- payments.validate permanece no catálogo sem atribuição predefinida até homologação da segregação transaccional. Não altera permissões em produção.
- Director Geral → Operações, Director Pedagógico → Admin. Projecção anterior reconciliada; landing protegido /direccao continua até autorização das rotas reais. Presets de apresentação legados não são grants.
- Reconciliação docente: 69 td atribuídas, 1 sem correspondência em turma_disciplinas_professores, 6 excluídas pelo predicado curricular. Não modificar dados sem identificar causas. Reconciliar #610, substituições, monodocência, ano e publicação. Pendente: matriz de negócio, integração do lifecycle estável e protocolo com o legado, auditoria operacional, aprovação do CI GoTrue/PostgREST, benchmark e RLS de domínio. Formação excluída.

### Evidência adicional do hardening

- PostgreSQL 17 local: contratos e teste com duas ligações concorrentes passaram. O contender aguardou antes da expiração da delegação e foi negado após adquirir o lock; nenhuma atribuição ou evento foi gravado. RLS do executor também exige delegação exacta, não só pertença ao tenant; testes directos negam concessão sem delegação, auto-elevação e tenant alheio.
- Workflow HTTP ampliado para instalar o candidato exclusivamente no Supabase descartável, com Auth real e fixture académica mínima. Testa delegação, batch, idempotência, suspensão local sem apagar vínculos, outra escola e sessão revogada. Ainda requer execução confirmada do CI.
- Reconciliação read-only adicional: 69 disciplinas com docente; 6 têm ano curricular diferente do ano da turma; 2 matriz inactiva, 2 currículo não publicado (categorias podem sobrepor-se), 0 sem currículo, 0 divergências curso/classe; 1 sem par na tabela de atribuição. Não há alteração de dados.

### Reconciliação adicional de instalação e escopos

- O executor restrito não recebe grants directos no schema auth: helper privado read-only actor_uid deriva auth.uid() do request. O instalador recebe SET temporário apenas para ALTER OWNER, sem INHERIT; o SET é removido antes do COMMIT. ACL de chamada é estabelecida antes de transferir ownership. O workflow HTTP anterior falhou por ausência de SET ROLE; correção validada em PG17 descartável, novo workflow HTTP ainda pendente.
- Escopo de docência verifica a mesma sessão académica, currículo publicado/activo, disciplina não nula, identidade docente não ambígua e ausência de oferta concorrente da mesma disciplina/turma. Direcção de turma exige ano activo/não arquivado e sessão compatível, conforme #610. Não introduzir autorização por espelho. Testes novos negam duplicidade de professor, disciplina concorrente, sessão divergente e ano arquivado.
- Os dois escritores de staff candidatos usam o lock por escola do Identity Core quando o schema está presente. O lifecycle legado recusa explicitamente alterar, activar ou apagar memberships geridos até existir integração definitiva. Isto é uma fence de transição, não conclusão do lifecycle multi-institucional: adaptação do provisionamento, reactivação explícita, audit retention e cutover de RLS continuam bloqueadores. Sem backfill hosted.

### Lifecycle e reactivação sem restauro de autoridade

O mesmo writer `change_authority` suporta `reactivate`; a RPC autenticada
`klasse_identity_lifecycle` limita a entrada a UUID da escola/alvo, acção,
identificador de operação e motivo. O actor vem da sessão. A API existente
`POST /api/escolas/{id}/usuarios/toggle` aceita a variante estrita:

```json
{"mode":"institutional","userId":"UUID","action":"reactivate","operationId":"UUID","reason":"Vínculo revisto pela instituição"}
```

`KLASSE_IDENTITY_LIFECYCLE=true` habilita esta variante após instalar e homologar
o candidato. O contrato antigo por email permanece apenas para vínculos legados;
o writer SQL antigo continua a recusar vínculos geridos. Não há fallback de
comando institucional para Auth admin ou para o lifecycle por email. A resposta
nova exige `authorityRestored=false`; reactivação indica reautenticação necessária.

Suspensão preserva o UUID de escola_users, revoga todas as atribuições/delegações
não revogadas (incluindo futuras/expiradas) e grava evento na mesma transacção.
Reactivação exige evento de suspensão, estado suspended, ausência de grants
residuais e delegação viva do actor para cada papel removido na suspensão.
A RLS verifica a recuperação independentemente do writer. Estado closed é terminal.
Não se desrevoga, copia, renova ou recria nenhuma atribuição/delegação. Uma nova
atribuição requer outro comando explícito. Motivo e operationId tornam as
transições auditáveis e as repetições idempotentes.

`session_valid_after` pertence ao vínculo. A decisão verifica a created_at da
sessão real em auth.sessions; claims de papel não intervêm. Uma sessão anterior
à recuperação é recusada nessa escola mesmo depois de conceder um papel novo.
Auth não é banido e as sessões não são apagadas globalmente: a outra escola
continua a funcionar. Sessão sem data verificável é recusada. A projecção legada
de papel único fica permanentemente bloqueada nesse vínculo (`legacy_blocked`),
para não reabrir acesso por escola_users.papel depois da recuperação.

Validação local: contrato PG17 de suspender → reactivar → login novo → atribuição
explícita → fecho, repetição idempotente, negação sem delegação, sessão antiga/nova,
preservação da segunda escola e grants revogados; seis testes TS de transporte e
shadow; teste concorrente de expiração preservado. GoTrue real e JWT PostgREST
passaram no commit d9a8929b. Confirmar novamente o CI do head com a fence legada.
Não se aplica SQL em produção neste incremento.

`identity_legacy_revocation.sql`, instalado depois do core, acrescenta uma fence
de negação aos helpers `user_has_role_in_school` e `has_access_to_escola_fast`.
Preserva a matriz de aliases instalada e as decisões para vínculos não geridos.
Para vínculos geridos, exige estado e sessão vivos; `legacy_blocked` impede que
papel retido ou escola sugerida em profiles restaurem acesso após recuperação.
A fence nunca converte grants novos em papéis legados. O instalador recusa
implementações inesperadas para exigir reconciliação explícita. Contratos PG17
e uma policy sintética dependente do helper cobrem suspensão e recuperação,
preservando a outra escola. O teste HTTP repete estas verificações com sessão real.
Isto cobre esses dois helpers e as policies que dependem deles; predicates directos
de papel, membership, RPCs próprios e Storage ainda exigem inventário e cutover.

O cutover das políticas de negócio/RLS/Storage/Realtime e o provisionamento
estável ainda são gates. Esta integração não certifica que políticas legadas de
todos os módulos respeitam o estado institucional; os perfis continuam sem
activação hosted até fechar esses limites. Não altera o lifecycle de Formação.

### Revisão da fence de suspensão

A policy de transição do membership agora exige revogação completa das atribuições
e delegações válidas/futuras, marcada no comando actual, e delegação ainda viva
do actor para cada papel afectado. A função privada `can_finish_suspension` é
VOLATILE para observar as revogações anteriores da mesma transacção. Mantém o
executor sem ownership das tabelas, sem acesso API directo e sem nova atribuição.

Uma regressão dirigida reproduziu, no candidato anterior, UPDATE directo pelo
executor que suspendia o membership sem revogar autoridade. Esse caminho exige
assumir o executor (indisponível a authenticated/service_role); é uma lacuna da
defesa independente RLS, não prova de exploração através da API pública. O teste
agora é negado pela policy. Outro teste nega fecho sem delegação integral mesmo
com todas as atribuições revogadas. O writer autorizado, a idempotência e o teste
concorrente de expiração continuam cobertos. Não há alteração hosted.
