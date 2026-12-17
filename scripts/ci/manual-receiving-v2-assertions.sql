SET fixture.school='10000000-0000-0000-0000-000000000001'; SET fixture.role='secretaria';
INSERT INTO mensalidades VALUES ('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001',2026,10),('30000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001',2026,11);
INSERT INTO pagamentos(id,escola_id,aluno_id,mensalidade_id,meta,evidence_url,valor) VALUES ('40000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','{"lote_id":"batch-a"}','proof-a',3000),('40000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000002','{"lote_id":"batch-a"}','proof-a',3000),('40000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','{"lote_id":"batch-a"}','proof-a',3000);
INSERT INTO pagamento_intents(id,escola_id,aluno_id,evidence_url,valor) VALUES ('50000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','proof-service',500);
DO $$ BEGIN
IF (SELECT count(*) FROM vw_recebimentos_manuais)<>2 OR NOT EXISTS(SELECT 1 FROM vw_recebimentos_manuais WHERE tipo_entidade='mensalidade' AND quantidade_itens=2 AND valor_enviado=6000 AND cardinality(competencias)=2) THEN RAISE EXCEPTION 'grouping failed'; END IF;
IF (SELECT count(*) FROM admin_activity_events WHERE escola_id=current_tenant_escola_id() AND event_type='COMPROVATIVO_RECEBIDO')<>2 THEN RAISE EXCEPTION 'submission dedupe failed'; END IF;
BEGIN UPDATE pagamentos SET evidence_url='different' WHERE id='40000000-0000-0000-0000-000000000001'; RAISE EXCEPTION 'missing immutable guard'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'STATE:%' THEN RAISE; END IF; END;
BEGIN PERFORM validar_lote_pagamentos('40000000-0000-0000-0000-000000000003',true,NULL); RAISE EXCEPTION 'cross school allowed'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'DATA:%' THEN RAISE; END IF; END;
PERFORM validar_lote_pagamentos('40000000-0000-0000-0000-000000000001',true,NULL);
PERFORM validar_lote_pagamentos('40000000-0000-0000-0000-000000000001',true,NULL);
IF (SELECT count(*) FROM pagamentos WHERE escola_id=current_tenant_escola_id() AND status='settled')<>2 OR (SELECT count(*) FROM outbox_events)<>1 OR (SELECT count(*) FROM admin_activity_events WHERE escola_id=current_tenant_escola_id() AND event_type='COMPROVATIVO_PROCESSADO')<>1 THEN RAISE EXCEPTION 'settlement/email dedupe failed'; END IF;
PERFORM validar_lote_pagamentos('50000000-0000-0000-0000-000000000001',true,NULL);
IF (SELECT count(*) FROM outbox_events)<>1 OR (SELECT count(*) FROM vw_recebimentos_manuais)<>0 THEN RAISE EXCEPTION 'service handling failed'; END IF;
IF (SELECT status FROM pagamentos WHERE id='40000000-0000-0000-0000-000000000003')<>'pending' THEN RAISE EXCEPTION 'cross school mutation'; END IF;
END $$;
SET fixture.role='aluno';
DO $$ BEGIN IF EXISTS(SELECT 1 FROM vw_recebimentos_manuais) THEN RAISE EXCEPTION 'unauthorized view'; END IF; BEGIN PERFORM validar_lote_pagamentos('40000000-0000-0000-0000-000000000001',true,NULL); RAISE EXCEPTION 'unauthorized decision'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'AUTH:%' THEN RAISE; END IF; END; END $$;
SELECT 'MANUAL_RECEIVING_FIXTURE_OK' AS result;

