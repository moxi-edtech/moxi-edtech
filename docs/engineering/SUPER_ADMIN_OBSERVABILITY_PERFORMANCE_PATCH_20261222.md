# Patch candidato — custo de observabilidade (2026-12-22)

Estado: proposta não executada; integrar na função efectiva após reconciliar #815 e main. Não editar 0002–0004 nem reaplicar histórico. Sem deploy, DDL remoto ou cache HTTP compartilhado. AGENTS.md exige no-store para rotas sem excepção; TTL HTTP compartilhado continua proibido. Cache interno de agregados é candidato condicionado à validação da infraestrutura e aprovação de excepção específica; não altera AGENTS.md globalmente.

## 1. Delta SQL: access (0004, linhas 294–325)
A função executa duas contagens separadas no mesmo intervalo. Substituir somente o início do ramo e as duas expressões de contagem pelo seguinte; preservar last_login, items, cursor, autorização, assinatura vigente e restante JSON.

```sql
IF v_section = 'access' THEN
  WITH access_counts AS (
    SELECT
      count(*) FILTER (WHERE upper(coalesce(al.action, al.acao, '')) = 'LOGIN') AS login_count,
      count(*) FILTER (WHERE al.command_center_source = 'portal_report'
                        AND al.action = 'PAGE_VIEW') AS page_view_count
    FROM public.audit_logs al
    WHERE al.escola_id = p_escola_id
      AND al.created_at >= v_since AND al.created_at < v_until
      AND (upper(coalesce(al.action, al.acao, '')) = 'LOGIN'
           OR (al.command_center_source = 'portal_report' AND al.action = 'PAGE_VIEW'))
  )
  SELECT jsonb_build_object(
    'ok', true, 'section', v_section, 'as_of', v_now, 'days', p_days, 'period', v_period,
    'login_count', (SELECT login_count FROM access_counts),
    'page_view_count', (SELECT page_view_count FROM access_counts),
    -- manter last_login e items exactamente como no contrato efectivo
```

Hipótese, não ganho comprovado: uma passagem agregada pode reduzir leituras, mas dois índices parciais selectivos podem ser melhores. Medir ambas as variantes e manter a original se perder. Não mudar last_login para a janela: é métrica histórica no contrato.

## 2. Índices candidatos (não instalar sem inventário e plano)
```sql
SELECT schemaname, tablename, indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename IN ('audit_logs','admin_activity_events','escola_users','profiles')
ORDER BY tablename,indexname;
```
Se não houver equivalentes e EXPLAIN justificar, avaliar índices não únicos:
```sql
CREATE INDEX CONCURRENTLY obs_audit_login_school_at_id_idx
ON public.audit_logs (escola_id, created_at DESC, id DESC)
WHERE upper(coalesce(action, acao, '')) = 'LOGIN';
CREATE INDEX CONCURRENTLY obs_audit_page_school_at_idx
ON public.audit_logs (escola_id, created_at)
WHERE command_center_source = 'portal_report' AND action = 'PAGE_VIEW';
CREATE INDEX CONCURRENTLY obs_activity_school_at_id_idx
ON public.admin_activity_events (escola_id, occurred_at DESC, id DESC);
```
Verificar tipos, imutabilidade da expressão, particionamento, índices inválidos/equivalentes e custo de escrita antes de gerar migration. CONCURRENTLY fora de transacção; se tabela particionada, usar estratégia própria por partição. Não criar todos por defeito.

## 3. Adoption/users/modules
Adoption (0004 linhas 824+) agrega período e histórico separadamente. Candidato: agregar por actor uma vez por fonte no intervalo [v_history_since,v_until), usando FILTER para contagens do período e max(timestamp) para histórico; juntar aos membros elegíveis depois. Preservar NULL, actores automáticos, semântica de contagens e cursor. Não aplicar cegamente: comparar planos e JSON exacto. Fixar as_of conforme contrato mais recente da #815, sem criar overload concorrente. Não prometer snapshot MVCC entre requests: eventos atrasados e alterações de membros podem mudar páginas.
Modules: carregar apenas quando seleccionado; não executar todas as secções em paralelo. Se custo persistir, avaliar agregação incremental por escola/dia reutilizando fila/read models da #797, somente após paridade; não criar nova MV global nem cron nesta passagem.

## 4. Gate executável de benchmark (homologação isolada)
Usar fixture representativa, JWT real e papel authenticated; nunca service_role para validar autorização. Comparar versão original e candidata em snapshots equivalentes. EXPLAIN (ANALYZE, BUFFERS, SETTINGS, FORMAT JSON) das queries internas extraídas com parâmetros reais; EXPLAIN da chamada PL/pgSQL isolada não revela planos internos. Medir também RPC HTTP end-to-end. Escolas pequena, Zinga-equivalente e maior sintética; 1/7/30 dias e intervalo explícito; página inicial e seguinte; 1 e 5 leitores concorrentes com escrita normal. Pelo menos 30 amostras por cenário, separar warm/cold sem limpar cache de produção. Guardar p50/p95, shared blocks, temp read/written, rows, bytes HTTP, chamadas, custo de índice e impacto no escritor. Comparar resultados por EXCEPT ALL ou JSONB normalizado excluindo apenas timestamps voláteis; validar cursores, zeros, NULL, ausência de cobertura, limites e revogação. Meta inicial p95 <=500ms, zero spill representativo, sem regressão de escrita; não declarar PASS sem evidência.

## 5. Frontend e custos
No-store; carregar summary e separador activo; presença apenas sob demanda ou enquanto visível com intervalo >=60s se necessário; cancelar requests obsoletos, deduplicar por sessão/escola/secção/período/cursor/as_of, limpar estado na troca de identidade. Sem Realtime, polling em background, cache persistente de PII ou serviço pago. Revalidar autorização em cada chamada; não reutilizar resposta após revogação. Métricas técnicas globais via fornecedores existentes, sem atribuir Warp a escola sem evidência. Separar indisponível de zero. Meta custo incremental US$0, não garantia.

## 6. Revisão da política de cache — HTTP no-store + agregados internos

Manter Cache-Control: private, no-store e rota dinâmica. Não usar CDN cache, force-cache ou revalidate HTTP. O cache interno é optimização de leitura, não autoridade nem fonte de verdade.

| Secção | TTL máximo candidato |
|---|---|
| Summary, adoption e modules (somente agregados sem PII) | 300s |
| Contagens agregadas de access e errors | 60s |
| Métricas técnicas globais dos fornecedores | 60s |
| Presence, activity, users, listas nominativas e páginas com cursor | Sem cache interno de payload |
| Permissões, sessão, notas oficiais e pagamentos transaccionais | Sem cache |

Presence sob demanda; se necessário, actualizar a cada 60s apenas enquanto visível. Separar agregados de listas apenas se o contrato canónico puder evoluir sem duplicar leitores nem aumentar custo; caso contrário manter a secção inteira no-store sem cache interno.

### Patch de integração (pseudocódigo, não executável)
```ts
// Reutilizar helpers reais após inventário; não criar autoridade paralela.
const authority = await requireLiveGlobalAuthority(request);
const scope = await validateSchoolAndReportParameters(authority, request);
if (!isApprovedAggregateOnly(scope)) return readCanonicalReport(scope);
const key = canonicalKey({
  version: contractVersion,
  actor: authority.userId,
  session: authority.sessionId,
  school: scope.schoolId,
  section: scope.section,
  period: scope.normalizedPeriod,
  filters: scope.normalizedFilters,
  asOf: scope.asOf ?? "rolling",
});
return existingBoundedCache.getOrLoad(key, ttlFor(scope), async () => {
  const report = await readCanonicalReport(scope);
  return validateAggregateOnlyPayload(report);
});
```

Validar sessão viva, papel global efectivo e escola activa antes de qualquer hit, inclusive pedidos de actualização manual; falhar fechado quando a autoridade estiver indisponível. Reutilizar autoridade instalada, nunca confiar apenas em claims JWT ou papel no frontend. Não guardar tokens, nomes, IDs de alunos ou payloads de logs no cache. Chaves normalizadas, versão de contrato, escopo de identidade e escola; limitar cardinalidade, tamanho e TTL; single-flight por chave, sem partilha entre sessões. Não cachear erros, respostas incompletas ou dados sem cobertura como zero. Não servir stale após falha de autorização. Preservar as_of real da leitura e apresentar última actualização; refresh manual limitado inicialmente a uma vez por 60s por chave, sem contornar autorização. Períodos móveis usam chave estável e devolvem janela real do snapshot; intervalos explícitos e as_of distintos nunca colidem.

Inventariar cache existente e comportamento multi-isolate Cloudflare antes de implementar; cache em memória local não garante hits globais. Sem Redis, KV novo, Workers adicionais ou escrita de telemetria no PostgreSQL. Se não houver mecanismo existente adequado, manter no-store sem cache interno. Excepção documentada e aprovada apenas para estes agregados, sem modificar política global.

### Gate adicional
Testar hit/miss/expiry, concorrência, isolamento entre escolas e sessões, revogação com cache quente, escola desactivada, troca de identidade, falha de autorização, limites de memória/cardinalidade e refresh manual. Medir hit ratio, RPCs de relatório evitadas, custo das verificações de autorização, latência e quotas reais. Exemplo teórico: 600 leituras/hora de uma chave estável podem cair para 12 com TTL 300s; não inclui verificações de autoridade nem invalidações, e não constitui benchmark. Sem ganho líquido comprovado, não activar.

## Rollout
Reconciliar branch com main e #815; confirmar ledger e assinatura efectiva; aplicar apenas incremento novo em homologação após gates; testar ACL, sessão revogada, perfis escolares negados, isolamento, paridade, CI PG17. Sem merge/deploy nesta intervenção. Este documento contém patch candidato, não código instalado.

## 7. Evidências de validação — 2026-12-22

G01 — PARCIAL. Pesquisa na main (snapshot de pesquisa 2435d678eccfabb6269a032bfaac6ba927be99e0) e leitura dos ficheiros:
- apps/web/src/lib/tenant/resolveEscolaParam.ts: Map de slug, TTL 300s, limite 500, expiração e invalidação. Não é cache de autorização nem de relatórios.
- apps/web/src/lib/financeiroTabelasClient.ts: client-side, TTL 8s, máximo 24, inFlight, auth epoch, invalidação por escola e no-store HTTP. Não reutilizar directamente para Super Admin: hit local não revalida autoridade no servidor.
- apps/web/src/components/providers/SWRProvider.tsx: dedupingInterval 10s, revalidateOnFocus false, retry activo.
- Pesquisa TTL_MS encontrou setupStateClient (10s/24 entradas), schoolSessionsClient (30s; limite não validado), outros caches específicos. Não constitui inventário exaustivo.
- PR #797, head 6e9cb1024eb1fe9b836ccb757a6f8801230ec16d, branch fix/postgrest-warp-performance: comparação com main mostrou 24 commits à frente e 80 atrás; alterações em portal-swr-scope.ts, usePortalSWR.ts e portal-swr-scope.spec.ts. Conteúdo integral desses deltas ainda não homologado; reconciliar antes de reutilizar.

G02 — VALIDADO para bindings do Worker consultado. Cloudflare API GET /accounts/{account_id}/workers/scripts/klasse-app/settings devolveu success=true, compatibility_date=2026-11-23. Tipos presentes: assets, plain_text, secret_text. Nenhum binding KV, Durable Objects, Hyperdrive, D1 ou R2. Não guardar valores de secrets. Isto não prova ausência de recursos na conta, Cache API sem binding, serviços externos ou caches noutros Workers.

G03 — PENDENTE: benchmark frio/quente, concorrência, hit ratio e comportamento multi-isolate.
G04 — PENDENTE: testes negativos com cache quente, revogação e isolamento de sessão/escola.
G05 — PENDENTE: CPU, memória, RPCs, quotas e custo antes/depois. US$0 é meta, não resultado.

Decisão: manter HTTP no-store; optimizar SQL e carregamento selectivo primeiro; reutilizar padrões de deduplicação existentes, sem copiar cache client-side de dados protegidos. Cache server-side limitado por isolate permanece candidato, exclusivamente para agregados autorizados e sujeito aos gates anteriores. Não introduzir Redis, KV ou Worker adicional. Sem prova de benefício líquido, não activar. Nenhuma alteração executável, configuração Cloudflare, migration ou deploy foi realizada nesta validação.


## 8. Evidência experimental — contagens access e inventário de índices (2026-12-22)

**Decisão revista: manter as contagens separadas.** O candidato FILTER da secção 1 tem paridade limitada comprovada, mas não demonstrou melhoria de desempenho. Não promover este delta automaticamente.

### E08.1 — inventário real, sem DDL
Consultados pg_index, pg_class, pg_namespace e pg_get_indexdef nos dois ambientes (produção e homologação). Todos os índices devolvidos estão válidos: 12 em audit_logs e 4 em admin_activity_events por ambiente.

| Índice existente | Definição relevante | Homologação | Produção |
|---|---|---:|---:|
| idx_admin_activity_events_escola_occurred_desc | (escola_id, occurred_at DESC, id DESC) | 16 kB | 936 kB |
| idx_audit_logs_escola_lookup | (escola_id, created_at DESC) | 248 kB | 5216 kB |
| audit_logs_cc_source_time | (command_center_source, created_at DESC) WHERE source IS NOT NULL (nome real: command_center_source) | 16 kB | 48 kB |
| audit_logs_cc_portal_bucket | índice único parcial command_center_source = 'portal_report' | 16 kB | 64 kB |

**Retirar obs_activity_school_at_id_idx da lista de criação:** equivalente exacto já existe em ambos. Manter os dois candidatos parciais login/page como hipóteses, não instalar sem benchmark e custo de escrita. Índice existente de escola/tempo não cobre a expressão de login nem o desempate id.

### E08.2 — microbenchmark em homologação PG 17.12
Catálogo: 14.847 linhas estimadas em audit_logs, heap 16 MB, índices 2352 kB; admin_activity_events com estimativa zero. Amostra: escola de maior volume (14.017 eventos, **zero LOGIN e zero PAGE_VIEW**); janela UTC [15/12, 22/12). Não representa distribuição real de acessos do Zinga. Consultas directas SELECT, não RPC autenticada. EXPLAIN (ANALYZE, BUFFERS, SETTINGS, TIMING OFF, FORMAT JSON), sem limpar caches, sem concorrência induzida. Uma medição inicial por variante e três alternadas; valores de Execution Time, excluem planeamento e rede.

| Métrica | Original | FILTER |
|---|---:|---:|
| Amostras (ms, em ordem de execução por variante) | 18.594; 15.987; 15.522; 16.030 | 18.488; 17.615; 17.944; 18.088 |
| Mediana (ms) | 16.009 | 18.016 |
| Shared hit blocks por execução | 1919 | 1918 |
| Shared read / temp written | 0 / 0 | 0 / 0 |
| Contagens | 0 / 0 | 0 / 0 |

FILTER ficou aproximadamente 12.5% mais lento na mediana observada; poupa 1 bloco (0,052%). Amostra pequena, não inferir p95 nem regressão estatisticamente significativa. Plano original: ramo login faz Index Scan audit_logs_escola_id_idx, elimina 14.017 linhas; ramo page usa audit_logs_cc_portal_bucket, 1 bloco. FILTER faz Index Scan audit_logs_escola_id_idx e elimina as mesmas 14.017 linhas. A hipótese de duas passagens caras não se verificou: a segunda já é selectiva. Não há motivo empírico para substituir original nesta distribuição.

Reprodução (substituir o UUID da fixture de homologação e intervalo se necessário; dados de produção não foram executados com ANALYZE):

```sql
EXPLAIN (ANALYZE, BUFFERS, SETTINGS, TIMING OFF, FORMAT JSON)
SELECT (SELECT count(*) FROM public.audit_logs WHERE escola_id='58ae9042-8b08-4083-8ac3-c4050096d86b'::uuid AND created_at >= '2026-12-15 00:00+00'::timestamptz AND created_at < '2026-12-22 00:00+00'::timestamptz AND upper(coalesce(action,acao,''))='LOGIN') AS logins, (SELECT count(*) FROM public.audit_logs WHERE escola_id='58ae9042-8b08-4083-8ac3-c4050096d86b'::uuid AND created_at >= '2026-12-15 00:00+00'::timestamptz AND created_at < '2026-12-22 00:00+00'::timestamptz AND command_center_source='portal_report' AND action='PAGE_VIEW') AS page_views;
EXPLAIN (ANALYZE, BUFFERS, SETTINGS, TIMING OFF, FORMAT JSON)
SELECT count(*) FILTER (WHERE upper(coalesce(action,acao,''))='LOGIN') AS logins, count(*) FILTER (WHERE command_center_source='portal_report' AND action='PAGE_VIEW') AS page_views FROM public.audit_logs WHERE escola_id='58ae9042-8b08-4083-8ac3-c4050096d86b'::uuid AND created_at >= '2026-12-15 00:00+00'::timestamptz AND created_at < '2026-12-22 00:00+00'::timestamptz AND ((upper(coalesce(action,acao,''))='LOGIN') OR (command_center_source='portal_report' AND action='PAGE_VIEW'));
```

### E08.3 — paridade semântica das contagens
A mesma janela real devolveu 0/0 em ambas e igualdade true. Complemento: fixture sintética somente CTE VALUES, 13 eventos, seis cenários com resultados esperados; EXCEPT ALL bidireccional. Cobertura: case-insensitive login, fallback acao, action vazio/não nulo não substituído por acao, NULL, PAGE_VIEW estritamente portal_report, fronteira inicial inclusiva/final exclusiva, outra escola e escola ausente. Resultado observado: cases=6, differing_rows=0, incorrect_original=0, incorrect_candidate=0.

```sql
WITH fixture(school,at,action,acao,source) AS (VALUES
('A',0,'LOGIN',null::text,null::text),('A',1,'login',null,null),('A',1,null,'LOGIN',null),('A',1,'','LOGIN',null),('A',1,'PAGE_VIEW',null,'portal_report'),('A',1,'PAGE_VIEW',null,null),('A',1,'PAGE_VIEW',null,'other'),('A',1,null,null,'portal_report'),('A',1,'OTHER','LOGIN',null),('A',2,'LOGIN',null,null),('A',-1,'PAGE_VIEW',null,'portal_report'),('B',1,'LOGIN',null,null),('B',1,'PAGE_VIEW',null,'portal_report')), scenarios(school,lo,hi,expected_l,expected_p) AS (VALUES ('A',0,2,3,1),('B',0,2,1,1),('C',0,2,0,0),('A',1,2,2,1),('A',2,3,1,0),('A',-1,0,0,1)), original AS (SELECT s.*, (SELECT count(*) FROM fixture f WHERE f.school=s.school AND f.at>=s.lo AND f.at<s.hi AND upper(coalesce(f.action,f.acao,''))='LOGIN') AS l, (SELECT count(*) FROM fixture f WHERE f.school=s.school AND f.at>=s.lo AND f.at<s.hi AND f.source='portal_report' AND f.action='PAGE_VIEW') AS p FROM scenarios s), candidate AS (SELECT s.*, c.l,c.p FROM scenarios s CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE upper(coalesce(f.action,f.acao,''))='LOGIN') AS l,count(*) FILTER (WHERE f.source='portal_report' AND f.action='PAGE_VIEW') AS p FROM fixture f WHERE f.school=s.school AND f.at>=s.lo AND f.at<s.hi AND (upper(coalesce(f.action,f.acao,''))='LOGIN' OR (f.source='portal_report' AND f.action='PAGE_VIEW'))) c), diffs AS ((SELECT * FROM original EXCEPT ALL SELECT * FROM candidate) UNION ALL (SELECT * FROM candidate EXCEPT ALL SELECT * FROM original)) SELECT (SELECT count(*) FROM scenarios) AS cases,(SELECT count(*) FROM diffs) AS differing_rows,(SELECT count(*) FROM original WHERE l<>expected_l OR p<>expected_p) AS incorrect_original,(SELECT count(*) FROM candidate WHERE l<>expected_l OR p<>expected_p) AS incorrect_candidate;
```

### Gate actualizado
- Inventário de índices destas duas tabelas: PASS nos dois ambientes; excluir índice duplicado.
- Paridade isolada das duas contagens: PASS nas seis fixtures + uma janela real vazia, não valida RPC, last_login, paginação nem autorização.
- G03: PARCIAL (microbenchmark quente, 4 amostras por variante, distribuição sem acessos); sem vantagem demonstrada. Falta fixture realista com LOGIN/PAGE_VIEW, medir os índices parciais em ambiente descartável, 30 amostras por cenário e concorrência.
- G04/G05: continuam pendentes; nenhum cache interno foi implementado, logo não há prova de revogação quente ou redução de custo.
- G01: a referência à #797 em secção 3 não constitui prova de read model ou cache server-side reutilizável para observabilidade; confirmar contrato específico antes de integrar.

Nenhuma alteração de schema, dado de escola, configuração, cache, merge ou deploy. Apenas consultas de catálogo em produção, consultas de leitura/fixture em homologação e documentação. O candidato original permanece documentado para comparação, mas não autorizado por este resultado.
