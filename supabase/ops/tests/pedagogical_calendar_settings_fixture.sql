-- Empty disposable PG17 only; session/capability/polo doubles are explicit.
ALTER TYPE public.tipo_evento_calendario ADD VALUE 'EVENTO_ESCOLA';
ALTER TABLE public.calendario_eventos ADD COLUMN updated_by uuid;
ALTER TABLE public.turmas ADD COLUMN ano_letivo integer;
CREATE SCHEMA klasse_private; CREATE SCHEMA cc_security;
CREATE TABLE public.escola_polos(id uuid PRIMARY KEY,escola_id uuid,ativo boolean);
CREATE TABLE public.escola_user_polos(escola_id uuid,user_id uuid,polo_id uuid,PRIMARY KEY(escola_id,user_id,polo_id));
CREATE TABLE cc_security.enforced_schools(escola_id uuid PRIMARY KEY,enabled boolean);
CREATE FUNCTION cc_security.is_enforced(uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT coalesce((SELECT enabled FROM cc_security.enforced_schools WHERE escola_id=$1),false) $$;
CREATE FUNCTION cc_security.allowed_turma(uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('test.allowed_turma',true),'true')='true' $$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('test.live',true),''),'true')='true' $$;
CREATE FUNCTION klasse_private.is_pedagogical_principal() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT EXISTS(SELECT 1 FROM public.escola_users WHERE escola_id=public.current_tenant_escola_id() AND user_id=auth.uid() AND papel='diretor_pedagogico') $$;
CREATE FUNCTION public.klasse_institutional_membership_authority(p_school uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN p_school=public.current_tenant_escola_id() AND public.klasse_auth_session_live()
 AND klasse_private.is_pedagogical_principal() AND coalesce(nullif(current_setting('test.capable',true),''),'true')='true'
 THEN jsonb_build_object('school_id',p_school,'user_id',auth.uid(),'membership_role','diretor_pedagogico',
 'capabilities',jsonb_build_array('calendar.read','calendar.manage')) END
$$;
GRANT USAGE ON SCHEMA klasse_private,cc_security TO authenticated;
ALTER TABLE public.calendario_eventos ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.calendario_eventos TO authenticated;
CREATE POLICY fixture_tenant ON public.calendario_eventos TO authenticated USING(escola_id=public.current_tenant_escola_id()) WITH CHECK(escola_id=public.current_tenant_escola_id());
CREATE POLICY fixture_live ON public.calendario_eventos AS RESTRICTIVE FOR ALL TO authenticated USING(public.klasse_auth_session_live()) WITH CHECK(public.klasse_auth_session_live());
CREATE POLICY fixture_insert_fence ON public.calendario_eventos AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK(NOT klasse_private.is_pedagogical_principal());
CREATE POLICY fixture_update_fence ON public.calendario_eventos AS RESTRICTIVE FOR UPDATE TO authenticated USING(NOT klasse_private.is_pedagogical_principal()) WITH CHECK(NOT klasse_private.is_pedagogical_principal());
CREATE POLICY fixture_delete_fence ON public.calendario_eventos AS RESTRICTIVE FOR DELETE TO authenticated USING(NOT klasse_private.is_pedagogical_principal());
INSERT INTO public.escolas(id,nome) VALUES(aid(1),'Synthetic school'),(aid(2),'Foreign school');
INSERT INTO public.escola_users VALUES(aid(1),aid(11),'diretor_pedagogico'),(aid(1),aid(12),'admin'),(aid(2),aid(13),'diretor_pedagogico');
INSERT INTO public.anos_letivos(id,escola_id,ano,data_inicio,data_fim,ativo) VALUES(aid(101),aid(1),2026,'2026-09-01','2027-07-31',true),(aid(102),aid(1),2025,'2025-09-01','2026-07-31',false);
INSERT INTO public.escola_polos VALUES(aid(201),aid(1),true),(aid(202),aid(1),true);
INSERT INTO public.escola_user_polos VALUES(aid(1),aid(11),aid(201)),(aid(1),aid(11),aid(202));
INSERT INTO cc_security.enforced_schools VALUES(aid(1),true);
INSERT INTO public.calendarios_oficiais_anos VALUES(2026,'2026-09-01','2027-07-31','fixture-MED','PUBLICADO');
INSERT INTO public.calendario_templates(id,ano_base,calendario_canonico_ano,data_inicio,data_fim,versao_documento,estado,is_oficial)
 VALUES(aid(301),2026,2026,'2026-09-01','2027-07-31','fixture-MED','PUBLICADO',true);
INSERT INTO public.calendario_template_items(id,template_id,tipo,numero,data_inicio,data_fim,peso) VALUES
 (aid(311),aid(301),'PERIODO_LETIVO',1,'2026-09-01','2026-12-15',33),
 (aid(312),aid(301),'PERIODO_LETIVO',2,'2027-01-01','2027-03-31',33),
 (aid(313),aid(301),'PERIODO_LETIVO',3,'2027-04-01','2027-07-31',34);
INSERT INTO public.periodos_letivos(id,escola_id,ano_letivo_id,tipo,numero,data_inicio,data_fim,peso,source_template_id,source_item_id,source_version)
 SELECT aid(400+i.numero),aid(1),aid(101),'TRIMESTRE',i.numero,i.data_inicio,i.data_fim,i.peso,aid(301),i.id,'fixture-MED' FROM public.calendario_template_items i;
