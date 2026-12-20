# Super Admin — cobertura de relatórios e backlog

Data: 2026-12-20. Base: revisão estática do contrato klasse_admin_school_observability_v1. Implementação não equivale a homologação.

## Cobertura existente
- Summary: indicadores agregados da escola, com freshness de read models agendados; validar completude e actualização.
- Presence: janela de cinco minutos; `count` representa itens retornados, `total_count` o total efectivo e `has_more` indica truncagem. Presença não equivale a login.
- Access: histórico de logins paginado, contagem de logins e page views, último login. Não oferece histórico detalhado de page views.
- Activity: feed paginado de eventos curados; não é inventário exaustivo de operações.
- Users, Errors, Modules e Adoption: implementados no contrato (secções `users`, `errors`, `modules`, `adoption`) com intervalo explícito `Africa/Luanda` e [início, fim); execução local em PG14 descartável e aplicação no projecto de homologação, sem homologação autenticada nem integração frontend.
- Autorização global e testes SQL escritos; execução, isolamento e performance ainda por homologar.

## P0 — antes de fechar backend
| Relatório | Critério de aceitação |
|---|---|
| Actividade por utilizador | Nome, papel, última actividade, contagens por operação e período; separar actores automáticos e desconhecidos. |
| Erros operacionais | Agrupar por rota normalizada, status e período; contagem e última ocorrência; não expor tokens, payloads ou PII. Verificar fonte e cobertura da telemetria. |
| Actividade por módulo | Notas, frequências, pagamentos, matrículas, documentos, horários e atribuições conforme fontes verificadas; distinguir eventos, operações e registos criados/actualizados; não contar batch e eventos filhos como a mesma métrica. |
| Adopção por funcionário | Cruzar membros elegíveis da escola com evidência de acesso; distinguir nunca observado, inactivo e activo; não afirmar nunca acedeu quando histórico incompleto. |

## P1
- Evolução diária da utilização e produtividade por funcionário (volume operacional, não avaliação de desempenho).
- Saúde operacional: latência, timeouts, falhas e operações bloqueadas, quando telemetria atribuível à escola existir.
- Entrega de credenciais: falhas, estado de entrega e reenvio; não expor credenciais ou tokens.
- Histórico detalhado de visualizações de páginas, sujeito a retenção e minimização.

## P2
- Comparação de adopção entre escolas, com denominadores e períodos equivalentes.

## Contratos transversais
- Suportar hoje, ontem e intervalo explícito, usando Africa/Luanda e limites [início, fim); preservar compatibilidade dos períodos móveis 1/7/30 dias.
- Limitar intervalos e paginação; cursor estável por timestamp e ID; validar pares de cursor. Separar total de presença de quantidade retornada.
- Reutilizar fontes canónicas; verificar índices e EXPLAIN em volume representativo. Sem Realtime global, replay histórico ou duplicação de fontes.
- Preservar RLS, sessão activa e autorização global; schema privado fora dos schemas expostos pela Data API; sem service_role no cliente.
- Identificar freshness, retenção, cobertura e ausência de dados; não transformar ausência de telemetria em zero confirmado.
- Homologar sessões reais de Super Admin e perfis escolares, isolamento entre escolas, limites de datas, paginação, contagens e performance. Testes sem fixture válida não comprovam autorização positiva.

## Estado P0 — implementado e remediado semanticamente (não homologado)
- Migrações (versões renomeadas para eliminar colisões de ledger; conteúdo inicial preservado):
  - `supabase/migrations/20280325000002_super_admin_school_observability_v1.sql` — contrato base.
  - `supabase/migrations/20280325000003_super_admin_school_observability_p0_reports.sql` — relatórios P0 (commit original `d8214dd55`).
  - `supabase/migrations/20280325000004_super_admin_school_observability_p0_semantics.sql` — remediação semântica P0/P1 após auditoria externa.
- `users`: separa `event_count`/`event_types` (feed curado, pode deduplicar) de `operation_count`/`operations` (acções de negócio canónicas em `audit_logs`) e de `record_count` (registos individuais declarados no payload; fallback feed; nulo se a fonte não declarar). Logins e page views validados; buckets automático/desconhecido; cursor `(at, id)`.
- `presence`: `total_count` e `has_more` separados de `count`/`items` limitados.
- `errors`: grupos por rota normalizada da allowlist e status a partir de `audit_logs` (`server_operation`/`http_404`); cobertura parcial explícita com domínios não instrumentados; incluir 403, 5xx, timeouts, RPC, notificações, secretaria, pedagogia e financeiro exige instrumentação fora do SQL actual.
- `modules`: sete módulos fixos (`notas` e `frequencias` separados), com `events`, `operations`, `records_created`, `records_updated`, `unique_entities`, `actors`, `last_activity_at`, `semantics` e `coverage`. Notas individuais criadas/actualizadas e frequências usam contagens declaradas em `audit_logs`; fontes sem contagem devolvem `null`. `unique_entities`/`actors` de notas e frequências usam uniões distintas reais entre feed/`audit_logs`/`notas`. `FREQUENCIA_UPSERT_BATCH` passa a ser ingerido no feed para eventos futuros (sem replay histórico).
- Ingestão: payload é limitado por `klasse_super_admin_private.bounded_activity_payload` (JSONB válido, máximo 2000 bytes, preserva IDs/contadores e metadados de truncagem), sem corte textual inseguro; ACL privada revogada a `PUBLIC`/`anon`/`authenticated`.
- `adoption`: catálogo canónico de papéis staff alinhado com `PAPEIS_ESCOLA_VALIDOS` (subconjunto staff) + `admin_secretario` e filtrado por `tenant_type`; perfil activo; exclui `aluno`, `formando`, encarregados, papéis desconhecidos e vínculos com tenant divergente; estados `active`/`inactive`/`never_observed`; histórico limitado a 30 dias antes de `v_since` até `v_until` (actividade futura ignorada); metadados `eligibility` e cobertura declarados. `escola_users` não representa revogações históricas.
- Validação: cursores rejeitados em `summary`/`presence`/`modules`; par `(p_cursor_at,p_cursor_id)` obrigatório nas secções paginadas; formato validado por secção; datas futuras rejeitadas (`from > hoje` ou `to > hoje+1` em `Africa/Luanda`).
- Testes: `super_admin_school_observability_v1.sql`, `super_admin_school_observability_p0_fixture.sql` e `super_admin_school_observability_p0_assert.sql` actualizados; asserções passaram em PostgreSQL 14 descartável local, incluindo ingestão de payload grande via trigger, uniões distintas, janela histórica retrospectiva e reconciliação `tenant_type`. `node scripts/ci/check-supabase-migration-ledger.mjs` passou com 1134 versões únicas.
- Aplicação em homologação (`klasse-homologacao`) por psql: base/relatórios P0 e remediação semântica reaplicada; funções/ACL confirmadas (`authenticated` executa, `anon` não; helpers privadas sem execução pública). Produção não foi alterada.
- Pendências conhecidas: `OBS-03` (telemetria de erros), `OBS-06` (sessão autenticada real), `OBS-07` (benchmark/EXPLAIN representativo), `OBS-09` (consistência temporal de paginação sob escrita concorrente) e `OBS-10` (alterações/remoções de atribuições sem fonte persistida). Sem replay histórico.

## Gate de entrega
Backend P0 implementado, remediado e testado localmente; falta CI PG17 verde, teste com sessão autenticada real em homologação, benchmark representativo e integração frontend antes de considerar entrega completa. `OBS-03`, `OBS-06`, `OBS-07` e `OBS-10` exigem trabalho/instrumentação adicional; P1/P2 restantes permanecem backlog.

## Remediação P0 — hardening (2026-12-20)

- Migração `20280325000005_super_admin_school_observability_p0_hardening.sql`: redefine `school_observability_v1` sem alterar a `20280325000004` já aplicada em homologação. Contadores JSON aceitam no máximo 9 dígitos antes do cast; termos somados em `bigint`; somas limitadas ao intervalo de `integer`.
- Rótulo de `never_observed`: «Sem actividade observada na janela histórica; não prova que o membro nunca acedeu». A chave `never_observed` mantém-se.
- Sincronização de papéis: `apps/web/tests/unit/school-observability-role-catalog.spec.ts` valida que o catálogo SQL é subconjunto de `PAPEIS_ESCOLA_VALIDOS`, com `admin_secretario` como alias documentado.
- Verificação: ambas as migrações aplicam-se sem erro num PostgreSQL 16 temporário (apenas com schemas e roles mínimos). Não foram executados os testes SQL de asserção nem o CI PG17.
- Pendente: paginação com referência temporal fixa (P1), ledger de migrações nos ambientes existentes, benchmark com volume representativo e sessões autenticadas reais.
