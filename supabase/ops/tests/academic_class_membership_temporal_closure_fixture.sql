-- Dedicated phase 2c closure fixture, applied after phase2b assertions pass.
-- Actual core/wrapper and MED-calendar/window contracts; auth and polo object
-- authority below are explicit synthetic doubles, never hosted grants.
ALTER TABLE public.anos_letivos ADD COLUMN data_inicio date, ADD COLUMN data_fim date;
ALTER TABLE public.periodos_letivos ADD COLUMN source_template_id uuid, ADD COLUMN source_item_id uuid,
 ADD COLUMN source_version integer, ADD COLUMN numero smallint, ADD COLUMN peso numeric, ADD COLUMN trava_notas_em timestamptz;
CREATE TABLE public.calendario_templates(id uuid PRIMARY KEY,ano_base integer,calendario_canonico_ano integer,
 is_oficial boolean,estado text,versao_documento integer,data_inicio date,data_fim date);
CREATE TABLE public.calendario_template_items(id uuid PRIMARY KEY,template_id uuid,tipo text,numero smallint,data_inicio date,data_fim date,peso numeric);
CREATE TABLE public.calendarios_oficiais_anos(ano_base integer PRIMARY KEY,estado text,versao_documento integer,data_inicio date,data_fim date);
ALTER TABLE public.frequencia_status_periodo ALTER COLUMN id SET DEFAULT gen_random_uuid(),
 ADD COLUMN aulas_previstas integer, ADD COLUMN presencas integer, ADD COLUMN faltas integer, ADD COLUMN atrasos integer,
 ADD COLUMN percentual_presenca numeric, ADD COLUMN frequencia_min_percent integer, ADD COLUMN abaixo_minimo boolean, ADD COLUMN updated_at timestamptz,
 ADD CONSTRAINT qa_summary_unique UNIQUE(escola_id,turma_id,periodo_letivo_id,aluno_id);
CREATE TABLE public.audit_logs(escola_id uuid,actor_id uuid,action text,entity text,entity_id text,portal text,details jsonb);
CREATE FUNCTION public.user_has_role_in_school(p_school uuid,p_roles text[]) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT p_school=public.current_tenant_escola_id() AND current_setting('qa.role',true)=ANY(p_roles)
$$;
CREATE FUNCTION klasse_private.pedagogical_closure_object_scope(p_school uuid,p_year uuid,p_classes uuid[],p_matriculas uuid[],p_live boolean)
RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT p_school=public.current_tenant_escola_id() AND public.klasse_auth_session_live()
 AND current_setting('qa.role',true)='diretor_pedagogico' AND current_setting('qa.cap',true)='true'
 AND cardinality(p_classes)=1 AND p_classes[1]::text=current_setting('qa.class',true)
$$;
CREATE FUNCTION klasse_private.has_academic_capability(p_school uuid,p_cap text) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT p_school=public.current_tenant_escola_id() AND current_setting('qa.role',true)='diretor_pedagogico'
 AND current_setting('qa.cap',true)='true' AND p_cap='academic.close'
$$;
CREATE OR REPLACE FUNCTION klasse_private.pedagogical_closure_scope(p_school uuid, p_year uuid, p_turmas uuid[], p_matriculas uuid[])
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT klasse_private.pedagogical_closure_object_scope(p_school,p_year,p_turmas,p_matriculas,true)
$function$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_closure_scope(uuid,uuid,uuid[],uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_closure_scope(uuid,uuid,uuid[],uuid[]) TO authenticated;
CREATE OR REPLACE FUNCTION public.academic_grade_deadline(p_end date, p_lock timestamp with time zone)
 RETURNS timestamp with time zone
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  SELECT CASE WHEN p_end IS NULL THEN NULL
    ELSE coalesce(p_lock,((p_end+1)::timestamp AT TIME ZONE 'Africa/Luanda')) END;
$function$;
REVOKE ALL ON FUNCTION public.academic_grade_deadline(date,timestamp with time zone) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.academic_grade_deadline(date,timestamp with time zone) TO service_role,authenticated;
CREATE OR REPLACE FUNCTION public.academic_grade_window_state(p_start date, p_end date, p_lock timestamp with time zone, p_at timestamp with time zone)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  SELECT CASE
    WHEN p_start IS NULL OR p_end IS NULL OR p_start>p_end OR p_at IS NULL THEN 'unconfigured'
    WHEN (p_at AT TIME ZONE 'Africa/Luanda')::date<p_start THEN 'future'
    WHEN p_at>=public.academic_grade_deadline(p_end,p_lock)
      THEN CASE WHEN p_lock IS NOT NULL AND p_lock<=p_at THEN 'locked' ELSE 'past' END
    ELSE 'current' END;
$function$;
REVOKE ALL ON FUNCTION public.academic_grade_window_state(date,date,timestamp with time zone,timestamp with time zone) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.academic_grade_window_state(date,date,timestamp with time zone,timestamp with time zone) TO service_role,authenticated;

CREATE TRIGGER a_00_lock_matricula_academic_evidence BEFORE INSERT OR UPDATE ON public.frequencia_status_periodo
 FOR EACH ROW EXECUTE FUNCTION public.lock_matricula_for_academic_evidence_v1();
-- Reproduce the actual predecessor table ACL exactly in this disposable DB.
REVOKE ALL ON public.frequencia_status_periodo FROM anon,authenticated,service_role;
GRANT ALL ON public.frequencia_status_periodo TO anon,authenticated,service_role;
GRANT SELECT ON public.turmas,public.anos_letivos,public.periodos_letivos,public.calendario_templates,
 public.calendario_template_items,public.calendarios_oficiais_anos,public.matriculas,public.configuracoes_escola TO authenticated;
GRANT INSERT,SELECT ON public.audit_logs TO authenticated;
CREATE POLICY qa_summary_admin_insert ON public.frequencia_status_periodo FOR INSERT TO authenticated
 WITH CHECK(escola_id=public.current_tenant_escola_id() AND current_setting('qa.role',true)='admin_escola');
CREATE POLICY qa_summary_admin_update ON public.frequencia_status_periodo FOR UPDATE TO authenticated
 USING(escola_id=public.current_tenant_escola_id() AND current_setting('qa.role',true)='admin_escola')
 WITH CHECK(escola_id=public.current_tenant_escola_id() AND current_setting('qa.role',true)='admin_escola');
CREATE POLICY qa_summary_admin_delete ON public.frequencia_status_periodo FOR DELETE TO authenticated
 USING(escola_id=public.current_tenant_escola_id() AND current_setting('qa.role',true)='admin_escola');

DO $seed$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; y uuid:='00000000-0000-4000-8000-000000000002';
 d uuid:='00000000-0000-4000-8000-000000000050'; e uuid:='00000000-0000-4000-8000-000000000070';
 p uuid:='00000000-0000-4000-8000-000000000010'; u uuid:='00000000-0000-4000-8000-000000000009';
 md uuid:='00000000-0000-4000-8000-000000000071'; sd uuid:='00000000-0000-4000-8000-000000000072';
 me uuid:='00000000-0000-4000-8000-000000000073'; se uuid:='00000000-0000-4000-8000-000000000074';
 dd uuid:='00000000-0000-4000-8000-000000000075'; de uuid:='00000000-0000-4000-8000-000000000076';
 day date:=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date-2;
 profile uuid:=gen_random_uuid(); item uuid:=gen_random_uuid(); yr int:=extract(year from day);
BEGIN
 UPDATE public.anos_letivos SET data_inicio=day-30,data_fim=day+30 WHERE id=y;
 INSERT INTO public.calendarios_oficiais_anos VALUES(yr,'PUBLICADO',1,day-30,day+30);
 INSERT INTO public.calendario_templates VALUES(profile,yr,yr,true,'PUBLICADO',1,day-30,day+30);
 INSERT INTO public.calendario_template_items VALUES(item,profile,'PERIODO_LETIVO',1,day-10,day+5,1);
 UPDATE public.periodos_letivos SET source_template_id=profile,source_item_id=item,source_version=1,numero=1,
 peso=1,trava_notas_em=statement_timestamp()-interval '1 day' WHERE id=p;
 INSERT INTO public.turmas VALUES(e,s,y,y,yr,'ativo','ABERTO'),('00000000-0000-4000-8000-000000000081',s,y,y,yr,'ativo','ABERTO');
 INSERT INTO public.turma_disciplinas VALUES(dd,s,d),(de,s,e);
 INSERT INTO public.matriculas(id,escola_id,aluno_id,turma_id,session_id,ano_letivo)
 VALUES(md,s,sd,d,y,yr),(me,s,se,e,y,yr);
 INSERT INTO public.aulas VALUES
 ('00000000-0000-4000-8000-000000000077',s,dd,day,NULL,time '10:00',NULL,NULL,u),
 ('00000000-0000-4000-8000-000000000078',s,dd,day,NULL,time '10:00',NULL,NULL,u);
 INSERT INTO public.frequencias VALUES
 ('00000000-0000-4000-8000-000000000079',s,md,'00000000-0000-4000-8000-000000000077',day,p,'presente'),
 ('00000000-0000-4000-8000-000000000080',s,md,'00000000-0000-4000-8000-000000000078',day,p,'justificada');
END $seed$;
CREATE TABLE internal.qa_closure_existing_summary AS SELECT to_jsonb(f) AS row_data FROM public.frequencia_status_periodo f;
