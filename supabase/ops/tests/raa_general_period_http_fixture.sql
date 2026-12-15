-- EMPTY disposable Supabase only. Minimal synthetic tables and fixture RLS;
-- genuine GoTrue sessions, actual installed authority definitions and actual
-- candidate RPC. NOT a proof of every deployed RLS policy or official PDF.
DO $$ BEGIN
 IF current_database()<>'postgres' OR to_regclass('public.turma_disciplinas') IS NOT NULL OR to_regclass('public.escola_users') IS NOT NULL
 THEN RAISE EXCEPTION 'RAA_EMPTY_DISPOSABLE_SUPABASE_REQUIRED'; END IF;
 IF current_setting('server_version_num')::integer/10000<>17 THEN RAISE EXCEPTION 'PG17_REQUIRED'; END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS internal;
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,role text,escola_id uuid,current_escola_id uuid,created_at timestamptz DEFAULT now(),deleted_at timestamptz);
CREATE TABLE public.escola_usuarios(escola_id uuid,user_id uuid,created_at timestamptz DEFAULT now());
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,papel text,created_at timestamptz DEFAULT now(),PRIMARY KEY(escola_id,user_id));
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid NOT NULL,ano_letivo_id uuid NOT NULL,ano_letivo integer NOT NULL);
CREATE TABLE public.turma_disciplinas(id uuid PRIMARY KEY,escola_id uuid NOT NULL,turma_id uuid NOT NULL,avaliacao_modelo_snapshot jsonb NOT NULL);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid NOT NULL,turma_id uuid NOT NULL,session_id uuid NOT NULL,ano_letivo integer NOT NULL);
CREATE TABLE public.periodos_letivos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,ano_letivo_id uuid NOT NULL,tipo text,numero integer);
CREATE TABLE public.avaliacoes(id uuid PRIMARY KEY,escola_id uuid NOT NULL,turma_disciplina_id uuid NOT NULL,ano_letivo integer,trimestre integer,tipo text,periodo_letivo_id uuid);
CREATE TABLE public.notas(id uuid PRIMARY KEY,escola_id uuid NOT NULL,avaliacao_id uuid NOT NULL,matricula_id uuid NOT NULL,valor numeric(6,2),is_isento boolean DEFAULT false,UNIQUE(avaliacao_id,matricula_id));
-- Exact catalog definitions, verified against homologation on 2026-12-14.
CREATE OR REPLACE FUNCTION public.safe_auth_uid()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_sub text;
BEGIN
  v_sub := nullif(current_setting('request.jwt.claim.sub', true), '');
  IF v_sub IS NOT NULL THEN
    BEGIN
      RETURN v_sub::uuid;
    EXCEPTION WHEN others THEN
      v_sub := NULL;
    END;
  END IF;

  BEGIN
    v_sub := nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub';
    RETURN v_sub::uuid;
  EXCEPTION WHEN others THEN
    RETURN NULL;
  END;
END;
$function$;

CREATE OR REPLACE FUNCTION public.current_tenant_escola_id()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_claims jsonb := '{}'::jsonb;
  v_escola uuid := null;
  v_profile_escola uuid := null;
  v_uid uuid := public.safe_auth_uid();
BEGIN
  begin
    v_claims := current_setting('request.jwt.claims', true)::jsonb;
  exception when others then
    v_claims := '{}'::jsonb;
  end;

  if (v_claims ? 'escola_id') then
    begin
      v_escola := nullif(v_claims->>'escola_id', '')::uuid;
    exception when others then
      v_escola := null;
    end;
    if v_escola is not null then
      return v_escola;
    end if;
  end if;

  if (v_claims ? 'app_metadata') and ((v_claims->'app_metadata') ? 'escola_id') then
    begin
      v_escola := nullif((v_claims->'app_metadata')->>'escola_id', '')::uuid;
    exception when others then
      v_escola := null;
    end;
    if v_escola is not null then
      return v_escola;
    end if;
  end if;

  if v_uid is not null then
    begin
      select coalesce(p.current_escola_id, p.escola_id)::uuid
        into v_profile_escola
      from public.profiles p
      where p.user_id = v_uid
      order by p.created_at desc
      limit 1;
    exception when others then
      v_profile_escola := null;
    end;

    if v_profile_escola is not null then
      begin
        select eu.escola_id::uuid
          into v_escola
        from public.escola_usuarios eu
        where eu.user_id = v_uid
          and eu.escola_id = v_profile_escola
        order by eu.created_at nulls first
        limit 1;
      exception when others then
        v_escola := null;
      end;

      if v_escola is not null then
        return v_escola;
      end if;

      begin
        select eu.escola_id::uuid
          into v_escola
        from public.escola_users eu
        where eu.user_id = v_uid
          and eu.escola_id = v_profile_escola
        order by eu.created_at nulls first
        limit 1;
      exception when others then
        v_escola := null;
      end;

      if v_escola is not null then
        return v_escola;
      end if;
    end if;

    begin
      select eu.escola_id::uuid
        into v_escola
      from public.escola_usuarios eu
      where eu.user_id = v_uid
      order by eu.created_at nulls first
      limit 1;
    exception when others then
      v_escola := null;
    end;

    if v_escola is not null then
      return v_escola;
    end if;

    begin
      select eu.escola_id::uuid
        into v_escola
      from public.escola_users eu
      where eu.user_id = v_uid
      order by eu.created_at nulls first
      limit 1;
    exception when others then
      v_escola := null;
    end;

    if v_escola is not null then
      return v_escola;
    end if;
  end if;

  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.is_super_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.role='super_admin' AND p.deleted_at IS NULL)
$function$;

CREATE OR REPLACE FUNCTION internal.klasse_grade_staff(p_escola uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select coalesce(p_escola = public.current_tenant_escola_id(), false)
 and (public.is_super_admin() or exists (
   select 1 from public.escola_users eu where eu.escola_id=p_escola and eu.user_id=(select auth.uid())
   and eu.papel::text in ('admin','admin_escola','staff_admin','diretor','diretor_pedagogico','secretaria','admin_secretaria','admin_secretario','admin_financeiro','secretaria_financeiro')
 ));
$function$;

DO $$ BEGIN
 IF md5(pg_get_functiondef('internal.klasse_grade_staff(uuid)'::regprocedure))<>'af263dc1eb73324ab1b335dbdd411486'
 THEN RAISE EXCEPTION 'RAA_STAFF_AUTHORITY_DIGEST_CHANGED'; END IF;
END $$;
GRANT USAGE ON SCHEMA internal TO authenticated;
REVOKE ALL ON FUNCTION internal.klasse_grade_staff(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.klasse_grade_staff(uuid) TO authenticated;
-- Fixture row visibility is deliberately explicit, not copied/claimed to be
-- all production policies. No grants on the private identity tables to users.
REVOKE ALL ON public.profiles,public.escola_usuarios,public.escola_users FROM PUBLIC,anon,authenticated;
DO $$ DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['turmas','turma_disciplinas','matriculas','periodos_letivos','avaliacoes','notas'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',t);
  EXECUTE format('GRANT SELECT ON public.%I TO authenticated',t);
  EXECUTE format('CREATE POLICY fixture_staff_read ON public.%I FOR SELECT TO authenticated USING (internal.klasse_grade_staff(escola_id))',t);
 END LOOP;
END $$;
CREATE FUNCTION public.raa_http_fixture_id(p integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('raa-http-synthetic-'||p)::uuid $$;
REVOKE ALL ON FUNCTION public.raa_http_fixture_id(integer) FROM PUBLIC,anon,authenticated;
INSERT INTO public.turmas SELECT raa_http_fixture_id(40+c),raa_http_fixture_id(CASE WHEN c=3 THEN 2 ELSE 1 END),raa_http_fixture_id(CASE WHEN c=3 THEN 12 ELSE 11 END),2026 FROM generate_series(1,3)c;
INSERT INTO public.turma_disciplinas SELECT raa_http_fixture_id(50+c),raa_http_fixture_id(CASE WHEN c=3 THEN 2 ELSE 1 END),raa_http_fixture_id(40+c),
 jsonb_build_object('version',1,'tipo','trimestral','estado','resolvido','regras',jsonb_build_object('raa_profile',CASE WHEN c=2 THEN 'exam_class' ELSE 'transition' END),
 'formula',jsonb_build_object('raa_106_26_periods',jsonb_build_object('1',two,'2',two,'3',CASE WHEN c=2 THEN '[{"code":"MAC","peso":100,"ativo":true}]'::jsonb ELSE two END)))
 FROM generate_series(1,3)c CROSS JOIN (SELECT '[{"code":"MAC","peso":50,"ativo":true},{"code":"NPT","peso":50,"ativo":true}]'::jsonb two) p;
INSERT INTO public.matriculas SELECT raa_http_fixture_id(100+c*10+g),escola_id,id,ano_letivo_id,ano_letivo FROM public.turmas CROSS JOIN generate_series(1,3)c CROSS JOIN generate_series(1,2)g WHERE id=raa_http_fixture_id(40+c);
INSERT INTO public.periodos_letivos SELECT raa_http_fixture_id(200+s*10+t),raa_http_fixture_id(s),raa_http_fixture_id(10+s),'TRIMESTRE',t FROM generate_series(1,2)s CROSS JOIN generate_series(1,3)t;
-- Persist retired NPP and an old NPT in exam T3 deliberately. The marked
-- projection must ignore inactive instruments rather than recompute with them.
INSERT INTO public.avaliacoes
 SELECT raa_http_fixture_id(300+c*100+t*10+k),td.escola_id,td.id,2026,t,(ARRAY['MAC','NPT','NPP'])[k],
 raa_http_fixture_id(200+(CASE WHEN c=3 THEN 2 ELSE 1 END)*10+t)
 FROM generate_series(1,3)c CROSS JOIN generate_series(1,3)t CROSS JOIN generate_series(1,3)k
 JOIN public.turma_disciplinas td ON td.id=raa_http_fixture_id(50+c);
INSERT INTO public.notas
 SELECT raa_http_fixture_id(1000+c*100+t*10+k),a.escola_id,a.id,raa_http_fixture_id(100+c*10+1),
 CASE WHEN k=3 THEN 20 WHEN c=2 THEN CASE WHEN t=1 THEN 12 WHEN t=2 THEN 14 WHEN k=1 THEN 13.5 ELSE 20 END
 ELSE CASE WHEN t=1 AND k=1 THEN 10.1 WHEN t=1 THEN 10.9 WHEN t=2 AND k=1 THEN 12 WHEN t=2 THEN 14 WHEN k=1 THEN 14 ELSE 16 END END,false
 FROM generate_series(1,3)c CROSS JOIN generate_series(1,3)t CROSS JOIN generate_series(1,3)k JOIN public.avaliacoes a ON a.id=raa_http_fixture_id(300+c*100+t*10+k);
-- Second pupil: actual zero, missing NPT, and exempt T2. No final average.
INSERT INTO public.notas VALUES
 (raa_http_fixture_id(9001),raa_http_fixture_id(1),raa_http_fixture_id(411),raa_http_fixture_id(112),0,false),
 (raa_http_fixture_id(9002),raa_http_fixture_id(1),raa_http_fixture_id(421),raa_http_fixture_id(112),NULL,true);
