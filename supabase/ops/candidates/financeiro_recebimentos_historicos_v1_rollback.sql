-- Rollback is permitted only before a historical batch has been imported.
BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.financeiro_recebimentos_historicos_lotes)
 THEN RAISE EXCEPTION 'HISTORICO_ROLLBACK_REQUER_REVISAO' USING ERRCODE='23514'; END IF;
END $$;
DROP TRIGGER IF EXISTS trg_financeiro_historico_inicio ON public.financeiro_inicio_cobranca;
DROP TRIGGER IF EXISTS trg_zzz_financeiro_historico_month ON public.mensalidades;
DROP FUNCTION public.financeiro_ler_historico_v1(uuid,date,text,integer,integer);
DROP FUNCTION public.financeiro_importar_historico_v1(uuid,uuid,date,text,text,jsonb,boolean);
DROP FUNCTION internal.financeiro_ler_historico_v1(uuid,date,text,integer,integer);
DROP FUNCTION internal.financeiro_importar_historico_v1(uuid,uuid,date,text,text,jsonb,boolean);
DROP FUNCTION internal.financeiro_historico_start_guard_v1();
DROP FUNCTION internal.financeiro_historico_month_guard_v1();
DROP FUNCTION internal.financeiro_historico_authority_v1(uuid,boolean);
DROP TABLE public.financeiro_recebimentos_historicos;
DROP TABLE public.financeiro_recebimentos_historicos_lotes;
COMMIT;
