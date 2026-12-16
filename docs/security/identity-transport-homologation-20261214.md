# KLASSE ID — homologação de autorização efectiva
14/12/2026 · PR #691 · **NO-GO**.

## Evidência recolhida

Read-only, catálogo de produção (public, storage, realtime e schemas privados relevantes):

| Objectos | Total | Referência directa a vínculo | Perfil/claims | Helper legado | Referência lexical a docência |
| --- | ---: | ---: | ---: | ---: | ---: |
| Políticas | 1489 | 52 | 24 | 162 | 34 |
| Rotinas | 1461 | 147 | 131 | 164 | 162 |
| Views / MVs | 174 | 36 | 5 | 5 | 12 |

As categorias sobrepõem-se; referências textuais não provam bypass nem segurança. Há 42 rotinas com nomes associados a professor/teacher/lesson plan, acessíveis a authenticated, incluindo operações administrativas que não devem perder autoridade. Na busca de código, 18 ficheiros com createSignedUrl e quatro consumidores de postgres_changes. O inventário não é uma prova de exaustividade (pesquisa lexical e dependências indirectas). O catálogo reporta oito tabelas em supabase_realtime. Dos onze buckets, oito privados e três públicos. Formação e branding não foram alterados.

## Falha real encontrada no contrato de notas

O escritor classe-professor `klasse_professor_grade_save_v1` revalidava a relação académica mas podia devolver o resultado idempotente antes do escritor canónico; o ramo administrativo de `lancar_notas_batch` também não constitui uma prova de autorização docente. `update_teacher_self_contact_atomic` verificava directamente o vínculo e o registo docente.

Novo candidato `identity_teaching_write_fence.sql`: acrescenta uma verificação da função antes da escrita ou devolução idempotente, preserva o writer e a autoridade administrativa, usa o lock partilhado de escola apenas em modo enforced, em coordenação com a revogação exclusiva. Sem alteração histórica ou dados. Instalação conjunta dos nove candidatos em homologação, transacção com ROLLBACK: 2 escritores adaptados, EXECUTE do helper privado para authenticated=false, escolas enforced=0. Segunda consulta confirmou schema ausente e 0 alterações persistidas. Isto é validação estrutural; concorrência efectiva e rotas reais ainda requerem testes.

## Transporte real descartável

Workflow `identity-transport-http.yml` instala os candidatos incrementais numa stack descartável (PostgreSQL 17, GoTrue, PostgREST, Storage e Realtime), com fixture de forma reduzida. `identity_transport_http.mjs` cria identidades sintéticas, obtém JWTs reais e usa Storage HTTP e WebSocket, sem mock de sessão.

- Professor, Secretaria+Professor, operador delegado, utilizador de controlo e outra escola.
- Decisão real do helper e da RPC usada por authz/portalAccess, REST, download autenticado e criação de novas assinaturas antes/depois.
- Mesmos WebSockets e JWTs; entrega positiva antes e depois para controlos, não-entrega de aula após suspensão de docente único; reactivação explícita.
- A Secretaria deve continuar a receber os dados administrativos permitidos. Não tratar o acesso administrativo legítimo como bypass docente.
- URL assinada nativa emitida antes da suspensão: a expectativa documentada é continuar válida até expirar; o teste deve registar essa limitação. A fixture de bucket docente é sintética; não certifica todos os buckets de produção.

CI iniciado, resultados finais não confirmados. Homologação hosted não contém o Identity Core instalado; não confundir a instalação rollback com um fluxo real já publicado.

## Bloqueios obrigatórios para rollout

1. Completar matriz por capacidade e consumidor (RPC, REST, views/MVs, Workers/service-role e rotas de UI), testes positivos e negativos, preservar escopos de turmas, aluno/encarregado, outras escolas e funções administrativas. Verificar o novo lock e concorrência real com escritores em voo.
2. Realtime: avaliar INSERT/UPDATE de todas as oito tabelas publicadas. Broadcast/Presence guardam autorização em cache na ligação, e DELETE Postgres Changes não aplica RLS à linha removida. Não emitir dados sensíveis em canais com autorização cacheada nem depender do frontend para revogar; verificar configurações/consumidores e excluir dados indevidos na origem. Notificações pessoais não têm classificação de função confiável; não cortar todas as notificações de uma conta composta.
3. Storage: URL assinada é bearer, não reconsulta a autorização na utilização. Para documentos com revogação imediata, usar endpoint autenticado de download que revalide objecto, função e escola em cada pedido, sem redirect para URL bearer, sem cache partilhada; impedir também a assinatura directa via Storage, incluindo rotas server-side. Preservar fluxos públicos de candidatura autorizados por contrato próprio. URLs previamente emitidas exigem expiração ou uma estratégia específica de invalidação; não rodar chaves globais nem apagar ficheiros para simular segurança. Conteúdo já descarregado não é revogável.
4. CI integral e browser real, sem publicação, sem activar enforced, sem replay histórico.

Referências oficiais: https://supabase.com/docs/guides/realtime/authorization ; https://supabase.com/docs/guides/realtime/postgres-changes ; https://supabase.com/docs/guides/storage/security/access-control ; https://supabase.com/docs/guides/storage/security/signing-keys .

## Candidate: revocable school documents

Protected buckets: pautas_oficiais_fechadas, pautas_zip, fichas-inscricao and candidaturas.
The application returns local authenticated locators, streams canonical batch downloads
and rechecks the current JWT via Storage RLS. The public admission upload no longer
returns a signed URL; the old public signing endpoint returns 410. The upload UI
already displayed only upload status. A restrictive SELECT policy denies both
object.sign and object.sign_many for authenticated users; anonymous reads of these
buckets are denied. Service-role credentials bypass RLS by design; known application
signing consumers are removed and the remaining separate billing/CRM/fiscal consumers
are explicitly inventoried in tests. No key rotation or deletion of real files.

The disposable transport test now covers the actual four bucket names with synthetic
objects, including single/bulk signing denial, cross-school denial and preservation
of the Secretary's role after teacher suspension. This reduced fixture does not certify
the hosted school's complete policy catalog. Previously issued native URLs can still
be used until expiry (not retroactively revoked). Hosted JWT tests, browser rendering,
and rollout safety remain explicit gates before production. Do not activate enforcement
or replay historical migrations.
