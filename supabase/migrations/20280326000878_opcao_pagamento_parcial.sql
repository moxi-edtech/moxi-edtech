BEGIN;
SET LOCAL lock_timeout='5s';
-- Cada escola decide se recebe propinas em partes. Por defeito, não.
ALTER TABLE public.configuracoes_financeiro ADD COLUMN aceita_pagamento_parcial boolean NOT NULL DEFAULT false;

-- A tabela pode ser escrita por qualquer perfil da escola; esta opção só muda por quem gere o dinheiro.
CREATE FUNCTION internal.guard_aceita_pagamento_parcial()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
 IF NEW.aceita_pagamento_parcial IS DISTINCT FROM (CASE WHEN TG_OP='UPDATE' THEN OLD.aceita_pagamento_parcial ELSE false END)
  AND auth.uid() IS NOT NULL
  AND NOT coalesce(public.user_has_role_in_school(NEW.escola_id,ARRAY['financeiro','admin_financeiro','admin','admin_escola','staff_admin']),false)
 THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION internal.guard_aceita_pagamento_parcial() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_guard_aceita_pagamento_parcial BEFORE INSERT OR UPDATE ON public.configuracoes_financeiro
 FOR EACH ROW EXECUTE FUNCTION internal.guard_aceita_pagamento_parcial();

CREATE OR REPLACE FUNCTION public.financeiro_require_source_for_partial_settlement()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_m public.mensalidades%ROWTYPE;
  v_expected numeric(18,2);
  v_paid numeric(18,2);
  v_outstanding numeric(18,2);
  v_source_ok boolean := false;
  v_fiscal boolean;
BEGIN
  IF NEW.mensalidade_id IS NULL
     OR NEW.status NOT IN ('settled','concluido','pago')
     OR (TG_OP='UPDATE' AND OLD.status IN ('settled','concluido','pago')) THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_m
  FROM public.mensalidades
  WHERE id=NEW.mensalidade_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DATA: mensalidade associada não encontrada';
  END IF;

  v_expected := round(COALESCE(v_m.valor_previsto,v_m.valor,0)::numeric,2);
  v_paid := round(COALESCE(v_m.valor_pago_total,0)::numeric,2);
  v_outstanding := GREATEST(round(v_expected-v_paid,2),0);

  IF round(COALESCE(NEW.valor_pago,0)::numeric,2) < v_outstanding - 0.01 THEN
    -- Receber em partes é uma escolha da escola. Completar o que falta é sempre possível.
    IF NOT COALESCE((SELECT c.aceita_pagamento_parcial FROM public.configuracoes_financeiro c WHERE c.escola_id=v_m.escola_id),false) THEN
      RAISE EXCEPTION 'Esta escola só recebe o valor completo da propina.';
    END IF;

    -- Só exige factura prévia a quem emite documentos fiscais, ou a uma propina que já tem um.
    v_fiscal := v_m.fiscal_documento_id IS NOT NULL OR EXISTS (
      SELECT 1 FROM public.fiscal_escola_bindings b
      WHERE b.escola_id=NEW.escola_id AND b.fiscal_enabled
        AND b.effective_from<=CURRENT_DATE AND (b.effective_to IS NULL OR b.effective_to>=CURRENT_DATE)
    );
    IF NOT v_fiscal THEN RETURN NEW; END IF;

    IF v_m.fiscal_documento_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.fiscal_documentos d
        WHERE d.id=v_m.fiscal_documento_id
          AND d.tipo_documento IN ('FT','ND')
          AND d.status='emitido'
      ) INTO v_source_ok;
    END IF;

    IF NOT v_source_ok THEN
      RAISE EXCEPTION
        'STATE: pagamento parcial exige FT/ND fiscal de origem emitida antes da liquidação';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;
COMMIT;
