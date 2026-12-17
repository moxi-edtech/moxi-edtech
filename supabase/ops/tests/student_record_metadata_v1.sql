-- Disposable PostgreSQL 17 database with candidate metadata migration applied.
BEGIN;
DO $$
DECLARE result jsonb; initial jsonb:='{"other_extension":{"keep":true},"student_record_v1":{"documento_data_emissao":"2024-02-29","documento_data_validade":"2034-02-28","encarregado_profissao":"Docente"}}';
BEGIN
 result:=internal.student_record_apply(initial,'{"encarregado_profissao":null,"documento_local_emissao":"Benguela"}');
 IF result->'other_extension' IS DISTINCT FROM initial->'other_extension' OR result#>>'{student_record_v1,documento_data_emissao}'<>'2024-02-29'
 OR result#>'{student_record_v1,encarregado_profissao}' IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'PATCH_LOST_DATA'; END IF;
 BEGIN PERFORM internal.student_record_apply(initial,'{"documento_data_validade":"2024-02-28"}'); RAISE EXCEPTION 'INVALID_ORDER_ACCEPTED'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM internal.student_record_apply(initial,'{"escola_id":"foreign"}'); RAISE EXCEPTION 'UNKNOWN_KEY_ACCEPTED'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM internal.student_record_apply(initial,'{"documento_data_emissao":"2025-02-29"}'); RAISE EXCEPTION 'INVALID_DATE_ACCEPTED'; EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_parameter_value THEN NULL; END;
 result:=internal.student_record_legacy_extras(initial,'{"new_key":true,"student_record_v1":{"encarregado_profissao":"override"}}');
 IF result->'student_record_v1' IS DISTINCT FROM initial->'student_record_v1' OR result->>'new_key'<>'true' THEN RAISE EXCEPTION 'LEGACY_NAMESPACE_LOST'; END IF;
END $$;
ROLLBACK;
