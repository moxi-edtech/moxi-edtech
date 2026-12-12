-- Incremental candidate; do not replay migration history.
-- alunos is authoritative; profiles is a compatibility projection for linked students.
BEGIN;
CREATE OR REPLACE FUNCTION internal.sync_student_civil_projection_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $$
DECLARE v_profile public.profiles%ROWTYPE;
BEGIN
 IF NEW.deleted_at IS NOT NULL OR NEW.profile_id IS NULL THEN RETURN NEW; END IF;
 IF TG_OP = 'UPDATE' THEN
   IF (NEW.profile_id,NEW.deleted_at,NEW.naturalidade,NEW.provincia,NEW.encarregado_relacao)
      IS NOT DISTINCT FROM (OLD.profile_id,OLD.deleted_at,OLD.naturalidade,OLD.provincia,OLD.encarregado_relacao)
   THEN RETURN NEW; END IF;
 END IF;
 -- Never elevate the originating writer. Fail atomically if the profile is inaccessible
 -- or the link does not identify an active student profile in the exact same tenant.
 SELECT * INTO v_profile FROM public.profiles
 WHERE user_id=NEW.profile_id AND escola_id=NEW.escola_id
   AND role::text='aluno' AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_CIVIL_PROJECTION_LINK_INVALID' USING ERRCODE='42501'; END IF;
 IF (v_profile.naturalidade,v_profile.provincia,v_profile.encarregado_relacao)
    IS DISTINCT FROM (NEW.naturalidade,NEW.provincia,NEW.encarregado_relacao) THEN
   UPDATE public.profiles SET naturalidade=NEW.naturalidade,provincia=NEW.provincia,
      encarregado_relacao=NEW.encarregado_relacao
   WHERE user_id=NEW.profile_id AND escola_id=NEW.escola_id
     AND role::text='aluno' AND deleted_at IS NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_CIVIL_PROJECTION_WRITE_DENIED' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.sync_student_civil_projection_v1() FROM PUBLIC, anon, authenticated;

-- Read-only guard: must see the canonical record even when the profile owner cannot
-- read alunos through RLS. No exposed RPC, no writes or returned personal data.
CREATE OR REPLACE FUNCTION internal.guard_student_civil_projection_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF (NEW.naturalidade,NEW.provincia,NEW.encarregado_relacao)
    IS NOT DISTINCT FROM (OLD.naturalidade,OLD.provincia,OLD.encarregado_relacao) THEN RETURN NEW; END IF;
 IF EXISTS (SELECT 1 FROM public.alunos a WHERE a.profile_id=NEW.user_id
      AND a.escola_id=NEW.escola_id AND a.deleted_at IS NULL
      AND (a.naturalidade,a.provincia,a.encarregado_relacao)
        IS DISTINCT FROM (NEW.naturalidade,NEW.provincia,NEW.encarregado_relacao)) THEN
   RAISE EXCEPTION 'STUDENT_CIVIL_FIELDS_CANONICAL_WRITE_REQUIRED' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_student_civil_projection_v1() FROM PUBLIC, anon, authenticated;

-- Existing triggers and policies stay enabled.
DROP TRIGGER IF EXISTS trg_student_civil_projection_v1 ON public.alunos;
CREATE TRIGGER trg_student_civil_projection_v1
 AFTER INSERT OR UPDATE OF profile_id,deleted_at,naturalidade,provincia,encarregado_relacao
 ON public.alunos FOR EACH ROW EXECUTE FUNCTION internal.sync_student_civil_projection_v1();
DROP TRIGGER IF EXISTS trg_guard_student_civil_projection_v1 ON public.profiles;
CREATE TRIGGER trg_guard_student_civil_projection_v1
 BEFORE UPDATE OF naturalidade,provincia,encarregado_relacao
 ON public.profiles FOR EACH ROW EXECUTE FUNCTION internal.guard_student_civil_projection_v1();

-- Existing data: never silently destroy nonempty profile data. Abort on any conflicting
-- nonempty mirror or invalid linked profile, then review under the normal identity workflow.
DO $$
BEGIN
 IF EXISTS (
   SELECT 1 FROM public.alunos a LEFT JOIN public.profiles p ON p.user_id=a.profile_id
   WHERE a.deleted_at IS NULL AND a.profile_id IS NOT NULL
   AND (p.user_id IS NULL OR p.escola_id IS DISTINCT FROM a.escola_id
        OR p.role::text IS DISTINCT FROM 'aluno' OR p.deleted_at IS NOT NULL
        OR (nullif(btrim(p.naturalidade),'') IS NOT NULL AND p.naturalidade IS DISTINCT FROM a.naturalidade)
        OR (nullif(btrim(p.provincia),'') IS NOT NULL AND p.provincia IS DISTINCT FROM a.provincia)
        OR (nullif(btrim(p.encarregado_relacao),'') IS NOT NULL AND p.encarregado_relacao IS DISTINCT FROM a.encarregado_relacao))
 ) THEN RAISE EXCEPTION 'STUDENT_CIVIL_PROJECTION_REVIEW_REQUIRED'; END IF;
END $$;
UPDATE public.profiles p SET naturalidade=a.naturalidade,provincia=a.provincia,encarregado_relacao=a.encarregado_relacao
 FROM public.alunos a
 WHERE a.profile_id=p.user_id AND a.escola_id=p.escola_id
   AND a.deleted_at IS NULL AND p.deleted_at IS NULL AND p.role::text='aluno'
   AND (p.naturalidade,p.provincia,p.encarregado_relacao)
       IS DISTINCT FROM (a.naturalidade,a.provincia,a.encarregado_relacao);
COMMIT;
