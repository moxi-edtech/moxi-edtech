BEGIN;

-- Um pagamento conciliado que é estornado liberta a linha do extracto.
-- Só reabre a linha ligada a este pagamento; o histórico fica em audit_logs.
CREATE OR REPLACE FUNCTION public.financeiro_reabrir_transacao_estornada()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
    UPDATE public.financeiro_transacoes_importadas t
    SET
        status = 'pendente',
        aluno_match_details = COALESCE(t.aluno_match_details, '{}'::jsonb) - 'pagamentoId' - 'mensalidadeConciliadaId',
        updated_at = now()
    WHERE t.escola_id = NEW.escola_id
      AND t.status = 'conciliado'
      AND t.id::text = COALESCE(NEW.meta->>'transacao_importada_id', NEW.meta->>'transacao_id')
      -- /conciliacao/settle não grava pagamentoId na linha.
      AND COALESCE(t.aluno_match_details->>'pagamentoId', NEW.id::text) = NEW.id::text;
    RETURN NULL;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.financeiro_reabrir_transacao_estornada() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_reabrir_transacao_estornada ON public.pagamentos;
CREATE TRIGGER trg_reabrir_transacao_estornada
AFTER UPDATE OF status ON public.pagamentos
FOR EACH ROW
WHEN (NEW.status = 'voided' AND OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION public.financeiro_reabrir_transacao_estornada();

COMMIT;
