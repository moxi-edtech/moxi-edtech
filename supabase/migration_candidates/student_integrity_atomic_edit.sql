-- Candidate: atomic student/profile edit, after identity engine. No Auth login mutation.
BEGIN;
CREATE FUNCTION public.student_integrity_edit(p_escola_id uuid,p_aluno_id uuid,p_patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path='' AS $$
DECLARE v_student public.alunos%ROWTYPE; v_new public.alunos%ROWTYPE; v_profile public.profiles%ROWTYPE; v_name_only boolean;
BEGIN
 IF auth.uid() IS NULL OR p_escola_id IS NULL OR p_aluno_id IS NULL OR jsonb_typeof(p_patch) IS DISTINCT FROM 'object' THEN
   RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501';
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_patch) k WHERE k NOT IN ('nome','nome_anterior','email','telefone','data_nascimento','sexo','bi_numero','tipo_documento','numero_documento','naturalidade','provincia','pai_nome','mae_nome','nif','endereco','encarregado_email','encarregado_relacao','responsavel','telefone_responsavel','responsavel_financeiro_nome','responsavel_financeiro_nif','mesmo_que_encarregado','status','documentos','campos_extras')) THEN RAISE EXCEPTION 'INVALID_PATCH' USING ERRCODE='22023'; END IF;
 v_name_only:=p_patch?'nome' AND (p_patch-ARRAY['nome','nome_anterior']::text[])='{}'::jsonb;
 IF NOT coalesce(public.user_has_role_in_school(p_escola_id,
   CASE WHEN v_name_only THEN ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin','financeiro','admin_secretaria','admin_secretario','diretor']::text[] ELSE ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin','financeiro']::text[] END),false) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 PERFORM internal.student_identity_fence(p_escola_id);
 SELECT * INTO v_student FROM public.alunos WHERE id=p_aluno_id AND escola_id=p_escola_id AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 IF p_patch?'status' AND coalesce(p_patch->>'status','') NOT IN ('ativo','inativo','suspenso','pendente','trancado','concluido','transferido','desistente') THEN RAISE EXCEPTION 'INVALID_STATUS' USING ERRCODE='22023'; END IF;
 IF v_student.profile_id IS NOT NULL AND (p_patch ?| ARRAY['nome','telefone','data_nascimento','sexo','bi_numero','naturalidade','provincia','nif','encarregado_relacao']) THEN
   SELECT * INTO v_profile FROM public.profiles WHERE user_id=v_student.profile_id FOR UPDATE;
   IF NOT FOUND OR v_profile.deleted_at IS NOT NULL OR v_profile.role::text<>'aluno' OR v_profile.escola_id IS DISTINCT FROM p_escola_id
     OR EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.user_id=v_student.profile_id AND (eu.escola_id<>p_escola_id OR eu.papel<>'aluno'))
     OR EXISTS(SELECT 1 FROM public.alunos other WHERE other.profile_id=v_student.profile_id AND other.id<>v_student.id)
   THEN RAISE EXCEPTION 'IDENTITY_REVIEW_REQUIRED' USING ERRCODE='P0001'; END IF;
 END IF;
 -- Keep the existing audited name operation, but within this very same transaction.
 IF p_patch?'nome' THEN
   PERFORM public.corrigir_nome_aluno_balcao(p_aluno_id,p_escola_id,p_patch->>'nome',p_patch->>'nome_anterior');
 END IF;
 v_new:=jsonb_populate_record(NULL::public.alunos,p_patch-ARRAY['nome','nome_anterior']::text[]);
 IF (p_patch-ARRAY['nome','nome_anterior']::text[])<>'{}'::jsonb THEN
   UPDATE public.alunos a SET
    email=CASE WHEN p_patch ? 'email' THEN v_new.email ELSE a.email END,
    telefone=CASE WHEN p_patch ? 'telefone' THEN v_new.telefone ELSE a.telefone END,
    data_nascimento=CASE WHEN p_patch ? 'data_nascimento' THEN v_new.data_nascimento ELSE a.data_nascimento END,
    sexo=CASE WHEN p_patch ? 'sexo' THEN v_new.sexo ELSE a.sexo END,
    bi_numero=CASE WHEN p_patch ? 'bi_numero' THEN v_new.bi_numero ELSE a.bi_numero END,
    tipo_documento=CASE WHEN p_patch ? 'tipo_documento' THEN v_new.tipo_documento ELSE a.tipo_documento END,
    numero_documento=CASE WHEN p_patch ? 'numero_documento' THEN v_new.numero_documento ELSE a.numero_documento END,
    naturalidade=CASE WHEN p_patch ? 'naturalidade' THEN v_new.naturalidade ELSE a.naturalidade END,
    provincia=CASE WHEN p_patch ? 'provincia' THEN v_new.provincia ELSE a.provincia END,
    pai_nome=CASE WHEN p_patch ? 'pai_nome' THEN v_new.pai_nome ELSE a.pai_nome END,
    mae_nome=CASE WHEN p_patch ? 'mae_nome' THEN v_new.mae_nome ELSE a.mae_nome END,
    nif=CASE WHEN p_patch ? 'nif' THEN v_new.nif ELSE a.nif END,
    endereco=CASE WHEN p_patch ? 'endereco' THEN v_new.endereco ELSE a.endereco END,
    encarregado_email=CASE WHEN p_patch ? 'encarregado_email' THEN v_new.encarregado_email ELSE a.encarregado_email END,
    encarregado_relacao=CASE WHEN p_patch ? 'encarregado_relacao' THEN v_new.encarregado_relacao ELSE a.encarregado_relacao END,
    responsavel=CASE WHEN p_patch ? 'responsavel' THEN v_new.responsavel ELSE a.responsavel END,
    telefone_responsavel=CASE WHEN p_patch ? 'telefone_responsavel' THEN v_new.telefone_responsavel ELSE a.telefone_responsavel END,
    responsavel_financeiro_nome=CASE WHEN p_patch ? 'responsavel_financeiro_nome' THEN v_new.responsavel_financeiro_nome ELSE a.responsavel_financeiro_nome END,
    responsavel_financeiro_nif=CASE WHEN p_patch ? 'responsavel_financeiro_nif' THEN v_new.responsavel_financeiro_nif ELSE a.responsavel_financeiro_nif END,
    mesmo_que_encarregado=CASE WHEN p_patch ? 'mesmo_que_encarregado' THEN v_new.mesmo_que_encarregado ELSE a.mesmo_que_encarregado END,
    status=CASE WHEN p_patch ? 'status' THEN v_new.status ELSE a.status END,
    documentos=CASE WHEN p_patch ? 'documentos' THEN v_new.documentos ELSE a.documentos END,
    campos_extras=CASE WHEN p_patch ? 'campos_extras' THEN v_new.campos_extras ELSE a.campos_extras END,
    responsavel_nome=CASE WHEN p_patch ? 'responsavel' THEN v_new.responsavel ELSE a.responsavel_nome END,
    encarregado_nome=CASE WHEN p_patch ? 'responsavel' THEN v_new.responsavel ELSE a.encarregado_nome END,
    responsavel_contato=CASE WHEN p_patch ? 'telefone_responsavel' THEN v_new.telefone_responsavel ELSE a.responsavel_contato END,
    encarregado_telefone=CASE WHEN p_patch ? 'telefone_responsavel' THEN v_new.telefone_responsavel ELSE a.encarregado_telefone END
   WHERE a.id=p_aluno_id AND a.escola_id=p_escola_id;
 END IF;
 -- Contact email on alunos is distinct from Auth login. Never overwrite profiles.email/email_auth.
 IF v_student.profile_id IS NOT NULL AND (p_patch ?| ARRAY['telefone','data_nascimento','sexo','bi_numero','naturalidade','provincia','nif','encarregado_relacao']) THEN
   UPDATE public.profiles p SET
    telefone=CASE WHEN p_patch?'telefone' THEN v_new.telefone ELSE p.telefone END,
    data_nascimento=CASE WHEN p_patch?'data_nascimento' THEN v_new.data_nascimento ELSE p.data_nascimento END,
    sexo=CASE WHEN p_patch?'sexo' THEN v_new.sexo ELSE p.sexo END,
    bi_numero=CASE WHEN p_patch?'bi_numero' THEN v_new.bi_numero ELSE p.bi_numero END,
    naturalidade=CASE WHEN p_patch?'naturalidade' THEN v_new.naturalidade ELSE p.naturalidade END,
    provincia=CASE WHEN p_patch?'provincia' THEN v_new.provincia ELSE p.provincia END,
    nif=CASE WHEN p_patch?'nif' THEN v_new.nif ELSE p.nif END,
    encarregado_relacao=CASE WHEN p_patch?'encarregado_relacao' THEN v_new.encarregado_relacao ELSE p.encarregado_relacao END
   WHERE p.user_id=v_student.profile_id AND p.escola_id=p_escola_id;
   IF NOT FOUND THEN RAISE EXCEPTION 'IDENTITY_REVIEW_REQUIRED' USING ERRCODE='P0001'; END IF;
 END IF;
 RETURN jsonb_build_object('ok',true,'id',p_aluno_id);
END $$;
REVOKE ALL ON FUNCTION public.student_integrity_edit(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.student_integrity_edit(uuid,uuid,jsonb) TO authenticated;
COMMIT;
