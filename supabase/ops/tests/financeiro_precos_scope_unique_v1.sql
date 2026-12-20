-- PostgreSQL 17 standalone regression: all four scopes, different tenant/year,
-- ON CONFLICT inference with NULL values, preserve unrelated values.
BEGIN;
CREATE TEMP TABLE pricing_scope_fixture (
 id uuid DEFAULT gen_random_uuid() PRIMARY KEY, escola_id uuid NOT NULL, ano_letivo int NOT NULL,
 curso_id uuid, classe_id uuid, valor_matricula numeric NOT NULL DEFAULT 0, valor_mensalidade numeric NOT NULL DEFAULT 0,
 UNIQUE NULLS NOT DISTINCT(escola_id,ano_letivo,curso_id,classe_id)
);
DO $$
DECLARE s uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); r record;
BEGIN
 FOR r IN SELECT * FROM (VALUES(NULL::uuid,NULL::uuid),(c,NULL::uuid),(NULL::uuid,l),(c,l)) v(curso,classe)
 LOOP
  INSERT INTO pricing_scope_fixture(escola_id,ano_letivo,curso_id,classe_id,valor_matricula,valor_mensalidade) VALUES(s,2026,r.curso,r.classe,2500,15000);
  BEGIN
   INSERT INTO pricing_scope_fixture(escola_id,ano_letivo,curso_id,classe_id) VALUES(s,2026,r.curso,r.classe);
   RAISE EXCEPTION 'DUPLICATE_ACCEPTED';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  INSERT INTO pricing_scope_fixture(escola_id,ano_letivo,curso_id,classe_id,valor_mensalidade) VALUES(s,2026,r.curso,r.classe,16000)
   ON CONFLICT(escola_id,ano_letivo,curso_id,classe_id) DO UPDATE SET valor_mensalidade=excluded.valor_mensalidade;
 END LOOP;
 INSERT INTO pricing_scope_fixture(escola_id,ano_letivo) VALUES(other,2026),(s,2027);
 IF (SELECT count(*) FROM pricing_scope_fixture)<>6 OR (SELECT count(*) FROM pricing_scope_fixture WHERE escola_id=s AND ano_letivo=2026 AND valor_matricula=2500 AND valor_mensalidade=16000)<>4 THEN RAISE EXCEPTION 'PRICE_SCOPE_REGRESSION'; END IF;
END $$;
ROLLBACK;
