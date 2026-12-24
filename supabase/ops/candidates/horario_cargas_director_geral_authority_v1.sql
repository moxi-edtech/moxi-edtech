-- Forward-only operation-local Director Geral fill-missing authority.
-- No replay; verified identical installed predecessor on production and QA.
-- No change to global role aliases, RLS, other writers or grants.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $patch$
DECLARE
 target constant regprocedure:=to_regprocedure('public.horario_auto_configurar_cargas(uuid,uuid,text,boolean)');
 previous pg_proc%ROWTYPE;
 afterwards pg_proc%ROWTYPE;
 old_block constant text:=$old$  v_user_role text;
begin
  select current_setting('request.jwt.claims', true)::jsonb ->> 'role' into v_user_role;

  if v_user_role not in ('admin', 'super_admin', 'global_admin') and not public.is_escola_admin(p_escola_id) then
    raise exception 'Sem permissão para auto-configurar cargas.';
  end if;

  if not public.has_access_to_escola_fast(p_escola_id) then
    raise exception 'Escola não autorizada para o usuário.';
  end if;

$old$;
 new_block constant text:=$new$  v_user_role text;
  v_authority jsonb;
  v_membership text;
  v_legacy_admin boolean;
  v_director_fill boolean;
begin
  -- The current school membership, not the portal label or caller's role,
  -- authorizes this particular academic operation.
  v_authority := klasse_private.institutional_membership_context(p_escola_id, true, NULL);
  if auth.uid() is null or v_authority->>'user_id' is distinct from auth.uid()::text
     or v_authority->>'school_id' is distinct from p_escola_id::text then
    raise exception 'Sem permissão para auto-configurar cargas.' using errcode = '42501';
  end if;
  v_membership := v_authority->>'membership_role';
  select current_setting('request.jwt.claims', true)::jsonb ->> 'role' into v_user_role;
  -- Preserve the former admin and explicit global paths, but require a live
  -- verified identity. Never trust an unverified global claim.
  v_legacy_admin := coalesce(public.is_escola_admin(p_escola_id)
    or (v_authority->>'global_actor' = 'true'
      and v_user_role in ('admin', 'super_admin', 'global_admin')), false);
  -- The existing API admits these two Director Geral representations.
  -- This grants ONLY the fill-missing operation, never overwrite or admin.
  v_director_fill := coalesce(v_membership in ('diretor', 'admin_financeiro')
    and v_authority->>'global_actor' = 'false'
    and p_overwrite is false and p_strategy = 'preset_then_default', false);
  if not (v_legacy_admin or v_director_fill) then
    raise exception 'Sem permissão para auto-configurar cargas.' using errcode = '42501';
  end if;
  if v_legacy_admin and not v_director_fill and public.has_access_to_escola_fast(p_escola_id) is distinct from true then
    raise exception 'Escola não autorizada para o usuário.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.turmas t where t.id = p_turma_id and t.escola_id = p_escola_id) then
    raise exception 'Turma não encontrada.' using errcode = '42501';
  end if;

$new$;
 old_join constant text:='join public.curso_matriz cm on cm.id = td.curso_matriz_id';
 new_join constant text:='join public.curso_matriz cm on cm.id = td.curso_matriz_id and cm.escola_id = td.escola_id';
 old_hash constant text:='fb702cf695071b731c0f57aa9dcbc310';
 new_hash constant text:='18b11b0a56e1d780fe9f1354240595ae';
 definition text;
BEGIN
 IF target IS NULL THEN RAISE EXCEPTION 'CARGAS_CONTRACT_MISSING'; END IF;
 SELECT * INTO STRICT previous FROM pg_proc WHERE oid=target;
 IF previous.proowner <> 'postgres'::regrole OR NOT previous.prosecdef
 OR previous.proconfig IS DISTINCT FROM ARRAY['search_path=public']
 OR has_function_privilege('anon',target,'EXECUTE')
 OR NOT has_function_privilege('authenticated',target,'EXECUTE')
 OR NOT has_function_privilege('service_role',target,'EXECUTE')
 THEN RAISE EXCEPTION 'CARGAS_CONTRACT_ACL_DRIFT'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc
     WHERE oid=to_regprocedure('klasse_private.institutional_membership_context(uuid,boolean,text[])'))
     IS DISTINCT FROM '491971b62428546b0a8c7958005b1f07'
 THEN RAISE EXCEPTION 'CARGAS_AUTHORITY_DRIFT'; END IF;
 IF md5(previous.prosrc)=new_hash THEN RETURN; END IF;
 IF md5(previous.prosrc)<>old_hash
 OR (length(previous.prosrc)-length(replace(previous.prosrc,old_block,'')))/length(old_block)<>1
 OR (length(previous.prosrc)-length(replace(previous.prosrc,old_join,'')))/length(old_join)<>1
 THEN RAISE EXCEPTION 'CARGAS_PREDECESSOR_DRIFT'; END IF;
 SELECT pg_get_functiondef(target) INTO STRICT definition;
 EXECUTE replace(replace(definition,old_block,new_block),old_join,new_join);
 SELECT * INTO STRICT afterwards FROM pg_proc WHERE oid=target;
 IF md5(afterwards.prosrc)<>new_hash OR afterwards.proowner<>previous.proowner
 OR afterwards.proacl IS DISTINCT FROM previous.proacl OR afterwards.prosecdef<>previous.prosecdef
 OR afterwards.proconfig IS DISTINCT FROM previous.proconfig
 THEN RAISE EXCEPTION 'CARGAS_CONTRACT_DRIFT'; END IF;
END $patch$;
COMMIT;
