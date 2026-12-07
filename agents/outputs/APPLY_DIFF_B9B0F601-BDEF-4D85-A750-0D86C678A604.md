# Diff proposto — identidade explícita de personalização

run_id: B9B0F601-BDEF-4D85-A750-0D86C678A604
P0_CHECKLIST.md: verificado, sem itens FAIL.
Aprovação da coluna: commit 060eda241. Recupera candidatos históricos; sem aplicação remota.

```diff
--- /dev/null
+++ b/supabase/migration_candidates/curricular_turma_personalizada_v1.sql
@@
+-- Candidate only. Apply only with the coordinated consumer changes.
+BEGIN;
+ALTER TABLE public.turma_disciplinas
+  ADD COLUMN personalizada_turma boolean NOT NULL DEFAULT false;
+CREATE FUNCTION internal.curricular_oferta_personalizada_valida_v1(p_escola_id uuid, p_turma_id uuid, p_oferta_id uuid)
+RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
+ SELECT coalesce(p_escola_id=public.current_tenant_escola_id(),false) AND EXISTS (
+   SELECT 1 FROM public.turma_disciplinas td
+   JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
+   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
+   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
+   WHERE td.id=p_oferta_id AND td.escola_id=p_escola_id AND td.turma_id=p_turma_id
+     AND td.personalizada_turma AND cm.ativo AND cm.grupo_opcao_turma IS NULL
+     AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
+     AND cc.curso_id=t.curso_id AND cc.ano_letivo_id=t.ano_letivo_id
+     AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id) AND cc.status='archived'
+     AND NOT EXISTS (
+       SELECT 1 FROM public.curso_matriz published
+       JOIN public.curso_curriculos pc ON pc.id=published.curso_curriculo_id AND pc.escola_id=published.escola_id
+       WHERE published.escola_id=t.escola_id AND published.curso_id=t.curso_id
+         AND published.classe_id=t.classe_id AND published.disciplina_id=cm.disciplina_id
+         AND published.ativo AND pc.curso_id=t.curso_id AND pc.ano_letivo_id=t.ano_letivo_id
+         AND (pc.classe_id IS NULL OR pc.classe_id=t.classe_id) AND pc.status='published'
+     )
+ );
+$$;
+REVOKE ALL ON FUNCTION internal.curricular_oferta_personalizada_valida_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
+GRANT EXECUTE ON FUNCTION internal.curricular_oferta_personalizada_valida_v1(uuid,uuid,uuid) TO authenticated,service_role;
+COMMIT;
```

```diff
--- /dev/null
+++ b/supabase/migration_candidates/curricular_turma_personalizada_guard_v1.sql
@@
+-- Candidate only; depends on curricular_turma_personalizada_v1.
+BEGIN;
+CREATE FUNCTION internal.guard_turma_personalizada_v1()
+RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
+BEGIN
+ IF TG_OP='UPDATE' AND OLD.personalizada_turma AND NOT NEW.personalizada_turma THEN
+   RAISE EXCEPTION 'A remoção da personalização exige reconciliação académica.' USING ERRCODE='23514';
+ END IF;
+ IF NOT NEW.personalizada_turma THEN RETURN NEW; END IF;
+ IF TG_OP='UPDATE' AND (OLD.personalizada_turma,OLD.escola_id,OLD.turma_id,OLD.curso_matriz_id)
+   IS NOT DISTINCT FROM (NEW.personalizada_turma,NEW.escola_id,NEW.turma_id,NEW.curso_matriz_id) THEN RETURN NEW; END IF;
+ IF auth.uid() IS NULL OR NEW.escola_id IS DISTINCT FROM public.current_tenant_escola_id()
+   OR NOT coalesce(public.user_has_role_in_school(NEW.escola_id,ARRAY['admin_escola','admin','admin_secretaria','diretor']),false)
+ THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE='42501'; END IF;
+ IF NOT internal.curricular_oferta_personalizada_valida_v1(NEW.escola_id,NEW.turma_id,NEW.id)
+ THEN RAISE EXCEPTION 'Disciplina incompatível com a turma ou as opções curriculares.' USING ERRCODE='23514'; END IF;
+ INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,portal,details)
+ VALUES(NEW.escola_id,auth.uid(),'TURMA_OFERTA_PERSONALIZADA','turma_disciplinas','secretaria',
+   jsonb_build_object('turma_id',NEW.turma_id,'oferta_id',NEW.id));
+ RETURN NEW;
+END $$;
+REVOKE ALL ON FUNCTION internal.guard_turma_personalizada_v1() FROM PUBLIC,anon,authenticated,service_role;
+CREATE TRIGGER turma_disciplina_personalizada_guard
+AFTER INSERT OR UPDATE OF personalizada_turma,escola_id,turma_id,curso_matriz_id ON public.turma_disciplinas
+FOR EACH ROW EXECUTE FUNCTION internal.guard_turma_personalizada_v1();
+COMMIT;
```
