BEGIN;
-- Explicit opt-in. Legacy documents with no marker retain their scoring rules.
CREATE FUNCTION provas_private.provas_validar_enunciados(p_blocos jsonb)
RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $contextual$
DECLARE b jsonb; pending boolean:=false; kind text;
BEGIN
 IF jsonb_typeof(p_blocos) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'invalid_blocks' USING ERRCODE='22023'; END IF;
 FOR b IN SELECT value FROM jsonb_array_elements(p_blocos) LOOP
  kind:=b->>'tipo';
  IF b ? 'cotacao_modo' AND (
   b->>'cotacao_modo' IS DISTINCT FROM 'alineas' OR kind NOT IN ('discursiva','calculo')
   OR b ? 'cotacao_cent' OR b->>'linhas' IS DISTINCT FROM '0'
   OR (b ? 'resposta_formato' AND b->>'resposta_formato' IS DISTINCT FROM 'nenhum')
  ) THEN RAISE EXCEPTION 'invalid_contextual_prompt' USING ERRCODE='22023'; END IF;
  IF kind='texto' THEN CONTINUE; END IF;
  IF kind='alinea' THEN pending:=false; CONTINUE; END IF;
  IF pending THEN RAISE EXCEPTION 'contextual_prompt_without_children' USING ERRCODE='22023'; END IF;
  pending:=b->>'cotacao_modo' IS NOT DISTINCT FROM 'alineas';
 END LOOP;
 IF pending THEN RAISE EXCEPTION 'contextual_prompt_without_children' USING ERRCODE='22023'; END IF;
END;
$contextual$;
REVOKE ALL ON FUNCTION provas_private.provas_validar_enunciados(jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION provas_private.provas_validar_cotacao(p_blocos jsonb,p_max integer)
RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $score$
DECLARE v_questions integer; v_missing integer; v_marked integer; v_total bigint;
BEGIN
 PERFORM provas_private.provas_validar_enunciados(p_blocos);
 IF p_max IS NULL THEN RAISE EXCEPTION 'unavailable_exam_scale' USING ERRCODE='22023'; END IF;
 SELECT count(*),count(*) FILTER(WHERE coalesce((b->>'cotacao_cent')::integer,0)<=0),
  count(*) FILTER(WHERE b ? 'cotacao_cent'),coalesce(sum((b->>'cotacao_cent')::integer),0)
 INTO v_questions,v_missing,v_marked,v_total
 FROM jsonb_array_elements(p_blocos) b WHERE b->>'tipo' NOT IN ('grupo','texto')
 AND b->>'cotacao_modo' IS DISTINCT FROM 'alineas';
 IF v_questions=0 OR (p_max=0 AND v_marked<>0) OR (p_max>0 AND (v_total<>p_max OR v_missing<>0)) THEN
  RAISE EXCEPTION 'invalid_exam_cotacao' USING ERRCODE='22023';
 END IF;
END;
$score$;
REVOKE ALL ON FUNCTION provas_private.provas_validar_cotacao(jsonb,integer) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION provas_private.provas_validar_blocos(v_body jsonb)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $validate$
DECLARE b jsonb; v_option jsonb; v_math_total integer:=0; f jsonb; v_figure_total integer:=0; v_text_bytes integer:=0;
BEGIN
   IF jsonb_typeof(v_body) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'invalid_blocks' USING ERRCODE='22023'; END IF;
   IF jsonb_array_length(v_body) NOT BETWEEN 1 AND 80 OR octet_length(v_body::text)>900000 THEN RAISE EXCEPTION 'invalid_blocks' USING ERRCODE='22023'; END IF;
   FOR b IN SELECT value FROM jsonb_array_elements(v_body) LOOP
     IF jsonb_typeof(b) IS DISTINCT FROM 'object' OR coalesce(b->>'tipo','') NOT IN ('grupo','texto','discursiva','verdadeiro_falso','lacunas','escolha','calculo','desenho','alinea') OR jsonb_typeof(b->'texto') IS DISTINCT FROM 'string' OR length(btrim(b->>'texto')) NOT BETWEEN 1 AND 3000 OR jsonb_typeof(b->'linhas') IS DISTINCT FROM 'number' OR coalesce(b->>'linhas','') !~ '^[0-9]{1,2}$' OR (b->>'linhas')::int NOT BETWEEN 0 AND 20 THEN RAISE EXCEPTION 'invalid_block' USING ERRCODE='22023'; END IF;
     IF (b - ARRAY['tipo','texto','linhas','rich','alternativas','cotacao_cent','figuras','resposta_formato','cotacao_modo']) <> '{}'::jsonb THEN RAISE EXCEPTION 'invalid_block_fields' USING ERRCODE='22023'; END IF;
     IF b ? 'resposta_formato' AND (
       jsonb_typeof(b->'resposta_formato') IS DISTINCT FROM 'string'
       OR b->>'resposta_formato' NOT IN ('nenhum','linhas','retangulo')
       OR b->>'tipo' IN ('grupo','texto')
       OR ((b->>'resposta_formato'='nenhum') IS DISTINCT FROM ((b->>'linhas')::int=0))
       OR (b->>'resposta_formato'='retangulo' AND (b->>'linhas')::int<3)
     ) THEN RAISE EXCEPTION 'invalid_answer_format' USING ERRCODE='22023'; END IF;
     v_text_bytes:=v_text_bytes+octet_length((b-'figuras')::text)+2;
     IF v_text_bytes>150000 THEN RAISE EXCEPTION 'invalid_blocks' USING ERRCODE='22023'; END IF;
     IF b ? 'figuras' THEN
       IF b->>'tipo'='grupo' OR jsonb_typeof(b->'figuras') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'invalid_figures' USING ERRCODE='22023'; END IF;
       IF jsonb_array_length(b->'figuras') NOT BETWEEN 1 AND 6 THEN RAISE EXCEPTION 'invalid_figures' USING ERRCODE='22023'; END IF;
       v_figure_total:=v_figure_total+jsonb_array_length(b->'figuras');
       IF v_figure_total>24 THEN RAISE EXCEPTION 'too_many_figures' USING ERRCODE='22023'; END IF;
       FOR f IN SELECT value FROM jsonb_array_elements(b->'figuras') LOOP
         IF jsonb_typeof(f) IS DISTINCT FROM 'object' OR (f-ARRAY['src','alt'])<>'{}'::jsonb OR jsonb_typeof(f->'src') IS DISTINCT FROM 'string' OR jsonb_typeof(f->'alt') IS DISTINCT FROM 'string' OR length(btrim(f->>'alt')) NOT BETWEEN 1 AND 160 OR NOT provas_private.provas_figura_valida(f->>'src') THEN RAISE EXCEPTION 'invalid_figure' USING ERRCODE='22023'; END IF;
       END LOOP;
     END IF;
     IF b ? 'alternativas' THEN
       IF b->>'tipo'<>'escolha' OR jsonb_typeof(b->'alternativas') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'invalid_alternatives' USING ERRCODE='22023'; END IF;
       IF jsonb_array_length(b->'alternativas') NOT BETWEEN 2 AND 8 THEN RAISE EXCEPTION 'invalid_alternatives' USING ERRCODE='22023'; END IF;
       FOR v_option IN SELECT value FROM jsonb_array_elements(b->'alternativas') LOOP
         IF jsonb_typeof(v_option) IS DISTINCT FROM 'string' OR length(regexp_replace(v_option #>> '{}','^[[:space:]]+|[[:space:]]+$','','g')) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'invalid_alternative' USING ERRCODE='22023'; END IF;
       END LOOP;
     END IF;
     IF b ? 'cotacao_cent' THEN
       IF b->>'tipo' IN ('grupo','texto') OR jsonb_typeof(b->'cotacao_cent') IS DISTINCT FROM 'number' OR coalesce(b->>'cotacao_cent','') !~ '^[0-9]{1,4}$' THEN RAISE EXCEPTION 'invalid_cotacao' USING ERRCODE='22023'; END IF;
       IF (b->>'cotacao_cent')::integer>2000 THEN RAISE EXCEPTION 'invalid_cotacao' USING ERRCODE='22023'; END IF;
     END IF;
     IF b ? 'rich' THEN v_math_total:=v_math_total+provas_private.provas_rich_validate(b->'rich',b->>'texto'); END IF;
     IF v_math_total>80 THEN RAISE EXCEPTION 'too_many_formulas' USING ERRCODE='22023'; END IF;
   END LOOP;
   PERFORM provas_private.provas_validar_enunciados(v_body);
END;
$validate$;
REVOKE ALL ON FUNCTION provas_private.provas_validar_blocos(jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION provas_private.provas_guard_cotacao()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $guard$
DECLARE v_max integer;
BEGIN
 IF NEW.estado NOT IN ('em_revisao','aprovada') THEN RETURN NEW; END IF;
 v_max:=provas_private.provas_cotacao_max(NEW.escola_id,NEW.ano_letivo_id,NEW.curso_matriz_id,NEW.trimestre);
 IF v_max IS NULL THEN RAISE EXCEPTION 'unavailable_exam_scale' USING ERRCODE='22023'; END IF;
 PERFORM provas_private.provas_validar_cotacao(NEW.conteudo,v_max);
 RETURN NEW;
END;
$guard$;
REVOKE ALL ON FUNCTION provas_private.provas_guard_cotacao() FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION provas_private.provas_importar_sistema(p_escola uuid,p_itens jsonb)
RETURNS TABLE(prova_id uuid,criada boolean) LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $import$
DECLARE item jsonb; d jsonb; chave text; fingerprint text; ctx record; r public.provas_pedagogicas;
 v_max integer;
BEGIN
 IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'system_import_only' USING ERRCODE='42501'; END IF;
 IF p_escola IS NULL OR jsonb_typeof(p_itens) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'invalid_import' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(p_itens) NOT BETWEEN 1 AND 50 OR octet_length(p_itens::text)>2000000 THEN RAISE EXCEPTION 'invalid_import_size' USING ERRCODE='22023'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_itens) LOOP
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR (item-ARRAY['chave','dados'])<>'{}'::jsonb OR jsonb_typeof(item->'chave') IS DISTINCT FROM 'string' OR jsonb_typeof(item->'dados') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_import_item' USING ERRCODE='22023'; END IF;
  chave:=item->>'chave'; d:=item->'dados';
  IF chave<>btrim(chave) OR length(chave) NOT BETWEEN 1 AND 200 OR (d-ARRAY['ano_letivo_id','curso_matriz_id','tipo_prova','titulo','trimestre','duracao','serie','apresentacao','conteudo'])<>'{}'::jsonb THEN RAISE EXCEPTION 'invalid_import_item' USING ERRCODE='22023'; END IF;
  IF jsonb_typeof(d->'ano_letivo_id') IS DISTINCT FROM 'string'
   OR jsonb_typeof(d->'curso_matriz_id') IS DISTINCT FROM 'string'
   OR jsonb_typeof(d->'trimestre') IS DISTINCT FROM 'number'
   OR coalesce(d->>'trimestre','') !~ '^[1-3]$'
   OR jsonb_typeof(d->'duracao') IS DISTINCT FROM 'number'
   OR coalesce(d->>'duracao','') !~ '^[0-9]{1,3}$'
   OR jsonb_typeof(d->'titulo') IS DISTINCT FROM 'string'
   OR jsonb_typeof(d->'serie') IS DISTINCT FROM 'string'
   OR (d ? 'tipo_prova' AND jsonb_typeof(d->'tipo_prova') IS DISTINCT FROM 'string')
  THEN RAISE EXCEPTION 'invalid_import_data' USING ERRCODE='22023'; END IF;
  fingerprint:=encode(sha256(convert_to(d::text,'UTF8')),'hex');
  SELECT * INTO r FROM public.provas_pedagogicas p WHERE p.escola_id=p_escola AND p.importacao_chave=chave;
  IF FOUND THEN
   IF r.importacao_hash IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION 'import_key_conflict' USING ERRCODE='23505'; END IF;
   prova_id:=r.id; criada:=false; RETURN NEXT; CONTINUE;
  END IF;
  SELECT * INTO ctx FROM provas_private.provas_import_contexto(p_escola,(d->>'ano_letivo_id')::uuid,(d->>'curso_matriz_id')::uuid) c WHERE c.trimestre=(d->>'trimestre')::integer;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid_academic_context' USING ERRCODE='42501'; END IF;
  PERFORM provas_private.provas_validar_blocos(d->'conteudo');
  IF d ? 'apresentacao' AND (jsonb_typeof(d->'apresentacao') IS DISTINCT FROM 'string' OR d->>'apresentacao' NOT IN ('automatica','compacta','espacosa')) THEN RAISE EXCEPTION 'invalid_apresentacao' USING ERRCODE='22023'; END IF;
  v_max:=provas_private.provas_cotacao_max(p_escola,ctx.ano_letivo_id,ctx.curso_matriz_id,ctx.trimestre);
  IF v_max IS NULL THEN RAISE EXCEPTION 'unavailable_exam_scale' USING ERRCODE='22023'; END IF;
  PERFORM provas_private.provas_validar_cotacao(d->'conteudo',v_max);
  INSERT INTO public.provas_pedagogicas(escola_id,autor_id,autor_tipo,importacao_chave,importacao_hash,ano_letivo_id,curso_matriz_id,tipo_prova,apresentacao,titulo,classe,disciplina,ano_lectivo,trimestre,duracao,serie,conteudo)
   VALUES(p_escola,NULL,'sistema',chave,fingerprint,ctx.ano_letivo_id,ctx.curso_matriz_id,coalesce(d->>'tipo_prova','trimestral'),coalesce(d->>'apresentacao','automatica'),d->>'titulo',ctx.classe,ctx.disciplina,ctx.ano_lectivo,ctx.trimestre,(d->>'duracao')::smallint,d->>'serie',d->'conteudo')
   ON CONFLICT (escola_id,importacao_chave) WHERE importacao_chave IS NOT NULL DO NOTHING RETURNING * INTO r;
  criada:=FOUND;
  IF NOT criada THEN
   SELECT * INTO STRICT r FROM public.provas_pedagogicas p WHERE p.escola_id=p_escola AND p.importacao_chave=chave;
   IF r.importacao_hash IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION 'import_key_conflict' USING ERRCODE='23505'; END IF;
  END IF;
  prova_id:=r.id; RETURN NEXT;
 END LOOP;
END;
$import$;
REVOKE ALL ON FUNCTION provas_private.provas_importar_sistema(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
