-- Disposable aggregate fixture. Real original RPC body follows.
ALTER TABLE public.financeiro_lancamentos ADD COLUMN ano_referencia integer, ADD COLUMN matricula_id uuid, ADD COLUMN status text, ADD COLUMN valor numeric, ADD COLUMN valor_pago numeric, ADD COLUMN categoria text;
ALTER TABLE public.matriculas ADD COLUMN IF NOT EXISTS turma_id uuid;
ALTER TABLE public.turmas ADD COLUMN IF NOT EXISTS nome text, ADD COLUMN IF NOT EXISTS turno text;
CREATE OR REPLACE FUNCTION "public"."get_propinas_por_turma"("p_ano_letivo" integer) RETURNS TABLE("escola_id" "uuid", "ano_letivo" integer, "turma_id" "uuid", "turma_nome" "text", "classe_label" "text", "turno" "text", "qtd_mensalidades" bigint, "qtd_em_atraso" bigint, "total_previsto" numeric, "total_pago" numeric, "total_em_atraso" numeric, "inadimplencia_pct" numeric)
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
    RETURN QUERY
    SELECT
        l.escola_id,
        l.ano_referencia AS ano_letivo,
        t.id AS turma_id,
        t.nome AS turma_nome,
        c.nome AS classe_label,
        t.turno,
        count(l.id) AS qtd_mensalidades,
        count(l.id) FILTER (WHERE l.status IN ('atrasado', 'vencido')) AS qtd_em_atraso,
        COALESCE(sum(l.valor), 0) AS total_previsto,
        COALESCE(sum(l.valor_pago), 0) AS total_pago,
        COALESCE(sum(l.valor - l.valor_pago), 0) AS total_em_atraso,
        CASE
            WHEN count(l.id) > 0 THEN
                ROUND(
                    (count(l.id) FILTER (WHERE l.status IN ('atrasado', 'vencido')) * 100.0 / count(l.id))
                , 2)
            ELSE 0
        END AS inadimplencia_pct
    FROM
        public.financeiro_lancamentos l
    LEFT JOIN
        public.matriculas m ON l.matricula_id = m.id
    LEFT JOIN
        public.turmas t ON m.turma_id = t.id
    LEFT JOIN
        public.classes c ON t.classe_id = c.id
    WHERE
        l.escola_id = public.current_tenant_escola_id()
        AND l.ano_referencia = p_ano_letivo
        AND l.categoria = 'mensalidade'
        AND t.id IS NOT NULL
    GROUP BY
        l.escola_id,
        l.ano_referencia,
        t.id,
        c.id;
END;
$$;
GRANT EXECUTE ON FUNCTION public.get_propinas_por_turma(integer) TO authenticated,anon,service_role;
