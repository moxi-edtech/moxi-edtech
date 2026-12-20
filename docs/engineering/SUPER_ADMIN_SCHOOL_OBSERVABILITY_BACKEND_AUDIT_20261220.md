# Auditoria backend — Observabilidade por escola no Super Admin

**Data:** 2026-12-20  
**Branch:** `feat/super-admin-school-observability`  
**Base auditada:** `main@10145c53b42d32c093ddf9cdcaa844073dae5478`  
**Supabase verificado:** produção `wjtifcpxxxotsbmvbgoq` (PostgreSQL 17)  
**Escopo:** presença, acessos, auditoria, adopção, performance, segurança, contratos e integração com o monitor de escolas.

## 1. Veredito executivo

O KLASSE **já possui as fontes necessárias** para construir a observabilidade por escola sem outro sistema de auditoria:

- heartbeat em `klasse_presence_private.user_presence`;
- logins e eventos em `public.audit_logs`;
- projecção operacional em `public.admin_activity_events`;
- MVs `internal.mv_super_admin_audit_metrics` e `internal.mv_super_admin_escola_metrics`;
- relatório global `public.klasse_command_center_report`;
- monitor em `/super-admin/escolas/[id]`.

A frente, porém, **não está pronta para homologação**. O monitor actual mistura conceitos diferentes e produz falsos estados:

1. a aba de actividade lê `audit_logs` directamente, mas o Super Admin não recebe linhas cross-tenant pela RLS;
2. “acessos em 24h” conta todos os eventos de auditoria, não logins nem visitas;
3. ausência de dados vira “último acesso agora” e latência indisponível vira `0ms`;
4. a MV de métricas escolares está populada, mas o cron instalado está inactivo;
5. a escrita directa de `audit_logs` por utilizador autenticado permite forjar eventos não-CRM, portanto métricas de adopção não podem confiar em qualquer linha sem proveniência;
6. o feed operacional cobre apenas uma projecção curada, não todo o histórico.

**Decisão arquitectural mantida:** evoluir os contratos existentes; sem nova tabela de eventos, sem nova subscrição Realtime, sem replay histórico e sem service role em endpoint humano.

## 2. Evidência de produção

Consulta read-only executada em 2026-12-20:

| Evidência | Resultado |
|---|---:|
| `audit_logs` nas últimas 24h | 4.787 |
| `audit_logs` nos últimos 30 dias | 31.403 |
| acções distintas em 30 dias | 103 |
| linhas 30d sem actor | 6.654 |
| linhas 30d sem escola | 1.240 |
| `admin_activity_events` em 30 dias | 1.164 |
| tipos distintos no feed curado | 13 |
| linhas de presença | 45 |
| presença sinalizada em 5 min | 1 |
| presença sinalizada em 24h | 15 |
| eventos `LOGIN` em 30 dias | 257 |

Teste negativo com sessão global real, dentro de transacção revertida:

| Leitor para a escola Zinga | Linhas visíveis |
|---|---:|
| `audit_logs` directo | 0 |
| `admin_activity_events` directo | 0 |
| `vw_admin_activity_feed_enriched` | 0 |
| `vw_super_admin_audit_metrics` | 1 |
| `vw_super_admin_escola_metrics` | 1 |

Isso comprova que o leitor actual da aba “Actividade” não funciona como leitor cross-tenant. As MVs funcionam porque os wrappers aplicam o guard global sobre relações internas; o feed `security_invoker` continua sujeito à RLS da tabela base.

## 3. Inventário canónico

| Frente | Fonte existente | Estado | Uso correcto |
|---|---|---|---|
| Presença | `klasse_presence_private.user_presence` + `klasse_touch_presence()` | instalada | sinal actual, janela de 5 min; não é sessão online |
| Activos globais | `klasse_admin_active_users()` | funcional | lista global, máximo 50, refresh manual |
| Sessão | `auth.sessions` / guarda `klasse_auth_session_live()` | existente | revogação e validade; não usar existência da linha como “online” |
| Login | `audit_logs.action='login'` / `acao='LOGIN'` | disponível desde 09/12 | histórico de autenticações confirmadas |
| Visitas | `audit_logs.command_center_source='portal_report'` + `PAGE_VIEW` | disponível | utilização por portal/módulo, com dedupe de 5 min |
| Auditoria bruta | `audit_logs` | ampla, heterogénea | fonte histórica; nunca expor `details/before/after` crus |
| Feed operacional | `admin_activity_events` + view enriquecida | curado | eventos operacionais seleccionados, não auditoria total |
| Recibos do feed | `admin_activity_event_receipts` | instalado | estado por utilizador do feed escolar |
| Saúde agregada | `vw_super_admin_*_metrics` | parcial | contagens e resumo; sem latência por escola |
| Relatório global | `klasse_command_center_report` | instalado | billing, academic, usage e infra globais |
| Monitor escolar | `useEscolaMonitorData` | incompleto | ponto de integração a substituir por contrato server-side |

## 4. Findings

```
FINDING
  id:            OBS-AUTH-001-5cbb07f3
  regra:         OBS-AUTH-001
  severidade:    HIGH
  status:        FAIL
  ficheiro:      apps/web/src/app/super-admin/escolas/[id]/hooks.ts
  linha:         162
  evidencia:     const { data: auditLogs } = await supabase.from('audit_logs').select('*').eq('escola_id', id)
  impacto:       uma sessão Super Admin válida recebe zero linhas cross-tenant e a aba de actividade aparenta ausência de uso.
  recomendacao:  substituir a leitura directa por RPC global canónica com projecção allowlist e cursor.
  bloqueante:    true
  excecao:       null
```

```
FINDING
  id:            OBS-DATA-001-5cbb07f3
  regra:         OBS-DATA-001
  severidade:    HIGH
  status:        FAIL
  ficheiro:      apps/web/src/app/super-admin/escolas/[id]/hooks.ts
  linha:         150-153
  evidencia:     ultimo_acesso: auditMetrics?.ultimo_acesso || new Date().toISOString(),
  impacto:       uma escola sem dados é apresentada como tendo acedido e sincronizado agora.
  recomendacao:  preservar null e apresentar explicitamente “sem dados” ou “indisponível”.
  bloqueante:    true
  excecao:       null
```

```
FINDING
  id:            OBS-METRIC-001-78125de4
  regra:         OBS-METRIC-001
  severidade:    HIGH
  status:        FAIL
  ficheiro:      supabase/migrations/20260202000000_klasse_p0_compliance_fixes.sql
  linha:         305-309
  evidencia:     COUNT(*) FILTER (WHERE al.created_at >= now() - interval '24 hours') AS accessos_24h,
  impacto:       qualquer escrita de auditoria é contabilizada como acesso, inflacionando a utilização da escola.
  recomendacao:  separar login, visita validada e operação de negócio em métricas distintas.
  bloqueante:    true
  excecao:       null
```

```
FINDING
  id:            OBS-AUDIT-001-af87144b
  regra:         OBS-AUDIT-001
  severidade:    HIGH
  status:        FAIL
  ficheiro:      supabase/migrations_archive/migrations/20251218004525_final_rls_policy_cleanup.sql
  linha:         56-57
  evidencia:     CREATE POLICY "audit_logs_insert_v3" ... WITH CHECK ((select auth.uid()) IS NOT NULL);
  impacto:       um utilizador autenticado pode inserir eventos não-CRM com escola, actor e acção arbitrários, contaminando adopção e histórico.
  recomendacao:  migrar escritores humanos para contratos controlados e revogar INSERT directo após matriz de compatibilidade.
  bloqueante:    true
  excecao:       null
```

```
FINDING
  id:            OBS-STATE-001-5fabf6a1
  regra:         OBS-STATE-001
  severidade:    MEDIUM
  status:        FAIL
  ficheiro:      apps/web/src/components/super-admin/escola-monitor/EscolaMonitor.tsx
  linha:         579-580
  evidencia:     main={`${performance.latencia_media || 0}ms`}
  impacto:       latência não medida aparece como 0ms, prometendo uma performance inexistente.
  recomendacao:  renderizar “indisponível” até existir telemetria real atribuível à escola.
  bloqueante:    true
  excecao:       null
```

```
FINDING
  id:            OBS-SESSION-001-d32af63f
  regra:         OBS-SESSION-001
  severidade:    MEDIUM
  status:        WARN
  ficheiro:      supabase/migrations/20271205090100_super_admin_user_presence.sql
  linha:         69-73
  evidencia:     IF v_uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles ... role::text IN (...))
  impacto:       o RPC privilegiado valida perfil global activo, mas não comprova explicitamente a sessão canónica não revogada.
  recomendacao:  incluir a guarda canónica de sessão viva no contrato escolar e testar revogação.
  bloqueante:    false
  excecao:       null
```

## 5. Lacunas por frente

### Presença

- O heartbeat é barato: uma linha por utilizador e update limitado a cada 2 minutos.
- A janela de 5 minutos é uma aproximação correcta, já descrita na UI.
- O RPC actual não aceita `escola_id`; filtra escola apenas por `coalesce(profiles.current_escola_id, profiles.escola_id)`.
- Para utilizadores multi-escola, o contexto corrente pode divergir do vínculo institucional. O leitor escolar deve resolver a escola pelo vínculo canónico e preservar o contexto activo, sem adivinhar.
- Não adicionar Realtime. Refresh manual e, se necessário, refresh visível a cada 60 s são suficientes.

### Acessos

- Há eventos `LOGIN` com actor e escola, gerados pelo job de autenticação.
- `auth.users.last_sign_in_at` serve como último login global da conta, mas não substitui o histórico por escola.
- `PAGE_VIEW` com `command_center_source='portal_report'` é a fonte validada de utilização de módulos.
- Login, presença e page view devem ser cards separados; nenhum deles significa “utilizador ainda conectado”.

### Auditoria

- `audit_logs` possui 103 acções distintas em 30 dias; o feed curado possui apenas 13 tipos.
- `admin_activity_events` é adequado para feed operacional, mas não para “tudo o que o utilizador fez”.
- O monitor actual usa `select('*')` e encaminha `details/meta` à UI. Corrigir a autorização sem reduzir a projecção exporia PII e payloads internos.
- A resposta escolar deve permitir apenas: id, instante, actor, papel, família, acção normalizada, entidade, resumo seguro e deep-link permitido.
- `before`, `after`, IP, user-agent e payload bruto ficam fora do contrato inicial.

### Adopção

O backend permite calcular sem novas escritas:

| Métrica | Numerador | Denominador / fonte |
|---|---|---|
| professores com login | actores `LOGIN` do papel professor | professores/vínculos activos |
| professores activos | actor com `PAGE_VIEW` validado ou operação académica | professores/vínculos activos |
| professores que lançaram notas | actores `NOTA_LANCADA_BATCH` | professores com atribuição activa |
| utilização por módulo | `PAGE_VIEW` validado agrupado por portal/entity | período seleccionado |
| turmas com actividade de notas | avaliações/turmas referidas pelo evento | turmas/atribuições activas |

Regras:

- período explícito: 1, 7 ou 30 dias;
- ano lectivo explícito para métricas académicas;
- professor “sem lançamento” não equivale a incumprimento sem validar atribuição, avaliação e janela aberta;
- eventos sem actor não entram em adopção individual;
- linhas sem proveniência controlada são “sinal”, não prova.

### Performance

Medição em produção:

| Consulta | Plano/resultado |
|---|---|
| últimas 10 actividades da escola | índice `idx_audit_logs_escola_lookup`; 0,208 ms |
| últimos 50 logins da escola | mesmo índice, 5.568 linhas filtradas; 14,307 ms |
| presença da escola | 0,111 ms com 45 linhas de presença |

Conclusões:

- a consulta recente já está saudável;
- o histórico de login ainda é aceitável no volume actual, mas não escala linearmente;
- antes de adicionar índice, implementar o contrato e medir carga representativa;
- candidato após benchmark: índice parcial determinístico para escola + instante + id, restrito a `LOGIN`;
- paginação deve ser keyset `(created_at,id)`, não offset alto;
- limite máximo: 50 linhas por página;
- não calcular agregações pesadas no browser.

MVs:

- `mv_super_admin_audit_metrics`: populada, índice único, cron 193 activo a cada 6h; últimas cinco execuções passaram;
- `mv_super_admin_escola_metrics`: populada e indexada, mas cron 166 está **inactivo** e sem execuções recentes;
- a segunda MV não deve ser declarada fresca até reactivar ou consolidar o refresh conforme a política de I/O.

### Segurança

Autoridade recomendada:

1. wrapper público `SECURITY INVOKER`;
2. função privada `SECURITY DEFINER` com `search_path=''`;
3. `auth.uid()` obrigatório;
4. perfil global activo;
5. `klasse_auth_session_live()`;
6. `p_escola_id` existente e activo;
7. projecção allowlist;
8. `REVOKE ALL FROM PUBLIC, anon`; `GRANT EXECUTE TO authenticated`;
9. sem `service_role` na rota humana;
10. testes negativos para papel comum, escola alheia, sessão revogada e perfil eliminado.

Não ampliar a RLS de `audit_logs` para Super Admin como solução rápida. Isso abriria o payload bruto inteiro e manteria o problema de integridade da escrita.

## 6. Contrato proposto

Evoluir a infraestrutura existente com um único contrato escolar versionado:

```sql
klasse_admin_school_observability_v1(
  p_escola_id uuid,
  p_section text,       -- summary | presence | access | activity | adoption
  p_days integer,       -- 1 | 7 | 30
  p_limit integer,      -- 1..50
  p_cursor_at timestamptz,
  p_cursor_id bigint,
  p_actor_id uuid
) returns jsonb
```

Semântica:

- `summary`: dados das MVs com `as_of`, `freshness` e null real;
- `presence`: heartbeat escolar, janela e instante de referência;
- `access`: login e visitas validadas;
- `activity`: timeline allowlist, com cursor;
- `adoption`: agregados por período/ano lectivo, sem payload individual desnecessário.

A função pode reutilizar a validação de `klasse_command_center_report`, mas deve acrescentar sessão viva, escola explícita e resposta escolar. Não duplicar o relatório global nem criar nova fonte de verdade.

## 7. Integração no monitor

Substituir, em `useEscolaMonitorData`:

- leitura directa de `audit_logs`;
- fallbacks com `new Date()`;
- `select('*')`;
- seis consultas independentes que não distinguem erro de zero.

Fluxo desejado:

1. carregar `summary`;
2. tabs carregam secções sob demanda;
3. “Actualizar” invalida apenas a secção aberta;
4. “Carregar mais actividades” usa cursor real — o botão actual na linha 703 não tem handler;
5. erros preservam o último snapshot e mostram “dados indisponíveis”;
6. timestamps exibem `as_of` e idade da fonte.

## 8. Backlog priorizado

| Prioridade | ID | Entrega | Gate |
|---|---|---|---|
| P0 | OBS-01 | contrato RPC escolar com sessão viva, papel global e projecção allowlist | matriz negativa PG17 |
| P0 | OBS-02 | trocar actividade directa pelo RPC; remover `select('*')` | Super Admin vê escola; papel comum recebe 42501 |
| P0 | OBS-03 | corrigir semântica: login, visita, evento e presença separados | testes de contrato |
| P0 | OBS-04 | eliminar timestamps/0ms fabricados | zero ≠ indisponível |
| P0 | OBS-05 | plano de corte do INSERT directo em `audit_logs` | inventário de escritores + compatibilidade |
| P1 | OBS-06 | adopção docente por período e ano lectivo | atribuição obrigatória no denominador |
| P1 | OBS-07 | reactivar/consolidar refresh da MV escolar | 5 execuções consecutivas verdes |
| P1 | OBS-08 | cursor na timeline e botão “Carregar mais” efectivo | sem duplicação/omissão entre páginas |
| P1 | OBS-09 | benchmark de login e índice parcial somente se ganho comprovado | PG17 + volume representativo |
| P2 | OBS-10 | telemetria de latência por escola | correlação real; nunca inferida de audit log |
| P2 | OBS-11 | retenção e classificação de payloads de auditoria | revisão de privacidade |

## 9. Critérios de aceitação

### Autorização

- sessão Super Admin válida lê exactamente a escola pedida;
- director, professor, aluno e admin escolar recebem `42501`;
- sessão revogada recebe `42501`;
- perfil global eliminado ou rebaixado recebe `42501`;
- nenhuma consulta sem `p_escola_id` devolve dados escolares;
- nenhum payload cru cruza tenant.

### Exactidão

- sem heartbeat = “ninguém sinalizado”, não “offline confirmado”;
- sem login = null, não agora;
- sem latência = indisponível, não 0ms;
- `accessos` não conta operações de negócio;
- adopção exclui eventos sem actor e explicita a janela;
- `as_of` e freshness acompanham cada agregado.

### Performance

- p95 do summary < 300 ms no PG17 descartável;
- p95 de uma página de actividade < 250 ms com volume representativo;
- máximo 50 itens;
- keyset estável por `created_at,id`;
- zero novas subscrições Realtime;
- zero polling em background com tab invisível;
- nenhum índice entra sem `EXPLAIN ANALYZE` antes/depois.

### Cobertura

- login, page view, lançamento de notas e evento operacional têm fixtures;
- escola sem dados;
- escola com mais de 50 eventos;
- dois eventos no mesmo timestamp;
- actor removido;
- multi-escola com contexto corrente diferente;
- refresh da MV atrasado;
- falha parcial de uma secção sem apagar snapshot válido.

## 10. Rollout

1. **04-A — autorização:** RPC + matriz negativa + sessão revogada.
2. **04-B — exactidão:** semântica das métricas e fixtures de zero/indisponível.
3. **04-C — concorrência/paginação:** cursor determinístico e leituras concorrentes.
4. **04-D — performance:** benchmark realista, decisão de índice.
5. **04-E — UI:** ligar o monitor sem Realtime adicional.
6. **04-F — produção:** deploy, homologação autenticada e cinco janelas de refresh.

Sem replay histórico. Eventos antigos sem proveniência continuam marcados como não certificados. A PR deve permanecer Draft até 04-A, 04-B e homologação autenticada.


## 11. Bloco 04-A — estado da implementação

**Candidato gravado na branch; não aplicado em produção.**

Artefactos:

- `supabase/migrations/20280325000002_super_admin_school_observability_v1.sql` (versão renomeada posteriormente para eliminar colisão de ledger; conteúdo preservado)
- `supabase/ops/tests/super_admin_school_observability_v1.sql`

O contrato `public.klasse_admin_school_observability_v1`:

- exige perfil global activo;
- exige `klasse_auth_session_live()`;
- exige escola activa explícita;
- limita secções a `summary`, `presence`, `access` e `activity`;
- limita período a 1/7/30 dias e página a 50;
- devolve projecção allowlist, sem configurações escolares ou payload bruto;
- usa `admin_activity_events` como feed curado;
- mantém `audit_logs` fora da leitura directa do browser;
- revoga execução para `anon` e concede apenas a `authenticated`.

A matriz negativa cobre:

- anon sem execução;
- identidade autenticada sem perfil/sessão válida;
- secção inválida;
- resumo global com escola explícita;
- ausência de exposição de `settings`.

**Gate 04-A: PENDENTE**, porque o teste ainda precisa passar no CI PG17 e com uma sessão autenticada real. Não houve DDL nem alteração de dados em produção. Os blocos 04-B (exactidão), 04-C (concorrência) e benchmark continuam pendentes.


**Validação executada:** migration + teste foram carregados numa transacção revertida no projecto de homologação PG17; parser, ACL e blocos PL/pgSQL passaram. Isso não substitui CI nem homologação com sessão real persistente.


## 12. Bloco P0 — relatórios escolares (commit `d8214dd55`)

**Implementado no branch, validado localmente e aplicado em homologação; não aplicado em produção.**

Artefactos:

- `supabase/migrations/20280325000003_super_admin_school_observability_p0_reports.sql` (versão renomeada posteriormente; conteúdo do commit `d8214dd55`)
- `supabase/ops/tests/super_admin_school_observability_v1.sql`
- `supabase/ops/tests/super_admin_school_observability_p0_fixture.sql`
- `supabase/ops/tests/super_admin_school_observability_p0_assert.sql`

O contrato passa a aceitar `p_from_date`/`p_to_date`, com intervalo explícito `Africa/Luanda` `[início, fim)`, máximo de 31 dias, mantendo os períodos móveis 1/7/30 dias. Novas secções:

- `users`: operações de `admin_activity_events` e acessos validados (`LOGIN` e `PAGE_VIEW` de `portal_report`), com buckets automático/desconhecido e paginação keyset.
- `errors`: 404 operacionais de `audit_logs` (`server_operation`, `http_404`) agrupados por rota da allowlist e status; cobertura parcial explícita; 5xx/timeouts não persistidos continuam excluídos; rotas fora da allowlist não são expostas.
- `modules`: notas, pagamentos, matrículas, documentos, horários e atribuições, distinguindo eventos, operações e entidades únicas; `atribuicoes.events` é nulo por ausência de fonte de eventos.
- `adoption`: membros de `escola_users` com papel diferente de aluno e perfil activo; estados `active`, `inactive` e `never_observed`, com histórico parcial declarado.

**Evidência:** fixture + migração + asserções executadas em PostgreSQL 14 descartável local com resultado positivo, incluindo isolamento entre escolas, paginação, cursores inválidos, intervalos inválidos, exclusão de alunos e negação a utilizador não global e sessão revogada. Aplicadas inicialmente em homologação (`klasse-homologacao`) por psql (não existiam nesse projecto) e verificada ACL (`authenticated` executa, `anon` não). As versões iniciais `20280126000400`/`20280126000500` colidiam com migrações já existentes no repositório; foram renomeadas para `20280325000002`/`20280325000003` e o guard de nomes passou com 1134 versões únicas. Produção não foi alterada.

**Limitações superadas parcialmente pela secção 13:** separação notas/frequências, contagens individuais, total de presença, elegibilidade staff e validação de cursores/datas foram corrigidas na migração semântica. Permanecem pendentes CI PG17, sessão autenticada real, benchmark, integração frontend e cobertura de erros/atribuições.

## 13. Remediação semântica P0/P1 — auditoria externa

**Implementada no branch, validada localmente (PG14) e aplicada em homologação; não aplicada em produção.**

Artefacto: `supabase/migrations/20280325000004_super_admin_school_observability_p0_semantics.sql`.

Alterações:
- `OBS-01`/`OBS-02`: `modules` passa a sete linhas com `notas` e `frequencias` separadas; `records_created`/`records_updated` usam `inserted_count`/`updated_count` de `audit_logs` (nulo quando a fonte não declara contagem); `events` continua distinto de `operations`. `FREQUENCIA_UPSERT_BATCH` entra no allowlist de ingestão e no mapeamento académico para eventos futuros, sem replay.
- `OBS-04`: `adoption` usa allowlist explícita de papéis staff; exclui `aluno`, `formando`, encarregados e desconhecidos; expõe `eligibility`; mantém exclusão de perfis inactivos.
- `OBS-05`: `presence` devolve `total_count` e `has_more`; `count` continua limitado à página.
- `OBS-08`/`OBS-11`: cursores obrigatórios em par e rejeitados em secções não paginadas; datas futuras rejeitadas (`from > hoje` ou `to > hoje+1`, `Africa/Luanda`).
- `users`: separa eventos do feed, operações canónicas (`audit_logs`) e registos individuais declarados; `record_count` prefere `audit_logs` e usa o feed como fallback; proveniência explícita.
- `errors`: cobertura declarada por domínio (professor parcial; secretaria, pedagogia, financeiro, RPCs e notificações não instrumentados).
- `pagamentos`: junção a `mensalidades` limitada à mesma escola.

**Evidência local (PG14 descartável):** fixture + base + relatórios P0 + remediação + `p0_assert` passaram; teste adicional confirmou que inserir `FREQUENCIA_UPSERT_BATCH` via trigger gera evento académico com contagens. `node scripts/ci/check-supabase-migration-ledger.mjs`: PASS (1134 migrações, zero duplicadas).

**Aplicação em homologação:** migração semântica executada por psql (`COMMIT`); funções com 8 argumentos confirmadas, wrapper `SECURITY INVOKER`, privada `SECURITY DEFINER`, `authenticated` executa e `anon` não. Produção intacta.

**Bloqueios remanescentes:**
- `OBS-03`: sem instrumentação persistida para 403, 5xx, timeouts, RPCs, notificações, secretaria, pedagogia e financeiro; manter cobertura parcial.
- `OBS-06`: falta teste com sessão autenticada real de Super Admin em homologação.
- `OBS-07`: falta `EXPLAIN ANALYZE`/benchmark representativo; não foram criados índices/MVs sem medição.
- `OBS-09`: paginação keyset sob escrita concorrente continua sujeita a timestamps mutáveis; período móvel não é snapshot entre chamadas — clientes devem usar intervalo explícito.
- `OBS-10`: alterações/remoções de atribuições não têm fonte persistida; apenas criações em `turma_disciplinas_professores`.
- Falta CI PG17, integração frontend e refresh de MVs.

## 14. Remediação da segunda auditoria externa

**Implementada no branch, validada localmente (PG14) e reaplicada em homologação; não aplicada em produção.**

Artefacto: `supabase/migrations/20280325000004_super_admin_school_observability_p0_semantics.sql` (actualizado).

Alterações:
- Truncagem segura de payload: `ingest_admin_activity_event_from_audit()` deixa de usar `left(v_payload::text, 2000)::jsonb` e passa a chamar a função privada `klasse_super_admin_private.bounded_activity_payload(jsonb, integer)`, que devolve sempre `jsonb` válido e limitado a 2000 bytes, preservando IDs/contadores essenciais e metadados `_truncated`, `_original_bytes`, `_omitted_fields` e `_truncated_fields`. ACL revogada a `PUBLIC`, `anon` e `authenticated`.
- `modules.notas`: `unique_entities` conta a união de turmas no feed, em `audit_logs` e em `notas` (em vez de `greatest()`); `actors` conta a união de actores no feed e em `audit_logs`.
- `modules.frequencias`: `unique_entities` e `actors` contam a união de turmas/actores no feed e em `audit_logs`.
- `adoption.history`: deixa de varrer todo o histórico; usa janela de 30 dias antes de `v_since` e termina em `v_until` (actividade posterior ao período não é considerada). Cobertura declara `history_since`, `history_until` e `history_lookback_days`.
- `adoption.eligibility`: catálogo canónico de papéis staff alinhado com `PAPEIS_ESCOLA_VALIDOS` (subconjunto staff) + alias `admin_secretario`, filtrado por `tenant_type` de `escolas` e `escola_users`; metadados `tenant_reconciled`, `role_catalog_source`, `allowed_roles` e `allowed_roles_by_tenant`. A função candidata `klasse_institutional_membership_authority` não está aplicada nas migrações e governa o próprio chamador, pelo que não foi usada como catálogo de papéis.

**Evidência local (PG14 descartável):** fixture + base + relatórios P0 + remediação + `p0_assert` passaram. O teste cobre payload com mais de 2000 bytes inserido via trigger (`jsonb` válido, limitado, contadores/IDs preservados), uniões distintas de notas/frequências entre fontes, janela histórica de 30 dias, actividade futura excluída em relatório retrospectivo, reconciliação de papéis por `tenant_type`, e ACL das helpers privadas. `node scripts/ci/check-supabase-migration-ledger.mjs`: PASS (1134 migrações, zero duplicadas).

**Aplicação em homologação:** migração semântica reaplicada por psql (`COMMIT`); helpers privadas criadas com ACL restrita, ingestão contém a chamada segura e contrato mantém `authenticated` executa/`anon` não. Produção intacta.

**Bloqueios remanescentes:** mantêm-se `OBS-03`, `OBS-06`, `OBS-07`, `OBS-09`, `OBS-10`, CI PG17, integração frontend e refresh de MVs.
