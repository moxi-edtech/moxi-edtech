-- Candidate policy arithmetic, not legal certification.
DO $test$
DECLARE r jsonb;
BEGIN
 r:=internal.raa_general_final_score_v1('transition',10,12,14,16,'not_required',NULL,NULL,NULL);
 IF r->>'final' IS DISTINCT FROM '14' THEN RAISE EXCEPTION 'RAA_TRANSITION_FINAL'; END IF;
 r:=internal.raa_general_final_score_v1('exam_class',12,12,14,13.4,'required',17,2,2);
 IF r->>'mt3' IS DISTINCT FROM '13' OR r->>'final' IS DISTINCT FROM '15' THEN RAISE EXCEPTION 'RAA_12_EXAM_FINAL'; END IF;
 r:=internal.raa_general_final_score_v1('exam_class',9,12,14,13.4,'required',17,1,1);
 IF r->>'final' IS DISTINCT FROM '15' THEN RAISE EXCEPTION 'RAA_9_EXAM_FINAL'; END IF;
 r:=internal.raa_general_final_score_v1('exam_class',6,6,8,7.4,'required',10,1,1);
 IF r->>'final' IS DISTINCT FROM '8' THEN RAISE EXCEPTION 'RAA_6_EXAM_FINAL'; END IF;
 r:=internal.raa_general_final_score_v1('exam_class',12,12,14,13,'not_required',NULL,NULL,NULL);
 IF r->>'final' IS DISTINCT FROM '13' THEN RAISE EXCEPTION 'RAA_NO_EXAM_MFD'; END IF;
 r:=internal.raa_general_final_score_v1('exam_class',12,12,14,13,NULL,NULL,NULL,NULL);
 IF r->>'status' IS DISTINCT FROM 'pending_target' OR r->>'final' IS NOT NULL THEN RAISE EXCEPTION 'RAA_UNKNOWN_TARGET_INVENTED'; END IF;
 r:=internal.raa_general_final_score_v1('exam_class',12,12,14,13,'required',17,2,1);
 IF r->>'status' IS DISTINCT FROM 'pending_exam' OR r->>'final' IS NOT NULL THEN RAISE EXCEPTION 'RAA_INCOMPLETE_EXAM_INVENTED'; END IF;
 r:=internal.raa_general_final_score_v1('exam_class',12,12,NULL,13,'required',17,2,2);
 IF r->>'status' IS DISTINCT FROM 'pending_percurso' OR r->>'final' IS NOT NULL THEN RAISE EXCEPTION 'RAA_INCOMPLETE_PERCURSO_INVENTED'; END IF;
 r:=internal.raa_general_final_score_v1('exam_class',12,0,0,0,'required',0,1,1);
 IF r->>'final' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'RAA_ZERO_LOST'; END IF;
 -- MAC3 component is not itself a rounded quarterly classification.
 r:=internal.raa_general_final_score_v1('exam_class',12,10,10,11.4,'not_required',NULL,NULL,NULL);
 IF r->>'mt3' IS DISTINCT FROM '10' THEN RAISE EXCEPTION 'RAA_MAC3_ROUNDED_PREMATURELY'; END IF;
 BEGIN
  PERFORM internal.raa_general_final_score_v1('exam_class',6,10,10,10,'required',11,1,1);
  RAISE EXCEPTION 'RAA_PRIMARY_RANGE_ACCEPTED';
 EXCEPTION WHEN check_violation THEN NULL; END;
END $test$;
