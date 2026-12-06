# Aprovação recebida — Agent 3
run_id: 7fd56000-2d26-4c86-9c11-a273cf72599d
timestamp: 2026-12-06

## Acção proposta
Aplicação incremental da PR #560, revisão a273cf72599de76cc85c61f777b930273daf138a, seguida da integração na main. Não executar até aprovação formal e ensaio de reversão.

## Diff
```diff
+-- Incremental authorization for existing turma writers; no DELETE policy.
+BEGIN;
+CREATE POLICY turmas_curricular_insert_v1 ON public.turmas FOR INSERT TO authenticated WITH CHECK (escola_id=(SELECT public.current_tenant_escola_id()) AND (SELECT auth.uid()) IS NOT NULL AND public.user_has_role_in_school(escola_id,ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']) AND status_fecho='ABERTO' AND EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=turmas.ano_letivo_id AND y.escola_id=turmas.escola_id AND y.ativo));
+CREATE POLICY turmas_curricular_update_v1 ON public.turmas FOR UPDATE TO authenticated USING (escola_id=(SELECT public.current_tenant_escola_id()) AND (SELECT auth.uid()) IS NOT NULL AND public.user_has_role_in_school(escola_id,ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']) AND status_fecho='ABERTO' AND EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=turmas.ano_letivo_id AND y.escola_id=turmas.escola_id AND y.ativo)) WITH CHECK (escola_id=(SELECT public.current_tenant_escola_id()) AND (SELECT auth.uid()) IS NOT NULL AND public.user_has_role_in_school(escola_id,ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']) AND status_fecho='ABERTO' AND EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=turmas.ano_letivo_id AND y.escola_id=turmas.escola_id AND y.ativo));
+-- Keep the restrictive polo policy and the canonical choice trigger.
+-- Limit table writes to the fields used by the existing creation/edit/clone paths.
+REVOKE INSERT, UPDATE, TRUNCATE, TRIGGER ON public.turmas FROM anon,authenticated;
+GRANT INSERT (escola_id,curso_id,classe_id,ano_letivo,ano_letivo_id,session_id,nome,turma_codigo,turma_code,letra,turno,sala,capacidade_maxima,classe_num,is_classe_exame,status_validacao,opcoes_curriculares_turma,updated_at) ON public.turmas TO authenticated;
+GRANT UPDATE (escola_id,curso_id,classe_id,ano_letivo,nome,turma_codigo,turma_code,letra,turno,sala,capacidade_maxima,classe_num,is_classe_exame,status_validacao,opcoes_curriculares_turma,updated_at) ON public.turmas TO authenticated;
+-- The generic editor may send unchanged context fields, but must not move an
+-- existing turma or its offers/enrolments. Dedicated academic operations own that.
+CREATE FUNCTION internal.guard_turma_editor_identity_v1() RETURNS trigger
+LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $guard$
+BEGIN
+ IF current_user IN ('authenticated','anon') THEN
+  IF (NEW.id,NEW.escola_id,NEW.curso_id,NEW.classe_id,NEW.ano_letivo_id,NEW.session_id,NEW.ano_letivo)
+    IS DISTINCT FROM (OLD.id,OLD.escola_id,OLD.curso_id,OLD.classe_id,OLD.ano_letivo_id,OLD.session_id,OLD.ano_letivo)
+  THEN RAISE EXCEPTION 'TURMA_CONTEXT_USE_ACADEMIC_OPERATION' USING ERRCODE='23514'; END IF;
+  IF NEW.status_validacao IS DISTINCT FROM OLD.status_validacao THEN
+   RAISE EXCEPTION 'TURMA_STATUS_USE_ACADEMIC_OPERATION' USING ERRCODE='23514';
+  END IF;
+ END IF;
+ RETURN NEW;
+END $guard$;
+REVOKE ALL ON FUNCTION internal.guard_turma_editor_identity_v1() FROM PUBLIC,anon,authenticated,service_role;
+CREATE TRIGGER trg_zy_guard_turma_editor_identity_v1 BEFORE UPDATE ON public.turmas
+FOR EACH ROW EXECUTE FUNCTION internal.guard_turma_editor_identity_v1();
+COMMIT;
+
```
Lote integral: supabase/ops/releases/pr560/forward.sql. Reversão: supabase/ops/releases/pr560/rollback.sql. Baseline: supabase/ops/releases/pr560/baseline.json.

## Risco
Mudança de autorização de escrita e contratos SQL. Preservar RLS forçada, SELECT e restrição de polo; impedir alterações históricas. Não reescrever dados escolares. Reversão restaura contratos e permissões anteriores, mantém colunas aditivas e recusa rollback quando escolhas reais já foram gravadas. Confirmar backup, ensaio e janela de publicação.

## Como aprovar
Commit com mensagem `APPROVE: 7fd56000-2d26-4c86-9c11-a273cf72599d`.

## Como rejeitar
Commit com mensagem `REJECT: 7fd56000-2d26-4c86-9c11-a273cf72599d [motivo]`.

## Autorização
Aprovação explícita do utilizador na conversa de 06-12-2026: `APPROVE: 7fd56000-2d26-4c86-9c11-a273cf72599d`. Registada pelo executor; limitada ao lote forward.sql e respectivo rollback da revisão indicada. Não dispensa os gates de produção.
