# Reconciliação incremental da homologação — primeira instalação S0

2026-12-06. Projecto alvo exclusivo: klasse-homologacao. Banco principal consultado apenas em leitura. Sem replay histórico, sem activação de gates, sem deploy.

## Aplicações confirmadas

1. Ledger 20261206150903, homologacao_matricula_curricular_academic_boundary_v1. Fonte exacta da main: supabase/migration_candidates/matricula_curricular_academic_boundary_v1.sql, blob 6b507bb70e6a7fe939d8150194c85dfe972a4837. Pré-requisitos de seleção, elegibilidade, ofertas, autorização e locks comparados; gate false; sete triggers ausentes antes. Executado candidato integral com verificações antes/depois na mesma transacção, lock_timeout 3s, statement_timeout 60s. Resposta success true e readback independente.
   - internal.matricula_curricular_evidence_guard_v1: 966f727bfeccd90bfe9be0eff7530232
   - internal.matricula_curricular_move_guard_v1: 9774eb7dff307048d56bd761d0916ff1
   - internal.matricula_curricular_publication_lock_v1: 2703bb20481c692dd151b9382d7d84db
   - Todos iguais ao principal; EXECUTE negado a anon/authenticated/service_role. Set de sete triggers nas tabelas notas, lancamentos, notas_avaliacoes, frequencias, matriculas, pauta_conclusoes, pautas_oficiais instalado e hashes coincidentes; tgenabled O.
   - internal.matricula_curricular_enabled_v1() continua false. Não afirmar que guarda está funcionalmente activa. Principal true.

2. Ledger 20261206151142, homologacao_raa_documentary_evidence_boundary_v1. Fonte main: supabase/migration_candidates/raa_documentary_evidence_boundary_v1.sql, blob 7a762ca19ddb6a27ac3043e05e64f74bf2e0aa59. Preflight mostrou ausência do bucket archive-retention, mas três políticas base já existentes e equivalentes ao principal. Reaproveitado apenas INSERT de bucket de supabase/migrations/20260227170000_create_archive_bucket_retention.sql (blob 02e295339f137e29691952438eb55cb6b36751f3), não replay da migration; candidato completo na mesma transacção, pre/post asserts e timeouts iguais.
   - Bucket privado, 10 MiB, application/pdf, application/zip, image/png, image/jpeg, image/webp; zero objectos após instalação. Não copiar ficheiros ou dados escolares.
   - Políticas restritivas raa_evidence_archive_anon_boundary_v1 e raa_evidence_archive_user_boundary_v1, ALL, USING e WITH CHECK equivalentes ao principal.
   - internal.raa_documentary_evidence_snapshot_v1 hash 5ae1c85072f4ec4f97242345cde8189b igual ao principal; EXECUTE negado a anon/authenticated/service_role. Reaproveitados current_tenant_escola_id e raa_has_exact_school_role com hashes coincidentes.
   - Esta é a fronteira de evidência documental, não ratificação, publicação PAP, teste de bytes Storage ou prova de retenção real. Política PAP archive ainda ausente. As políticas base de arquivo utilizam claims JWT legados; não foram alteradas nesta frente. A auditoria da autorização efectiva de Storage permanece obrigatória.

## Repetição do inventário ampliado

Mesma consulta reproduzível de INVENTARIO_AMPLIADO_PARIDADE_VIRADA.md, extraída do repositório, comparação de identidades hash sem colisões. Não inclui storage.objects/buckets ou funções privadas sem DML nas tabelas de escopo; melhorias de arquivo não aparecem nesta contagem.

| Tipo | Principal | Homologação | Iguais | Divergentes | Ausentes | Extras |
|---|---:|---:|---:|---:|---:|---:|
| constraint | 619 | 607 | 605 | 2 | 12 | 0 |
| index | 540 | 535 | 533 | 1 | 6 | 1 |
| policy | 245 | 238 | 238 | 0 | 7 | 0 |
| table | 99 | 99 | 95 | 4 | 0 | 0 |
| trigger | 441 | 428 | 421 | 7 | 13 | 0 |
| writer | 196 | 190 | 182 | 8 | 6 | 0 |

## Divergências restantes

| Tipo | Objecto | Identidade | Estado |
|---|---|---|---|
| constraint | `exame_componentes.exame_componentes_codigo_check` | ad9d2a1d7678eff977b7ab17b899666a | different |
| constraint | `exame_resultados.exame_resultados_dependencia_id_fkey` | 532aa9b964a3cf508bfec92db17f6338 | missing |
| constraint | `exame_resultados.raa_exam_target_exclusive_v1` | 83b804c9c3c0169ffdad43d80123869e | missing |
| constraint | `exame_resultados.raa_external_exam_activation_gate_v1` | 18664531bbf723cabae2cc32a848247d | missing |
| constraint | `exame_resultados.raa_pap_result_activation_gate_v1` | aa671f60e4f1e799a187b089af5c0803 | missing |
| constraint | `exame_sessoes.exame_sessoes_dependencia_id_fkey` | b2f74c42d90b02f662bf0ba6c49e12f8 | missing |
| constraint | `exame_sessoes.exame_sessoes_pap_matricula_id_fkey` | 4f90b568707231f834669259814839b3 | missing |
| constraint | `exame_sessoes.exame_sessoes_pap_policy_version_id_fkey` | 218a1ffe0122a8e8ef87e8eb7c62ba9c | missing |
| constraint | `exame_sessoes.exame_sessoes_tipo_check` | 79dbf426ca0028c4cc25885de1d2e24a | different |
| constraint | `exame_sessoes.raa_documentary_session_target_v1` | dd8cd005d4c4a6c991eb9ce06f840b85 | missing |
| constraint | `exame_sessoes.raa_pap_activation_gate_v1` | b44931ddad49befc4dee402fb14acfe3 | missing |
| constraint | `exame_sessoes.raa_pap_publication_check_v1` | 82a4c5e1e02a9df0723195162de17219 | missing |
| constraint | `exame_sessoes.raa_pap_session_target_v1` | 099f37f7fa7d863e2a9b4f2be9daf254 | missing |
| constraint | `modelos_avaliacao.raa_typed_model_default_activation_gate_v1` | 217b20200fbc32276c13b6bfa032493f | missing |
| index | `exame_resultados.raa_exam_dependency_target_unique_v1` | dcfad682ad3161ea8bd6932917cfc077 | missing |
| index | `exame_resultados.raa_pap_result_unique_v1` | 179960e647d12c7fbedde269bcbd5793 | missing |
| index | `exame_sessoes.raa_documentary_session_unique_v1` | 4052763c85d63cf630409a8cb264deb8 | missing |
| index | `exame_sessoes.raa_pap_session_unique_v1` | a2294c0af0c0a278a53d7d2f4e07333a | missing |
| index | `matriculas.idx_matriculas_escola_ano_status` | 0fc3a24b76f361d5fa9758460ca84416 | different |
| index | `modelos_avaliacao.modelos_avaliacao_curso_tipo_default_v1` | dba611d301006c13f9956116e0940630 | missing |
| index | `modelos_avaliacao.modelos_avaliacao_escola_tipo_default_v1` | 420338ae23a8c7967cd4940a55583b1f | missing |
| policy | `exame_componentes.raa_documentary_component_boundary_v1` | f4e3be862413841ecb5a3cd46addbb27 | missing |
| policy | `exame_componentes.raa_pap_component_boundary_v1` | e327e0bca6b5e4dc44e3e516e00986c0 | missing |
| policy | `exame_resultados.raa_external_exam_insert_gate_v1` | 260bd240376c81efe63ce989a1895085 | missing |
| policy | `exame_resultados.raa_external_exam_read_gate_v1` | 5f2aeb8e181c4731bb8e0ac141f9fae8 | missing |
| policy | `exame_resultados.raa_pap_result_boundary_v1` | 76c746f72e5db9991a8fb38863d7c16f | missing |
| policy | `exame_sessoes.raa_documentary_session_boundary_v1` | 616b5d65faf074ce1758909310a827cf | missing |
| policy | `exame_sessoes.raa_pap_session_boundary_v1` | ddea467c4e21702fa1ef99cc627a05fe | missing |
| table | `exame_resultados` | 07b424c1a5b357187b61a290d397d9a5 | different |
| table | `exame_sessoes` | df53a28b7ffd61cab2e3026855f15548 | different |
| table | `pautas_oficiais` | ff208c4d2cd245ef934ef8ad3a3f36ec | different |
| table | `turma_disciplinas` | 04b7f4b4fcabe605b140b8549d20e319 | different |
| trigger | `avaliacoes.raa_guard_stage_assessment_write_v1` | f37eeb234934615ae6dba954ef1396ef | missing |
| trigger | `calendario_avaliacoes.klasse_sms_exam_change` | bb2e6ed9f8c4b5df137836c41ea81197 | different |
| trigger | `calendario_eventos.klasse_sms_calendar_change` | 82418ac90c8325d5a8fd4e0e5989e47b | different |
| trigger | `exame_componentes.raa_pap_component_guard_v1` | d8a0a81464a96ed9a7f3558a9d50ab8c | missing |
| trigger | `exame_resultados.raa_pap_result_delete_guard_v1` | 6f835cac9231b17a711243f9cb9e2c59 | missing |
| trigger | `exame_resultados.trg_raa_assert_exam_result_context_v2` | 457c11a69253592ed4a748d8df7341a2 | different |
| trigger | `exame_resultados.trg_sync_dependencias_exame_resultado` | 556870c33992e206374acc8e846b7c4b | different |
| trigger | `exame_sessoes.raa_documentary_session_immutable_v1` | 731346cb2d48d7b01501cfa9f4f17fb9 | missing |
| trigger | `exame_sessoes.raa_pap_model_publication_check_v1` | e75ce07acf8447cd96dc8c3747f0602c | missing |
| trigger | `exame_sessoes.raa_pap_publication_check_v1` | 3921b51c43b943b0c39f2109e6134646 | missing |
| trigger | `exame_sessoes.raa_pap_session_guard_v1` | aabbc4d8ad613c6cb0fa8a994845d4e8 | missing |
| trigger | `exame_sessoes.trg_sync_dependencias_exame_sessao` | 18d2f5fb1dfbc8d87f62a11febb7cee8 | different |
| trigger | `lancamentos.raa_guard_stage_grade_reference_v1` | c5ec502b7952b8ce8579ec56597abc03 | missing |
| trigger | `modelos_avaliacao.raa_model_default_write_guard_v1` | bcbaf66b4ee054c09a8e5b7d34e645aa | missing |
| trigger | `notas.raa_guard_stage_grade_reference_v1` | 84079c259789206608131e2e1a21ad20 | missing |
| trigger | `notas_avaliacoes.raa_guard_stage_grade_reference_v1` | 0f73ea105c495e5b2269269bde33841d | missing |
| trigger | `pautas_oficiais.klasse_sms_pauta_change` | 5eef430e59598a4021ab239241ceba39 | different |
| trigger | `turma_disciplinas.raa_offering_snapshot_guard_v1` | 929bea96c900b25428a2630553c61951 | missing |
| trigger | `turma_disciplinas.trg_turma_disciplinas_assessment_identity` | cdbad58cc85fa94607a2d2c749f71f38 | different |
| trigger | `virada_importacao_linhas.raa_guard_virada_assessment_reference_v1` | 47585de024db49cab093e5817168d0d6 | missing |
| writer | `internal.raa_commit_documentary_exam_v1` | acd564671ba4db85748a01055c22a9ff | missing |
| writer | `internal.raa_create_model_v1` | 77653c2390a6ad2e4d03c046e70a9edf | missing |
| writer | `internal.raa_documentary_balcao_v1` | c697e8101b13c47012c0f7123de53528 | missing |
| writer | `internal.raa_prepare_stage_v1` | b9aa22c5eb1b7799ee70b64a0a68f8a0 | missing |
| writer | `internal.raa_publish_pap_act_v1` | 267d5fabc06ad858848342fc4bd7a08a | missing |
| writer | `internal.raa_set_model_default_v1` | 9ad10a524af05c0d815d59d5e93d3159 | missing |
| writer | `public.admissao_convert_to_matricula` | e0091f9845f0c8e8476ad363f6fbda57 | different |
| writer | `public.aplicar_virada_importacao` | d98f951326a639447d17d5cd96274c4a | different |
| writer | `public.concluir_pauta_trimestral` | c1d3f428385dc8f1043a2344246befb2 | different |
| writer | `public.curriculo_create_avaliacoes_for_turmas` | 3037cfa60826fa0fa724263e48c00b56 | different |
| writer | `public.curriculo_sync_published_offerings` | b1ecbc33948ca4de4012a86dd3741fbe | different |
| writer | `public.importar_alunos_v4` | ac8221a8252e275058c63cbf848ca45e | different |
| writer | `public.lancar_notas_batch` | 8b54f22949d1d90f2a49414c4235df58 | different |
| writer | `public.student_integrity_edit` | 024ad372149f2b469e7e91dcde03718e | different |
| index | `modelos_avaliacao.modelos_avaliacao_curso_default_ux` | 6b503465b38dd51fc2f51fbf603d3bcb | extra |

## Ordem restante e bloqueadores

A próxima unidade precisa coordenar regime técnico e catálogo, isolamento de exame e ratificação documental, modelos profissionais/PAP, typed defaults + leitores + herança de oferta e execução profissional, escritores de notas/importação. Os candidatos existentes raa_exam_target_isolation_v1.sql (dfefdff7ac2d26546541913c44185def36cda9cc), raa_documentary_ratification_publication_v1.sql (619d089bb38e6aa7d193b28bfbd46642b750e7f6), raa_professional_assessment_v1.sql (33ee9032aee5971be61b9ea5fe6928615fce8d9d), raa_assessment_model_defaults_v1.sql (a5b350d31858d967430798a97bc253718e3f8d89), raa_assessment_model_default_readers_v1.sql (0352ba91dfc1ef86ce79201558f85f50a42f7212), raa_offering_model_inheritance_v1.sql (b9313c0bda75475fdde9c321971296ba3009ca1e), raa_professional_model_execution_v1.sql (a921f5ccc1972725964f32df0494c32d8a667c85), raa_professional_grade_writer_v1.sql (dd35aeb54d24b0eebe887ed08150b7d262f9f864), raa_professional_import_boundary_v1.sql (f8afdc2898adb2ac412d17a716cff4460abfe0a4) foram localizados e analisados parcialmente. Não executar em sequência cega: typed readers reconstrói materialized view com guard de definição, substitui writers e requer cutover web compatível; professional depende de candidatos técnicos e documentais. Pré-requisitos públicos assessment_policy_versions/assessment_decisions/dependencias_academicas_transicao existem; exame_resultados zero linhas em ambos na consulta. Regime e resolvedor raw divergem (principal vs homologação): resolve_regime_academico 9f1c2c9fec9b7ffac837edd65e35f549 vs 7326c8ee2a3a137ec3b3cf3da2ce777d, resolve_regime_academico_atributos 78ed8c5d8e9b744c22f4e62b6808cdc0 vs 691c6304a4f324e0e58adef87fb97ff5, raw resultado dc3a74d282c3b275a33c0ab1f84f1a8d vs 125d107072a4bf28a31d146c84546389. Não substituir isoladamente uma versão intermediária sem confirmar a cadeia e fixtures.
 
Gate S0 permanece aberto: paridade estrutural parcial, divergência funcional do gate curricular intencional, sem execução de fixtures SQL/HTTP reais, sem CI. A decisão desta execução foi instalar somente dois conjuntos independentes com preflight e readback verificáveis; o principal permaneceu intocado. Nenhum teste de concorrência ou de portal realizado.