# Diff proposto — leitores de matrícula e transferência

run_id: 2DA245CA-6A30-45FC-AF4F-665481F60A19
P0_CHECKLIST.md: verificado, sem itens FAIL. Restaura os três predicados compatíveis com o validador de ofertas personalizadas.

```diff
diff --git b/supabase/migration_candidates/curricular_cohort_enrollment_v1.sql a/supabase/migration_candidates/curricular_cohort_enrollment_v1.sql
index 41d43c810..66ea23747 100644
--- b/supabase/migration_candidates/curricular_cohort_enrollment_v1.sql
+++ a/supabase/migration_candidates/curricular_cohort_enrollment_v1.sql
@@ -17,6 +17,7 @@ LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  LEFT JOIN internal.matricula_curricular_opcoes o ON o.matricula_id=m.id AND o.turma_disciplina_id=td.id
  AND o.escola_id=m.escola_id AND o.turma_id=m.turma_id AND o.session_id=m.session_id AND o.curso_matriz_id=cm.id
  WHERE m.id=p_enrollment AND m.escola_id=p_school
+   AND (NOT td.personalizada_turma OR internal.curricular_oferta_personalizada_valida_v1(m.escola_id,m.turma_id,td.id))
 $$;

 CREATE OR REPLACE FUNCTION internal.matricula_curricular_eligible_v1(p_school uuid,p_enrollment uuid,p_offering uuid)
@@ -72,7 +73,8 @@ BEGIN
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
  WHERE td.escola_id=m.escola_id AND td.turma_id=m.turma_id AND cm.obrigatoria=false AND cm.grupo_opcao_turma IS NULL AND cm.ativo
- AND cm.classe_id=t.classe_id AND cm.curso_id=t.curso_id AND cc.ano_letivo_id=m.session_id AND cc.status='published';
+ AND cm.classe_id=t.classe_id AND cm.curso_id=t.curso_id AND cc.ano_letivo_id=m.session_id
+ AND ((cc.status='published' AND NOT td.personalizada_turma) OR internal.curricular_oferta_personalizada_valida_v1(m.escola_id,m.turma_id,td.id));
  IF cardinality(opt)=0 OR NOT p_selected<@opt OR EXISTS(
    SELECT 1 FROM internal.matricula_curricular_offers_v1(m.escola_id,m.id) f
    WHERE NOT f.obrigatoria AND NOT f.offering_id=ANY(opt)
@@ -147,7 +149,8 @@ BEGIN
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
  JOIN internal.matricula_curricular_opcoes o ON o.matricula_id=OLD.id AND o.curso_matriz_id=cm.id
  WHERE td.escola_id=OLD.escola_id AND td.turma_id=NEW.turma_id AND cm.obrigatoria=false AND cm.grupo_opcao_turma IS NULL AND cm.ativo
- AND cc.status='published' AND cc.ano_letivo_id=OLD.session_id AND cm.classe_id=new_t.classe_id AND cm.curso_id=new_t.curso_id;
+ AND ((cc.status='published' AND NOT td.personalizada_turma) OR internal.curricular_oferta_personalizada_valida_v1(OLD.escola_id,NEW.turma_id,td.id))
+ AND cc.ano_letivo_id=OLD.session_id AND cm.classe_id=new_t.classe_id AND cm.curso_id=new_t.curso_id;
  IF matched<>expected OR expected<>(SELECT count(*) FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id WHERE td.escola_id=OLD.escola_id AND td.turma_id=NEW.turma_id AND cm.obrigatoria=false AND cm.grupo_opcao_turma IS NULL)
  OR EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=OLD.id AND 1<>(SELECT count(*) FROM public.turma_disciplinas td WHERE td.escola_id=OLD.escola_id AND td.turma_id=NEW.turma_id AND td.curso_matriz_id=o.curso_matriz_id))
  THEN RAISE EXCEPTION 'CURRICULAR_TRANSFER_REQUIRES_RECONCILIATION' USING ERRCODE='23514'; END IF;
```
