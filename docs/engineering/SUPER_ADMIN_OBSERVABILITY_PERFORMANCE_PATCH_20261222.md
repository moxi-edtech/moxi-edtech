# Patch candidato — custo de observabilidade (2026-12-22)

Estado: proposta não executada; integrar na função efectiva após reconciliar #815 e main. Não editar 0002–0004 nem reaplicar histórico. Sem deploy, DDL remoto ou cache HTTP compartilhado. AGENTS.md exige no-store para rotas sem excepção; a proposta anterior de TTL HTTP não é autorizada.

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

## Rollout
Reconciliar branch com main e #815; confirmar ledger e assinatura efectiva; aplicar apenas incremento novo em homologação após gates; testar ACL, sessão revogada, perfis escolares negados, isolamento, paridade, CI PG17. Sem merge/deploy nesta intervenção. Este documento contém patch candidato, não código instalado.