# Inventário ampliado — escritores e paridade de catálogo

2026-12-06. Expande INVENTARIO_CATALOGO_WRITERS_VIRADA.md; não somar resultados. Escopo conforme SQL abaixo, exclui backups e partições mensais nomeadas. Somente metadados. Detecção textual DML inclui candidatos, não prova cobertura de wrappers, SQL dinâmico, cascatas, schemas auxiliares, partições ou escritores externos. Chaves MD5 de identidade integral, unicidade conferida em ambos ambientes. Nomes longos podem ser abreviados pelo conector; chave hash identifica o objecto. Não aplicar correcções automaticamente por hash.

| Tipo | Principal | Homologação | Iguais | Divergentes | Ausentes | Extras |
|---|---:|---:|---:|---:|---:|---:|
| constraint | 619 | 607 | 605 | 2 | 12 | 0 |
| index | 540 | 535 | 533 | 1 | 6 | 1 |
| policy | 245 | 238 | 238 | 0 | 7 | 0 |
| table | 99 | 99 | 95 | 4 | 0 | 0 |
| trigger | 441 | 421 | 414 | 7 | 20 | 0 |
| writer | 196 | 190 | 182 | 8 | 6 | 0 |

## Divergências

| Tipo | Objecto | Identidade | Estado | Hash principal/extra | Hash homologação |
|---|---|---|---|---|---|
| constraint | `exame_componentes.exame_componentes_codigo_check` | ad9d2a1d7678eff977b7ab17b899666a | different | 4e25ea1520cb9b766670fcd66fa16061 | 6e7287d1f47f07510156866e82ccb39e |
| constraint | `exame_resultados.exame_resultados_dependencia_id_fkey` | 532aa9b964a3cf508bfec92db17f6338 | missing | 736d108f782bdbf135cdc72eceb51191 | — |
| constraint | `exame_resultados.raa_exam_target_exclusive_v1` | 83b804c9c3c0169ffdad43d80123869e | missing | 224b0f7cc9a80c690fc17eae49fbb5f7 | — |
| constraint | `exame_resultados.raa_external_exam_activation_gate_v1` | 18664531bbf723cabae2cc32a848247d | missing | fc8c3442550eea51ff30ee40e04210e4 | — |
| constraint | `exame_resultados.raa_pap_result_activation_gate_v1` | aa671f60e4f1e799a187b089af5c0803 | missing | 090f8ea6a3f2d97a14e9cfeab50ea167 | — |
| constraint | `exame_sessoes.exame_sessoes_dependencia_id_fkey` | b2f74c42d90b02f662bf0ba6c49e12f8 | missing | 736d108f782bdbf135cdc72eceb51191 | — |
| constraint | `exame_sessoes.exame_sessoes_pap_matricula_id_fkey` | 4f90b568707231f834669259814839b3 | missing | 1e2435cafac69dec72d2cb170f9dc899 | — |
| constraint | `exame_sessoes.exame_sessoes_pap_policy_version_id_fkey` | 218a1ffe0122a8e8ef87e8eb7c62ba9c | missing | fa62acb5a1fac033cf361f13f7e96e1b | — |
| constraint | `exame_sessoes.exame_sessoes_tipo_check` | 79dbf426ca0028c4cc25885de1d2e24a | different | e4794254df9090445b75bcf1734d5a12 | 94dbf6e9c5771a8c26389febb9c1a83d |
| constraint | `exame_sessoes.raa_documentary_session_target_v1` | dd8cd005d4c4a6c991eb9ce06f840b85 | missing | 32c0167fdd42c171f213a2bff7511cee | — |
| constraint | `exame_sessoes.raa_pap_activation_gate_v1` | b44931ddad49befc4dee402fb14acfe3 | missing | 8de4619748d798696c129451a2e676ac | — |
| constraint | `exame_sessoes.raa_pap_publication_check_v1` | 82a4c5e1e02a9df0723195162de17219 | missing | 9be7847c5ee898c19bc309c37e5a257f | — |
| constraint | `exame_sessoes.raa_pap_session_target_v1` | 099f37f7fa7d863e2a9b4f2be9daf254 | missing | 65b1e78603b8f17e98ef212731df5419 | — |
| constraint | `modelos_avaliacao.raa_typed_model_default_activation_gate_v1` | 217b20200fbc32276c13b6bfa032493f | missing | 15dbc666beddd298564e47de9a7a9043 | — |
| index | `exame_resultados.raa_exam_dependency_target_unique_v1` | dcfad682ad3161ea8bd6932917cfc077 | missing | 93c3796e7e9568b14f4abf9875112378 | — |
| index | `exame_resultados.raa_pap_result_unique_v1` | 179960e647d12c7fbedde269bcbd5793 | missing | d95522249e29959e7b94476bd17cc87c | — |
| index | `exame_sessoes.raa_documentary_session_unique_v1` | 4052763c85d63cf630409a8cb264deb8 | missing | dd4217e60f209c496a4413afc41e180c | — |
| index | `exame_sessoes.raa_pap_session_unique_v1` | a2294c0af0c0a278a53d7d2f4e07333a | missing | 592bd2b72f060b65b4131e404d7a4aab | — |
| index | `matriculas.idx_matriculas_escola_ano_status` | 0fc3a24b76f361d5fa9758460ca84416 | different | b33bab57a730291a6ed63c93562dd96e | a654680a546956f9f56e5ff2d1938f05 |
| index | `modelos_avaliacao.modelos_avaliacao_curso_tipo_default_v1` | dba611d301006c13f9956116e0940630 | missing | b74f01845fe921582be02a2550e167aa | — |
| index | `modelos_avaliacao.modelos_avaliacao_escola_tipo_default_v1` | 420338ae23a8c7967cd4940a55583b1f | missing | d7d0a670f08b1bf493d104a37143be95 | — |
| policy | `exame_componentes.raa_documentary_component_boundary_v1` | f4e3be862413841ecb5a3cd46addbb27 | missing | 16cc06b2b987eea39833e95c7780907b | — |
| policy | `exame_componentes.raa_pap_component_boundary_v1` | e327e0bca6b5e4dc44e3e516e00986c0 | missing | 4c10d95b30f693d5901634fb02704deb | — |
| policy | `exame_resultados.raa_external_exam_insert_gate_v1` | 260bd240376c81efe63ce989a1895085 | missing | e1ecccd99d9370885ca8240504ce90fb | — |
| policy | `exame_resultados.raa_external_exam_read_gate_v1` | 5f2aeb8e181c4731bb8e0ac141f9fae8 | missing | 2e1f7368f4a140fdc6b5fdad70b0c880 | — |
| policy | `exame_resultados.raa_pap_result_boundary_v1` | 76c746f72e5db9991a8fb38863d7c16f | missing | 416f74bcabf86c4d2c9ec57030b1c51f | — |
| policy | `exame_sessoes.raa_documentary_session_boundary_v1` | 616b5d65faf074ce1758909310a827cf | missing | a3ba5986c79bf411601e625fb7344b79 | — |
| policy | `exame_sessoes.raa_pap_session_boundary_v1` | ddea467c4e21702fa1ef99cc627a05fe | missing | cb17cb490417966b27b25f7297fc09a2 | — |
| table | `exame_resultados` | 07b424c1a5b357187b61a290d397d9a5 | different | 6677f1de2bdd742c5574f5f8de127ffc | 65825c3723b1bc5a8e4ddd5be34fd0b7 |
| table | `exame_sessoes` | df53a28b7ffd61cab2e3026855f15548 | different | 67eba3594fb1a4741fea229e017c9754 | 632963e4418c8153c6564a19f56ed407 |
| table | `pautas_oficiais` | ff208c4d2cd245ef934ef8ad3a3f36ec | different | edfbce18112e92f9ee7c8af4a85fdff0 | 6372960d93840cd7a5ca069dcaf0a75b |
| table | `turma_disciplinas` | 04b7f4b4fcabe605b140b8549d20e319 | different | 2ecfd728041d28770981824568083a38 | 90e2ed7a8566f9ce5dbff4478b24786f |
| trigger | `avaliacoes.raa_guard_stage_assessment_write_v1` | f37eeb234934615ae6dba954ef1396ef | missing | c96114cbee31effe5b9c3c5578055e4f | — |
| trigger | `calendario_avaliacoes.klasse_sms_exam_change` | bb2e6ed9f8c4b5df137836c41ea81197 | different | 8059c392bc0f4f69a9b0d433ec757bd6 | 37a461e2068eebd94b0fc43ea389c614 |
| trigger | `calendario_eventos.klasse_sms_calendar_change` | 82418ac90c8325d5a8fd4e0e5989e47b | different | 5c68e30729e7b593178af915fdf90ce9 | 793caaac6115940223bb8f3911b0abeb |
| trigger | `exame_componentes.raa_pap_component_guard_v1` | d8a0a81464a96ed9a7f3558a9d50ab8c | missing | 80bfcbb598890a54d7af193a4e305a67 | — |
| trigger | `exame_resultados.raa_pap_result_delete_guard_v1` | 6f835cac9231b17a711243f9cb9e2c59 | missing | 766125bdfd3ec430423d0d74211d23f8 | — |
| trigger | `exame_resultados.trg_raa_assert_exam_result_context_v2` | 457c11a69253592ed4a748d8df7341a2 | different | da2b246888ccb711fccacab2a7021b5b | fedee2a3bd20cb42dd45a29245ab9aa4 |
| trigger | `exame_resultados.trg_sync_dependencias_exame_resultado` | 556870c33992e206374acc8e846b7c4b | different | 14acb2e87f28f7218cdb229189d0b583 | c3a9e94d318cb25fa858121a5211ac64 |
| trigger | `exame_sessoes.raa_documentary_session_immutable_v1` | 731346cb2d48d7b01501cfa9f4f17fb9 | missing | bd03fb473bc191584ac2dc0efeeb08e6 | — |
| trigger | `exame_sessoes.raa_pap_model_publication_check_v1` | e75ce07acf8447cd96dc8c3747f0602c | missing | 7718ba3ca039e57a62ad788bbaab1735 | — |
| trigger | `exame_sessoes.raa_pap_publication_check_v1` | 3921b51c43b943b0c39f2109e6134646 | missing | 91b210f8a74db0e1e6f43c0fbad655df | — |
| trigger | `exame_sessoes.raa_pap_session_guard_v1` | aabbc4d8ad613c6cb0fa8a994845d4e8 | missing | 171917da1f4c988ce6b86635ec3e344d | — |
| trigger | `exame_sessoes.trg_sync_dependencias_exame_sessao` | 18d2f5fb1dfbc8d87f62a11febb7cee8 | different | 23588147e9cac950a34d6e201b9fe1f6 | 4eecfb938a4c8008f845f87a18a8a1d2 |
| trigger | `frequencias.a_01_curricular_eligibility` | ae0ce33e98a899330326ba43da69a825 | missing | 6deb1f977d3e12ac6143f29912c61e57 | — |
| trigger | `lancamentos.a_01_curricular_eligibility` | 0f501523c184262abc1962532ea46ff9 | missing | 601314573cdb0ec38e32ec6fd9dd4ad3 | — |
| trigger | `lancamentos.raa_guard_stage_grade_reference_v1` | c5ec502b7952b8ce8579ec56597abc03 | missing | c5fec15ae39b740a097389997affc162 | — |
| trigger | `matriculas.a_01_curricular_move` | 13c4a3c9e9255b76923c8ca93f33e5c0 | missing | 9a83b9664982a4a8105e27dd83881936 | — |
| trigger | `modelos_avaliacao.raa_model_default_write_guard_v1` | bcbaf66b4ee054c09a8e5b7d34e645aa | missing | 5dbe51beb2679587f597f2a05223b2d3 | — |
| trigger | `notas.a_01_curricular_eligibility` | 5beed841ac1139a71d25a222c46b0812 | missing | d90121ac2731791f3770adf1bb75a4c6 | — |
| trigger | `notas.raa_guard_stage_grade_reference_v1` | 84079c259789206608131e2e1a21ad20 | missing | 527566f796df51a380d609416af5a25b | — |
| trigger | `notas_avaliacoes.a_01_curricular_eligibility` | 51a252d3f66e7141777586c2b27e681b | missing | 8ecc32398dee77d48bad589a39a9a4bd | — |
| trigger | `notas_avaliacoes.raa_guard_stage_grade_reference_v1` | 0f73ea105c495e5b2269269bde33841d | missing | a2a3bad516b3117642376f1fda88c142 | — |
| trigger | `pauta_conclusoes.a_01_curricular_publication` | 1e1fa29196bec84ec28e652b27eac507 | missing | bbdaaa24ddca7dfecb12c4ac1447eb51 | — |
| trigger | `pautas_oficiais.a_01_curricular_publication` | f8a49d8a48d626e614090675b99a8f32 | missing | f1a18f3191316524c6bcdd04dd737f31 | — |
| trigger | `pautas_oficiais.klasse_sms_pauta_change` | 5eef430e59598a4021ab239241ceba39 | different | 7c0aac19c11931335b36cff7db3b8115 | daaf4107514bbebb541fdc2c1097aa6a |
| trigger | `turma_disciplinas.raa_offering_snapshot_guard_v1` | 929bea96c900b25428a2630553c61951 | missing | d1d059abf74103a111f46e55c7012975 | — |
| trigger | `turma_disciplinas.trg_turma_disciplinas_assessment_identity` | cdbad58cc85fa94607a2d2c749f71f38 | different | d1ccf35bd89e33d0ff45e3d399035699 | 102cf5ede550080086d3193247646035 |
| trigger | `virada_importacao_linhas.raa_guard_virada_assessment_reference_v1` | 47585de024db49cab093e5817168d0d6 | missing | d4ca3d8d53e9e1e31b8bc5399d70f967 | — |
| writer | `internal.raa_commit_documentary_exam_v1` | acd564671ba4db85748a01055c22a9ff | missing | c2e2274587bb6d69a3bad6b1dd0ec63f/true/false/false | — |
| writer | `internal.raa_create_model_v1` | 77653c2390a6ad2e4d03c046e70a9edf | missing | 43d45effbd13256204526f46a70a67fa/true/false/true | — |
| writer | `internal.raa_documentary_balcao_v1` | c697e8101b13c47012c0f7123de53528 | missing | c58d857dea1b4bf06600088d1d43486d/true/false/true | — |
| writer | `internal.raa_prepare_stage_v1` | b9aa22c5eb1b7799ee70b64a0a68f8a0 | missing | 1d9f1f242f910eb5d3401acd039b794f/true/false/true | — |
| writer | `internal.raa_publish_pap_act_v1` | 267d5fabc06ad858848342fc4bd7a08a | missing | 21735df72dc898772cee6cf68d9b2299/true/false/false | — |
| writer | `internal.raa_set_model_default_v1` | 9ad10a524af05c0d815d59d5e93d3159 | missing | e8f89068795b034a8b4f9986661a09ac/true/false/true | — |
| writer | `public.admissao_convert_to_matricula` | e0091f9845f0c8e8476ad363f6fbda57 | different | e390288650f26c9e800417163ec72dab/true/false/true | 36df5237ad30ec50dd912ba259467404/true/false/true |
| writer | `public.aplicar_virada_importacao` | d98f951326a639447d17d5cd96274c4a | different | fd660e69f5da0d8b2ae3acb0c3601c05/true/false/true | d65b167bba1d9e63749836d92ce216b1/true/false/true |
| writer | `public.concluir_pauta_trimestral` | c1d3f428385dc8f1043a2344246befb2 | different | 9c13ae9b58872134a219888a7d9a41d2/true/false/true | a06b0a29940f2a4af307344c31e84076/true/false/true |
| writer | `public.curriculo_create_avaliacoes_for_turmas` | 3037cfa60826fa0fa724263e48c00b56 | different | 514e65e171c55d2f60061b2ce9b26c36/false/true/true | e13f71031782386d1d75663580bd550f/false/true/true |
| writer | `public.curriculo_sync_published_offerings` | b1ecbc33948ca4de4012a86dd3741fbe | different | d72f3842dfa1a2fffa20407e3437f3e4/false/false/true | 6fef2a6fdfedd207b85184b092c27bef/false/false/true |
| writer | `public.importar_alunos_v4` | ac8221a8252e275058c63cbf848ca45e | different | 507723f8eb54365bd3c4fae9237e41ab/true/false/false | 13420eac199be30ad7decaed8465c896/true/false/false |
| writer | `public.lancar_notas_batch` | 8b54f22949d1d90f2a49414c4235df58 | different | 32b06e2b5f0852d55e0ac7fff3b82e5f/true/false/true | 73a30af3a7afc2d1eade54985c3b112b/true/false/true |
| writer | `public.student_integrity_edit` | 024ad372149f2b469e7e91dcde03718e | different | bda6e639582b33a5b140b2c8e71bacb0/true/false/true | 88c452cc01a74bdd958e2fedafaf933a/true/false/true |
| index | `modelos_avaliacao.modelos_avaliacao_curso_default_ux` | 6b503465b38dd51fc2f51fbf603d3bcb | extra | d48e6ea1fd301413c0cdd2b31ac515a9 | — |

## Escritores SQL candidatos — principal

| Função | Identidade | Tabelas | Hash definição | Definer | Anon | Auth |
|---|---|---|---|---|---|---|
| `internal.activate_med_annual_offering_pointers` | 9516f20c63dc4dfcc6521a192d449a81 | school_education_offerings | 6d66ad36414fed9086e729f5cd2cf302 | true | false | false |
| `internal.bootstrap_new_school_med_terms` | 947e442eb4df145cfd6558dcab228019 | periodos_letivos | a7b46ca5e09ea68f604d4cab57f36c48 | true | false | false |
| `internal.curriculo_publish_legacy` | d0e983039d25fc53d6c913732edbbbd8 | curso_curriculos, curso_matriz | 7dc90e029acbf67928e14a73440763db | false | false | true |
| `internal.curriculo_publish_single` | ea3e4aa0b576a4bf69b0649f4b492255 | curso_curriculos, curso_matriz | 9cd7541acb51b076efd0c1844de8ba6a | false | false | true |
| `internal.enqueue_manual_tuition_email` | 0289bb7e4b6b97cabffa669095a5189b | outbox_events | 6e0bf1c0a4f4c3cb6c493dafa9a530e7 | true | false | false |
| `internal.issue_operational_batch_receipt` | 64aa46a9b597d87792c0be630c3113d2 | documentos_emitidos | badfcc371abac75e6022f3d256f13f43 | false | false | false |
| `internal.raa_commit_documentary_exam_v1` | acd564671ba4db85748a01055c22a9ff | exame_sessoes | c2e2274587bb6d69a3bad6b1dd0ec63f | true | false | false |
| `internal.raa_create_model_v1` | 77653c2390a6ad2e4d03c046e70a9edf | modelos_avaliacao | 43d45effbd13256204526f46a70a67fa | true | false | true |
| `internal.raa_documentary_balcao_v1` | c697e8101b13c47012c0f7123de53528 | exame_componentes, exame_resultados, exame_sessoes | c58d857dea1b4bf06600088d1d43486d | true | false | true |
| `internal.raa_prepare_stage_v1` | b9aa22c5eb1b7799ee70b64a0a68f8a0 | avaliacoes, turma_disciplinas | 1d9f1f242f910eb5d3401acd039b794f | true | false | true |
| `internal.raa_publish_pap_act_v1` | 267d5fabc06ad858848342fc4bd7a08a | exame_componentes, exame_resultados, exame_sessoes | 21735df72dc898772cee6cf68d9b2299 | true | false | false |
| `internal.raa_set_model_default_v1` | 9ad10a524af05c0d815d59d5e93d3159 | modelos_avaliacao | e8f89068795b034a8b4f9986661a09ac | true | false | true |
| `internal.record_med_annual_profile` | c48d243aa38c4d9d12c0f6ee3df26d70 | school_offering_med_year_profiles | 5844292a6a8acab279dc7aeb349b34fa | true | false | false |
| `internal.student_identity_archive` | 5f0f806f922324acc6d746b761ab57da | alunos | 6351dd6b8f5f6bade263fb6e6f919131 | true | false | false |
| `internal.sync_matricula_financeiro_turma_v1` | 927157b627483e993827109733aa4898 | mensalidades | b0027ca124565e0ca899fff722231f6b | true | false | false |
| `public._documento_final_render` | a022a88e066ee790bdb33bbf8cd380d8 | documentos_emitidos | 9a51f2fcba6ed1abb9b583dd2106f17d | true | false | false |
| `public._emitir_recibo_operacional_internal` | 4766c2135a31500fbbbf6975f923844b | documentos_emitidos, outbox_events | 60fcdbaf14e512217f92ca88d6f3201e | true | false | false |
| `public._emitir_recibo_servicos_operacional_internal` | 86a662bb0fe65700390b9ca4aa333f69 | documentos_emitidos | 841227a65d9b51d80cf6cfee0653e2b6 | true | false | false |
| `public.activate_aluno_after_matricula` | c472e5c01444c91ede9ba9e36f44dd97 | alunos | 2f353b579b4608bbf4258a2cb929cea6 | false | false | false |
| `public.admissao_convert` | c9a4e269c0e7af95273476f5fd193482 | alunos | 77b6091cdcd1e6a91f0f84bea6d0e2f6 | true | false | true |
| `public.admissao_convert_to_matricula` | e0091f9845f0c8e8476ad363f6fbda57 | alunos | e390288650f26c9e800417163ec72dab | true | false | true |
| `public.aluno_atualizar_contatos_proprios` | e5bbdd317be518eda69a0c8003183667 | alunos | 400ef5fd0c6c83da691d55c2a2de0f14 | true | false | true |
| `public.aluno_documento_solicitar` | 7537b8410df4a67194ac8a494c7a9368 | pagamento_intents | e01dad61e1fd6c41523fe573bcf4c549 | true | false | true |
| `public.aluno_emitir_comprovante_matricula` | 36ff588cb682199ee37ec0a47be2850b | documentos_emitidos | ac1debf950e4843e34d408111c4be0e5 | true | false | true |
| `public.aluno_emitir_declaracao_frequencia` | 84cef50489ce5494cc7a1dc9cc87376d | documentos_emitidos | ea59953fc28caee1f74f8f417c582326 | true | false | true |
| `public.aluno_emitir_documento_operacional` | 775066519002513c0fe5e854e93d46c3 | documentos_emitidos | 46756f0881ae04c054f0db02cab80aa1 | true | false | true |
| `public.aluno_iniciar_rematricula` | 8184c1bc9991cfa8b3d23275b07d1c67 | pagamento_intents | 1203592affe1c9de234f77d91f74f243 | true | false | true |
| `public.aluno_solicitar_boletim_matricula` | 8b837e46c9defa7f5a8c7109778dac58 | pagamento_intents | b0647d9f57cedbc035711c1195f1e1f6 | true | false | true |
| `public.aluno_solicitar_servico` | 5754a38d1a9e0992a9122be494d1a4fb | pagamento_intents | 0d11788cb556ca239113177cbe1159b3 | true | false | true |
| `public.aluno_submeter_comprovativo_pagamento` | 5c739e447b5de63aa4d6fb81dd84eefd | pagamentos | 13fa0a4fad668813a4ca9c98fd950774 | true | false | true |
| `public.aluno_submeter_comprovativo_servico` | c4205bf7558e02a417c7cd86ff1e3e49 | pagamento_intents | 5e5516e6073866ccf4aff365c73c200e | true | false | true |
| `public.aplicar_calendario_med_canonico_v1` | 6784675a378db781a3e543baf51e60bc | anos_letivos, calendario_eventos, periodos_letivos, school_education_offerings | 6f45829a67d4dd057490ac4bad5112a1 | true | false | true |
| `public.aplicar_desconto_familiar_interno` | efc175ee744f67369ed56a7aa0b9cd66 | matriculas, mensalidades | 42494671ffb0076d8adafa3d56871815 | true | false | false |
| `public.aplicar_virada_importacao` | d98f951326a639447d17d5cd96274c4a | historico_anos, matriculas, notas, virada_importacao_linhas, virada_importacoes | fd660e69f5da0d8b2ae3acb0c3601c05 | true | false | true |
| `public.appypay_confirm_service_payment` | 0300c9022233987fbfeb3e5e57d8976d | pagamento_intents | a4bd2c3568acaddd5ab8b6e9d6ee2893 | false | false | false |
| `public.aprovar_turmas` | b644e093ba8290767fd47eb2a39efa1c | cursos, matriculas, turmas | e86ce690216825d1e4a7edb19006654a | true | false | true |
| `public.aprovar_turmas` | ff80dcfa150b5f04e9427d85975012e6 | turmas | dedb4a48dfda732b19a2f476581497d1 | true | false | true |
| `public.aprovar_virada_importacao` | e545bb12a2b8d4dfaca3b7f3a46a49d4 | virada_importacoes | 01e2a62e1145fd407756b206d61b8078 | true | false | true |
| `public.assign_professor_turma_disciplina_atomic` | 297db7d83366d5c0f74a9a61c10eacbf | turma_disciplinas, turma_disciplinas_professores | 64845ebc597ccd9dc04001aadef4e536 | true | false | true |
| `public.assign_teacher_regime_atomic` | f1fa11cb5ff447953c111f98e8fa032d | turmas | ae3a8cd0b0436f657354c686ee343333 | true | false | true |
| `public.balcao_cancelar_pedido` | 86f2e2c21b575e772a2ea5df0da2c20d | pagamento_intents | c83fe0c63cbd0cc339318b4651a33aec | false | true | true |
| `public.balcao_concluir_publicacao` | 0e793d6eeb251714506d7ac46dc5a88b | pautas_oficiais | 2fe732de4713160d9bde9f5a6140bddc | true | false | true |
| `public.balcao_confirmar_pagamento_intent` | 8ac399ef4459ccb981593dd7351076d1 | pagamento_intents | cc317ded160dbd08ac203c3f848ad615 | false | true | true |
| `public.balcao_corrigir_turma_origem_pauta` | a6084a66339134cf6a517ba4bb2c2421 | balcao_pauta_turma_correction_nonce, matriculas | efe07d74c3a7f419d4a396261b2f86c0 | true | false | true |
| `public.balcao_criar_pedido_e_decidir` | c45a224073a707181703f506e5fddc8d | pagamento_intents | 3806512f9884206eb7a8caa436b09786 | false | true | true |
| `public.balcao_resolver_academico` | 33a7f9be6b7249124c3b1e983e7604c0 | exame_componentes, exame_resultados, exame_sessoes, excecoes_pauta, pautas_oficiais, raa_eja_avaliacoes_oficiais, raa_eja_frequencias_oficiais | d5ddffef658b4840b2b721e346852074 | true | false | true |
| `public.calendario_avaliacoes_audit_trigger` | 0363ba4bbda41e5263da32e0347251eb | calendario_avaliacoes_auditoria | 782d556cf48bb19d0cba6a59e04fffb0 | true | false | false |
| `public.claim_communication_outbox` | 7f4ffcf8403e07260537a2a93909cc42 | communication_outbox | a5ce3262c40bb79e8e9c06d99e262e1e | true | false | false |
| `public.claim_outbox_events` | a2045c72f829ca3f499daf9f613fd5a1 | outbox_events | 682d34d1542d24e4c24a72170dcaf89e | true | false | false |
| `public.clone_academic_structure` | e96bbcf4483afadcbc33309e1f069fba | turma_disciplinas_professores, turmas | 1e31b44327f9c55a651a7af7aec6569a | true | false | true |
| `public.clone_academic_structure_v1` | b098363a4c91d1c84daf4ecc8423fd51 | financeiro_tabelas, periodos_letivos, turma_disciplinas, turmas | 26c8e3a15cf422c17c5c22eaaa6f3a27 | true | false | true |
| `public.conciliar_transacoes_auto_match` | 69dc270c80c0d5a90097dd55c43995c4 | financeiro_transacoes_importadas | b03ca1e029666b293ac8cc758daaa96d | true | false | true |
| `public.concluir_pauta_trimestral` | c1d3f428385dc8f1043a2344246befb2 | pauta_conclusoes | 9c13ae9b58872134a219888a7d9a41d2 | true | false | true |
| `public.config_commit` | 3e5150293a2a9e99f0091f5a1359ed2e | curso_curriculos, periodos_letivos, turma_disciplinas | 06098d521fda1de3eee2c33a8963948f | true | false | true |
| `public.confirmar_conciliacao_transacao` | b3195ad8e516031b0370d75e9ca1531b | financeiro_lancamentos, financeiro_transacoes_importadas, mensalidades | d207a49c34b74c33c21cba9587fafa24 | true | false | true |
| `public.confirmar_matricula` | 31d6ee24a0c438a1f1cb530be29a9a52 | matriculas | d7d08205e0f3446b5c03e78a1a0cd24b | true | false | false |
| `public.confirmar_matricula_core` | d0a364f48877542adee634c3230f40e3 | alunos, matriculas | e08307cea6d48077f421c5fa9106cff0 | true | false | false |
| `public.corrigir_nome_aluno_balcao` | 845fb3c4411525cef66cf08803d02be3 | alunos | 1947f890063459bc61e31d6526a2ad00 | true | false | true |
| `public.create_or_get_turma_by_code` | 0e65fb93782e44e8941c704876c6c125 | turmas | db44fdabcef99dbe34a4e49f97a23a19 | true | false | true |
| `public.create_or_update_professor_academico` | f6b98687f48efee5b2dc97ec2ae0978e | escola_users | a9f55891d712f4201181d340caac1ff3 | true | false | true |
| `public.curriculo_backfill_matriz_from_preset` | 7e5d731491daf8dd4a0744ac7649f6e6 | curso_matriz | 00c36b83ef68daf28062434a7b6c84cb | true | false | true |
| `public.curriculo_create_avaliacoes_for_turmas` | 3037cfa60826fa0fa724263e48c00b56 | avaliacoes | 514e65e171c55d2f60061b2ce9b26c36 | false | true | true |
| `public.curriculo_install_orchestrated` | cd3cb11b27fd1e72246e3749f0aa2cdc | classes, curso_curriculos, curso_matriz, cursos | 16c271f557dde2ab9bd9d03207865cbc | true | false | true |
| `public.curriculo_sync_published_offerings` | b1ecbc33948ca4de4012a86dd3741fbe | turma_disciplinas | d72f3842dfa1a2fffa20407e3437f3e4 | false | false | true |
| `public.curriculum_recalc_status` | e7db6a6470fc45957140ec83186d82f5 | curso_matriz | 04e6ac366a24c5c04a4b296dadc128f0 | true | false | true |
| `public.curso_matriz_fill_curriculo_id` | 4e49413f8e1104f1a0359bd2af33d701 | curso_curriculos | f4d5fddff53ce2215e9c6560e61563ab | false | false | false |
| `public.curtume_2025_espelhar_notas_finais` | 6b9131bee91270d2bc7adb14692e4146 | avaliacoes, notas | 5135945fb8ca1267dcc98ea8bd4cdd65 | true | false | true |
| `public.curtume_2025_espelhar_notas_finais_manutencao` | 41ba9f43bf905d7385baf877b5db88a2 | avaliacoes, notas | b714bc046b1b358cc0568563d5b23363 | true | false | false |
| `public.curtume_2025_regularizar_origem_documental` | 11e215a912dc4faaffc0795ed80d1246 | matriculas | 81b0840d5a454eeec8abe8df1864c09c | true | false | true |
| `public.curtume_2025_transcrever_pauta_fisica` | 4075d01652a22f3d0ef57c29e438a7f1 | historico_disciplinas | 1592257121feb0562d795e75ee8d50c6 | true | false | true |
| `public.cutover_ano_letivo_retroativo` | d8347fae53c59d62ec25b465c9ff7ddf | anos_letivos, matriculas | be5213838d76a3fbcf94fe975c7ac781 | true | false | true |
| `public.cutover_ano_letivo_v1` | d464cc7587e67aef585ce7f0c4d558e7 | anos_letivos | 910d4cf9735762a8a429466fc461ccfb | true | false | true |
| `public.cutover_ano_letivo_v2` | 6da5e51651e9788b30fc758a7baf425f | anos_letivos, matriculas, mensalidades, turmas | 4b6b4a21aa8be14d08aaf4f21ede561a | true | false | true |
| `public.cutover_ano_letivo_v3` | a350067d5bbde88d4edc5b6a4771db1c | anos_letivos | 3d59f90c5d29b93323c485ecb6fc2ed8 | true | false | true |
| `public.descartar_sinalizacao_desistencia` | b09c2262a68e6d2d5c4a90f6178cc913 | matricula_desistencia_sinalizacoes | 663dcfdbb1327b283f3fcf39a95ed185 | true | false | true |
| `public.documento_individual_solicitar` | 54e2d09fd9aae0a5fa13730f6ef2cf5c | pagamento_intents | a581c3233c8f1503cbf7fb798935bfd9 | true | false | true |
| `public.documento_individual_sync_pagamento` | 47ee32e4c54fd6ead4c22fc0c0723025 | pagamento_intents | 1c2aad599aeaea3c0f8e60dd833e38f6 | true | true | true |
| `public.emitir_documento_final_idempotente` | 202c657a224976404c719494d898052a | documentos_emitidos | 5e19198acdadf1f5bf8d4865d449ec23 | true | false | false |
| `public.emitir_documento_final_individual` | 72164961c47c2be310df960b377bfc51 | documentos_emitidos | 28277315ecfb2b44d86c81b1509465a0 | true | false | true |
| `public.emitir_recibo_intent_rematricula` | 2f2bfa2d9cf106c8d46dee644ca567bd | documentos_emitidos | 1cbd2f4bca7023b4de180e2d84ab6f45 | true | false | false |
| `public.emitir_recibo_system` | 4d17f245036857a35c4b938c78c021ad | documentos_emitidos, outbox_events | e98975cc5e67f2ee47fca3511e422344 | true | false | false |
| `public.enqueue_outbox_event` | 9a51ff395f718aecbb292bd46d819081 | outbox_events | 8ca9504b5909850cd6d2c32057e4a1c7 | true | false | true |
| `public.enqueue_outbox_event_professor` | daeafbd80c79a8f45a9090a573589864 | outbox_events | 898aadbf0d387d7fa6cd826e7f72bf3e | true | false | true |
| `public.ensure_aluno_from_escola_usuario` | 812422b6f6a70f0788a367894131eabb | alunos | 2fdd8cd90d160d608cedb94be961a462 | true | false | false |
| `public.ensure_escola_user_professor` | f8d03974de33ec6d5ab48508f36d3ae9 | escola_users | bdd09b3238c339e9bf5be082faab3c45 | false | false | false |
| `public.ensure_k12_course_offering` | 7c02e1a44cec1452da73de53f3f90f7f | school_education_offerings | c2cfd5249014e7812d7a09225f2db482 | true | false | true |
| `public.estornar_mensalidade` | 64e52b5b4ea93d91a7dc174dafe292a1 | financeiro_estornos, mensalidades | df9830d66a078e117c8d7191c2648e0a | true | false | false |
| `public.fechar_periodo_academico` | 310f35b7d37e1d84b09ab1b69a29d90e | frequencia_status_periodo, periodos_letivos | fa7e84b8d8abb8d0f8a04d8d584ae2ea | false | true | true |
| `public.fill_frequencias_periodo_letivo` | fbc98c42013809ee46c7fb53781de889 | frequencias | eab1529d20a22c5dc470b7cfe55c1259 | true | false | false |
| `public.finalistas_concluir_arquivar` | 7c5d4aa25f1913d9f6be43a77af6cbb1 | matricula_reclassificacoes, matriculas | 910799fa4962695d0916f9c84960fa22 | true | false | true |
| `public.finalistas_matricular_novo_ciclo` | e742f6168380d19ec13ee423f6cf084c | matricula_reclassificacoes, matriculas | 99940c07bf739a355d615c1810131b1d | true | false | true |
| `public.finalizar_matricula_blindada` | b758e1605f9a86610d973f6a1bca9120 | historico_anos, matriculas | 34d1aa93b458f99a9150afa41b44334e | true | false | true |
| `public.finalizar_origem_academica` | 9e7fce4ca4de81bbe1560201f448ea08 | historico_anos, matriculas | cbfab5a33253865f9d427a35e2dda529 | true | false | true |
| `public.finalizar_rematricula_balcao` | 82a04daa855cc33c0283aba1e07f0468 | matriculas | df897c95f7bf59097d75248b38779f51 | true | false | true |
| `public.finance_confirm_payment` | 93c26525fc02ba30c659fb95c7d522cf | mensalidades, outbox_events, pagamentos | e2b8014c1de398e49aa5b89aa02e6a77 | false | true | true |
| `public.financeiro_alocar_pagamento_multiplas_mensalidades` | bf96b70debbde9eb14c390870e52c977 | financeiro_pagamento_alocacoes, mensalidades | 346403646b716dcef48fcf4909541817 | true | false | false |
| `public.financeiro_aplicar_pagamento_existente` | 792fff2b185ec1f4f241345b1d57af20 | financeiro_lancamentos, financeiro_pagamento_alocacoes, mensalidades | 9f4e1e0e785828c5b354056a428f38f5 | true | false | false |
| `public.financeiro_materialize_intent_payment` | e7ca50bcd99dde84a19f6e98b9173bf5 | pagamentos | 756a3211aa51aa219d5647b7cacc8af8 | true | false | false |
| `public.financeiro_registrar_pagamento_secretaria` | c58edea8a14449f0f83ca18edf708d14 | pagamentos | 173557bbc358f0d896e1d0d6d10b6df1 | true | false | true |
| `public.financeiro_settle_pagamento` | b37e121f43833a6424b71a0f79d061d2 | pagamentos | e9f16d7ec6a9f95852b625fbc341ffae | true | false | true |
| `public.fiscal_emitir_recibo_pagamento` | 55f3bed50f726d8686663742fd7964d9 | financeiro_fiscal_links, financeiro_recibo_alocacoes | 333240d5520dbec5ad1258b858110411 | true | false | false |
| `public.fix_academic_session_ids` | 9d9e8cbbd09cf89aa9e1493230c3d829 | matriculas, turmas | 76c767a2e7442c5b1aab218f46515a85 | true | false | true |
| `public.fn_ledger_insert_once` | 3e91ac95dec48e8477d6fe377162aa87 | financeiro_ledger | e17f022f21fc86a10c5e9f9821b13988 | true | false | false |
| `public.fn_transitar_alunos` | d957800eaf09e0f6c6d8d83483384f36 | matriculas | 621069d986cbc7c190ca532391937d12 | true | false | true |
| `public.garantir_vinculo_financeiro_rematricula` | 7758e4816c637b04551c80615669be53 | matriculas | 10ab15ef9d0d9c4b65ba53d98c02b219 | true | false | true |
| `public.gerar_historico_anual` | 27b8a9987f065f41f1fb4b33e097bbb0 | historico_anos, historico_disciplinas | cc4f5626b6109191de99e97e9bca2321 | true | false | true |
| `public.gerar_mensalidades_lote` | 15fc165c0d00d95695e4d6a8769298c6 | mensalidades | eb3f2735636ecd29571a58ea7ebe6ff4 | true | false | true |
| `public.gerar_mensalidades_nova_matricula` | 33cfd85574c47330c0fb805603dfece4 | mensalidades | 333b2a8a0da71bd13a701e51f38c04e1 | true | false | false |
| `public.gerar_turmas_from_curriculo` | afe7f6575aa354c268c532f5d96132fd | turma_disciplinas, turmas | 915f9d34fc7101404fb8c5f82050a3f9 | true | false | true |
| `public.gerar_turmas_from_curriculo` | c019574fb26f8a99610a331889978dee | turma_disciplinas, turmas | 172d9fd340db393917b62f51ee16c184 | true | false | true |
| `public.hard_delete_aluno` | 8c5cba73e27312497f08c8aa2db20e3b | alunos | 17b44e2c5a7ddefabfb98bcbe28a468b | true | false | true |
| `public.hard_delete_curso` | 643553b7ac10457d1d0ae3100bc3eeee | classes, configuracoes_curriculo, cursos, turmas | fc9b0fc9eec2f673068ba75bbe7446f0 | false | true | true |
| `public.historico_set_snapshot_state` | 29d08a8dd53ca09a2ea49732caa144bb | historico_anos, historico_snapshot_locks | b46b69eebfe71c70a1cd7cf0dac462c1 | true | false | true |
| `public.horario_auto_configurar_cargas` | 79f540fba6bb766fd86df698f765130b | turma_disciplinas | 1d99d0ecb9b92c4a3d7ce72511af91e4 | true | false | true |
| `public.importar_alunos` | fff39618cd3bb59e9ee3d01d5981a4c9 | alunos, cursos, matriculas, turmas | 1a061862806268daa2b3c06b22af4a07 | true | false | false |
| `public.importar_alunos_v2` | 6523c30c3888250a64f3517ccb61ff7f | alunos, matriculas, turmas | 384b0c3b6874bedf7f0c7574b35e0a96 | true | false | false |
| `public.importar_alunos_v4` | ac8221a8252e275058c63cbf848ca45e | alunos, matriculas, staging_alunos, turmas | 507723f8eb54365bd3c4fae9237e41ab | true | false | false |
| `public.increment_documento_print` | 307192d49e0d008e49c4d2cc04e99db6 | documentos_emitidos | 2d86ef801f0a3dbd3931fb410f9b3729 | true | false | true |
| `public.increment_pautas_lote_job` | 984638ca27fde73d9b5be9dd58a35f5e | pautas_lote_jobs | 20a406b880c463bb8a5e001a60b0566c | true | false | false |
| `public.klasse_bolsa_candidatura_matriculada` | fb18be74b86f1fec0c670d1731d3ad5d | matriculas | 5d153dd341fefb42006f4e860fff0034 | true | false | false |
| `public.klasse_definir_bolsa_integral` | bb9d040fb729ef0e52059ee5be54f229 | matriculas, mensalidades | 2c6fc3e9e52693752036aaf0681241e2 | true | false | true |
| `public.klasse_definir_bolsa_parcial` | f934991eace4de73374562466508680f | matriculas, mensalidades | bd29d3066203e4aae854d5123f84f37e | true | false | true |
| `public.klasse_reconciliar_bolsa_matricula` | 33f907a0cb5ac671be82c2b2e3b49a2d | mensalidades | 63433db12064fb092f9ffc8f47dca1d5 | true | false | false |
| `public.klasse_sms_finance_campaign` | 1c034a1c554f7218b0ce8348233b23ef | financeiro_campanhas_cobranca | ce47eee9527bfb2d500528a7e748cf2f | false | false | true |
| `public.lancar_notas_batch` | 8b54f22949d1d90f2a49414c4235df58 | avaliacoes, notas | 32b06e2b5f0852d55e0ac7fff3b82e5f | true | false | true |
| `public.liberar_acesso_alunos_v2` | 486a4bbc9264056b96bd00e353d55210 | alunos, outbox_notificacoes | 22e495366c976392762084602ba52d94 | true | false | true |
| `public.mark_outbox_event_failed` | b2ea078ab521c89c54a3816525e48d08 | outbox_events | 84e3442010c1af2f9d144e1dba4063d4 | true | false | true |
| `public.mark_outbox_event_processed` | 10ea69d84acda98ee7e82d2f5cd87596 | outbox_events | e2346831dc9ce84932a8f81b1972f445 | true | false | true |
| `public.matricular_lista_alunos` | e6c427867c5808c15dc5213f07fba552 | matriculas | c6e740a5ff829e5da4224f5ea0e6b4a5 | true | false | true |
| `public.next_documento_numero` | ede09419434030d257bdf89231dbdb2b | documentos_sequencia | 3fc8056931cc692ea3ee927fb0f18c25 | true | false | true |
| `public.onboard_academic_structure_from_matrix` | 84d897904fa2cd6d3b756e8a272340fe | classes, curso_curriculos, cursos, turmas | 7dc17483595c8a8e7ab5b238da109744 | true | false | true |
| `public.outbox_claim` | e0526c19f9a12828a351d7094736d097 | outbox_events | 4696539624d2bc2605fc8624cc1c125b | true | false | false |
| `public.outbox_report_result` | f8d7d184b70786e11a9675b4ce689cfa | outbox_events | f25ec6915359cb7e202a90d6b0b09d25 | true | false | false |
| `public.outbox_requeue_stuck` | 7a84d3ed846517d22f223962c8457c8c | outbox_events | c55f7e361d25f8a2225f2e81fd199732 | true | false | false |
| `public.pauta_lote_publicacao_v1` | 33e8b3fc8f1614983f1397d18fd3e5b1 | pautas_oficiais | 0d58504183683e01a4eb33ad60612eb9 | true | false | false |
| `public.preparar_aluno_para_rematricula` | ecd3e62d87e838776c116130794ba4e0 | matriculas | 1434fe5976196475415dc4cff9f1a710 | true | false | true |
| `public.prepare_curricula_for_academic_year` | 52b844d3daec136cc823100210c2f852 | curso_curriculos, curso_matriz | e7c18560ecaae0f2d840bf8086e41232 | true | false | true |
| `public.process_operational_receipt_outbox` | 6edb64dbc239d6aff6154e5a0eb2dadd | documentos_emitidos, outbox_events | 0fe05129f7c545e2eb0a40fc8de17d69 | true | false | false |
| `public.process_outbox_batch` | e0a8ac78a9661d3aebcbc4129e893eec | outbox_events | 38993344a21106a85833a2be7b230956 | true | false | false |
| `public.process_outbox_batch_p0_v2` | c323bb4fffb44a58103f045edea094da | outbox_events | f255bc783232ca6e7a188c8bd6523902 | false | true | true |
| `public.promover_aluno_pos_pagamento` | 745fd4aa444e83dfb390e39fe0e2e851 | matriculas | b313e2409d20ec929431666f223440c3 | true | false | true |
| `public.promover_aluno_pos_pagamento` | d4e851143b08c922e8f4394513b35c14 | matriculas | c4f21879ca96f7bcd65a107524098eed | true | false | true |
| `public.provisionar_escola_from_onboarding` | cb3e5606a1df7f779ee694b5e652fd8c | anos_letivos, classes, financeiro_tabelas, turmas | f7b344c52660a8093d358b024f46ebea | true | false | true |
| `public.publicar_calendario_avaliacoes` | db90a900cd770160837e51be8e776678 | calendario_avaliacoes | 0af1882779310d53d2cde1cabc3e6111 | false | false | true |
| `public.ratificar_resultado_historico_escola` | 6e99beb0fa36ac312fb97bdd9f1f355c | historico_anos | e3c3ea6a90f035758b59cec49baea1a9 | true | false | true |
| `public.realizar_pagamento_balcao` | a416b9e2d809f668c7cbbdabc4a37b5f | financeiro_lancamentos | 7409ba8b82e906cae601070547a2d831 | true | false | true |
| `public.reativar_matricula_desistente` | b8ff8b0745a0dfd76b5993cd24b6ffff | matricula_desistencia_reativacoes, matriculas | 4a49b4d8547fe75c0f0d0b3af9c3cced | true | false | true |
| `public.reclassificar_aluno_virada` | 235992be0bf2ef31706dac90edd92e77 | matriculas | a63410450b6841679edbc9fb43dc30fc | true | false | true |
| `public.refresh_frequencia_status_periodo_deprecated` | 7a0bfe0ea68ca1280d6e528da7720361 | frequencia_status_periodo | e59e8f86f5ad7faf374e57627ef2c5f5 | false | true | true |
| `public.registar_desistencia_matricula` | cf527314fd6bedcd814bf7b4a323c7ca | matricula_desistencia_sinalizacoes, matriculas | 423033513a288ad2d1e88bde70061f6d | true | false | true |
| `public.registrar_pagamento` | c5f3f2be7824b2ce8bba3b63233f7065 | pagamentos | a7b89cb0ce93dca8e232c1159dfe399e | true | false | true |
| `public.registrar_venda_avulsa` | 64e0dbd037458b5a03bcebbb555ef9bb | financeiro_itens, financeiro_lancamentos | 4a1e67982075d047f92293a59ae812e5 | true | false | true |
| `public.rematricula_em_massa` | 60c032bb40c0b15631fe09a3ee5d8e84 | matriculas | 3602ab44ffb6d1f7f62d0133a2546188 | true | false | true |
| `public.remediate_cutover_gaps` | 45b22bb9b050950f49fe5fb7655314b4 | mensalidades | edbce41b6a7f959668a75d79822a9c2a | true | false | true |
| `public.remove_teacher_assignment_atomic` | 3543f173ef39ce11e7be3e7ec8c4d83c | turma_disciplinas, turma_disciplinas_professores, turmas | 9902853e4ed39e5fbcfff14f9cc99227 | true | false | true |
| `public.renumerar_matriculas_turma` | f0461ddabb895387b58c164be7a9e7f0 | matriculas | bbce42efaf337ab326c76797060888d5 | true | false | true |
| `public.replace_teacher_subjects_atomic` | 64046577cd0273f942f06292f34cd945 | turmas | 0197ef7a7b624f6ac185174f9cb875a3 | true | false | true |
| `public.replace_teacher_titular_atomic` | 3288205016719113ac9d836d3f6055ef | turmas | bac1acddb9660fa008f512634e8b13f9 | true | false | true |
| `public.resolve_financeiro_mensalidade_reconciliacao` | d9af5bf7d3430b41ab77d94e621ebc88 | financeiro_reconciliacoes_mensalidades, mensalidades | ed32e12ff8e25c3f74bd43edcee1fbd4 | true | false | true |
| `public.resync_matricula_counter` | 1036bdef61beb6a08b417166cb45b796 | matricula_counters | 72561e2ed7f97bac50ffdc9520677389 | true | false | true |
| `public.retificar_classe_matricula` | bf318083bd48f54882bb2ad74cb5c30e | balcao_pauta_turma_correction_nonce, matriculas | 7b1ba4c7de7186be4a964b27362585d9 | true | false | true |
| `public.retry_outbox_event` | 91c9351e52e8d1803ae84fcaf2054d43 | outbox_events | b30f46f8a1974a3bf8432af6fe550d9f | true | false | true |
| `public.reverter_pagamento_realizado` | 4d604b3749ba5b12129f338e31bffde6 | financeiro_estornos, financeiro_pagamento_alocacoes, financeiro_pagamento_reversoes, mensalidades, pagamentos | 912f681ca7487daccc45076a325854a6 | true | false | true |
| `public.secretaria_fechar_expediente` | ba19cc3cb9eb97cbf4d115ca049c0844 | outbox_events | fc98c1ab17263aa8135481d9b16e59f7 | true | false | true |
| `public.set_communication_outbox_action` | 0ad172b739955bf51ef81d587e28dd2e | communication_outbox | a1510b60463c7f632127b079d8ac0db0 | true | false | true |
| `public.set_curso_professor_responsavel` | a309f17f4447a98196d72d7cf560a534 | curso_professor_responsavel | 1897a09aa3d819d1fbae717c52f8af96 | true | false | true |
| `public.setup_active_ano_letivo` | 603f357937db7607971cfbf5d6c27da5 | anos_letivos | 7315aa2e1dcb7a0c5ccd1190241a295d | true | false | true |
| `public.sinalizar_desistencia_matricula` | f85085c5c1f9773e10222c30192d2a72 | matricula_desistencia_sinalizacoes | 037b7f77a230263646ccd263ece77b4c | true | false | true |
| `public.soft_delete_aluno` | 1568238d769205078d763e1124ffec23 | alunos | e98d903c7e641587996e0a5ed79e9723 | true | false | true |
| `public.student_identity_restore` | 6285be7e7598917c7f63bf8ad139b2cc | alunos | 63997a1b364bc2d9f807bdadfc0e1a0d | true | false | true |
| `public.student_integrity_auth_bind` | 5b9219e2f6a90ab5d000dcaa26bd6a5a | alunos, escola_users | 14a95b9b65cc2d007a5bf24e06da7ab7 | true | false | false |
| `public.student_integrity_edit` | 024ad372149f2b469e7e91dcde03718e | alunos | bda6e639582b33a5b140b2c8e71bacb0 | true | false | true |
| `public.student_integrity_register` | 76635333617815018666f3afef58b4d2 | alunos, outbox_events | 62ab926175e52515d4aa1cf59bbce0b7 | true | false | true |
| `public.super_admin_reclassificar_aluno_turma` | 9cf5f37bce450fdb59f90ec056835c2d | matriculas | 1b2f291cdc33e482b6baade011cd240f | true | false | true |
| `public.super_admin_reconciliar_mensalidade_transferida` | 18de6f0e8aae74bdd7f7810f76e7ca7b | mensalidades | 498f4c51178adac6f033618223d0294a | true | false | true |
| `public.sync_reclassificacoes_virada` | d24cee6550e84942ac90faab9edc3fc5 | matricula_reclassificacoes | 41751548421ac973a2d433e40d3d8cca | true | false | true |
| `public.tg_fill_turma_disciplinas` | ef404201d0f61355881fb239c60f2b85 | turma_disciplinas | 52c81ae826991af8543293ae2019a647 | false | false | false |
| `public.transferir_aluno_turma` | d02aa307765c2ed45b7d5a204a3ebb18 | matriculas | 6332754bd96d32c26b609f797901d9fd | true | false | true |
| `public.transferir_matricula` | ea0bdca7b0192ecaa44860082f322f71 | matriculas | ecf6bbc4e9e0f731d00a2ece00dd5a1b | true | false | false |
| `public.transferir_turma_em_lote` | d4c38b7c94739ed01a534de10c00b405 | matriculas | d0b0717b7161c718177eaade2ebe23c9 | true | false | true |
| `public.trg_matriculas_status_audit` | b23d46ca1d5c5f53c48a3b3b57928d35 | matriculas_status_audit | be6918237fd0cce8f6fdf3b1cf215028 | true | false | false |
| `public.trg_sync_professor_escola_user` | dd6ca167b4ed3f2c923c83c7acbde17a | escola_users | 04a4f9d95261eeba4e5b5da221a44017 | false | false | false |
| `public.trigger_archive_document_outbox` | 81ad7d49b29806708fddbe3e906f8bcd | outbox_events | bd9f15edeaa9d737d7edb38d41d35548 | true | false | false |
| `public.trigger_financeiro_lancamento_outbox` | d22741b99e993478299894a8b27a1bf0 | outbox_events | 52019fb10402dcda082bd41ba7f91fe6 | false | false | false |
| `public.trigger_matricula_outbox` | 69e35a6a23162c3f2abea5cbd3ebd4c4 | outbox_events | 325756a3edc50f904c2c6a4e84400e93 | false | false | false |
| `public.trigger_nota_outbox` | a9ebdcbe9888b96751900b599e03665f | outbox_events | 3c42c6bf74f4501a0db402caa06ab0b0 | false | false | false |
| `public.trigger_pagamento_recibo_outbox` | b161a3b193205fcc84a3a2054cba6169 | outbox_events | 96ddc4a3eaacf7d808a5421df74e0cc3 | true | false | false |
| `public.trigger_presenca_outbox` | 1478864f21b8aa9c5542e8ae5c2d6e5d | outbox_events | 6f3bc45f42b97d6f8dba9a777ddd6a28 | false | false | false |
| `public.trocar_professor_turma_disciplina_atomic` | 44de94ea01ad0b85714eb70fdc719ad6 | turma_disciplinas, turma_disciplinas_professores, turmas | 42dbb5a18829e1db3192cf29c6559528 | true | false | true |
| `public.try_start_pautas_lote_job` | 88893e20e8e9204682bcac996214dedc | pautas_lote_jobs | 056c6dde6682dbbfdcc2ff7f3207b656 | false | true | true |
| `public.turma_set_status_fecho` | d909d115d547be64b59e31f190fd1c8d | turmas | ffcfdaa4a94b8cbb8394e5b723e51c0b | true | false | true |
| `public.update_import_configuration` | c8ab98d38fbe7950f4a008070d7afc41 | cursos, turmas | 9dc3d372807074cbde953aa080dc4dbc | true | false | true |
| `public.upsert_bulk_periodos_letivos` | 61a5a68039d67206d634b0f4abd84438 | periodos_letivos | baf25b6e82621d6ed77935e6781b8dd6 | true | false | true |
| `public.upsert_frequencias_batch` | 7c101c53e17c36cfe8f898c659a87a51 | frequencias | f69fed39cc0b420e002e5dfca984176f | true | false | true |
| `public.upsert_historico_transitado` | b2bfa8e5af15335bc01c878570ea5711 | historico_transitado_anos, historico_transitado_notas | 4ad00610effdc7eeed3b3ceae4fd9677 | true | false | true |
| `public.validar_pagamento` | 49f6723f6f9bdeeb9bfe6a6ecf51de9c | pagamento_intents, pagamentos | a7744312335aac27bc85aa26e073fbc9 | true | false | true |

## Consulta reproduzível

```sql
with scope as (
select c.oid,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relkind in ('r','p') and c.relname !~ '^(_bk_|curtume_|formacao_|fiscal_|frequencias_[0-9]|lancamentos_[0-9])' and
(c.relname in ('anos_letivos','lancamentos','notas_avaliacoes','pauta_conclusoes','pautas_lote_itens','exame_componentes','exame_resultados','exame_sessoes','excecoes_pauta','melhoria_nota_pedidos','historico_disciplinas','historico_transitado_anos','historico_transitado_notas','matricula_reclassificacoes','matricula_counters','matricula_desistencia_reativacoes','matricula_desistencia_sinalizacoes','matriculas_cursos','matriculas_status_audit','cursos','cursos_globais_cache','curso_professor_responsavel','school_offering_med_year_profiles','calendario_template_items','calendario_templates','calendarios_oficiais_anos','calendario_avaliacoes','calendario_avaliacoes_auditoria','documentos_emitidos','documentos_sequencia','official_document_exports','official_document_template_versions','official_document_templates','pagamento_intents','tabelas_mensalidade','turma_janelas_cobranca','turma_disciplinas_professores','virada_importacao_linhas','staging_alunos','outbox_events','outbox_notificacoes','communication_outbox','permissions','escola_user_polos','configuracoes_financeiro','configuracoes_curriculo','balcao_pauta_turma_correction_nonce','sistemas_notas')
or c.relname ~ '^(periodos_letivos|calendario_eventos|turmas|turma_disciplinas|matriculas|alunos|classes|curso_curriculos|curso_matriz|school_education_offerings|modelos_avaliacao|avaliacoes|notas|frequencias|frequencia_status_periodo|historico_anos|historico_snapshot_locks|pautas_oficiais|pautas_lote_jobs|mensalidades|financeiro_.*|pagamentos|recibos|virada_importacoes|fechamento_academico_jobs|fechamento_academico_job_steps|escola_users|escola_user_roles|raa_.*|rematricula.*|.*pap.*|.*estagio.*|.*bolsa.*|.*preco.*|.*precario.*)$')
), funcs as (select p.oid,n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) args,p.prosrc,p.prosecdef,pg_get_functiondef(p.oid) def from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','internal','klasse_connect_private') and p.prokind in ('f','p')),
writers as (select f.nspname schema,f.proname name,md5(f.nspname||'.'||f.proname||'('||f.args||')') signature_hash, md5(f.def) definition_hash, array_agg(s.relname order by s.relname) targets,f.prosecdef definer, has_function_privilege('anon',f.oid,'execute') anon,has_function_privilege('authenticated',f.oid,'execute') auth from funcs f join scope s on f.prosrc ~* ('\m(insert\s+into|update|delete\s+from|truncate(\s+table)?|merge\s+into)\s+(only\s+)?(public\s*\.\s*)?"?'||s.relname||'"?\M') group by f.oid,f.nspname,f.proname,f.args,f.def,f.prosecdef),
objects as (
select 'table' kind,s.relname::text key,md5(concat_ws('|',c.relrowsecurity,c.relforcerowsecurity,(select string_agg(a.attname||':'||format_type(a.atttypid,a.atttypmod)||':'||a.attnotnull||':'||coalesce(pg_get_expr(d.adbin,d.adrelid),''),'|' order by a.attnum) from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=s.oid and a.attnum>0 and not a.attisdropped),(select string_agg(r||':'||v||':'||has_table_privilege(r,s.oid,v),'|' order by r,v) from unnest(array['anon','authenticated','service_role']) r cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) v))) hash from scope s join pg_class c on c.oid=s.oid
union all select 'trigger',s.relname||'.'||t.tgname,md5(pg_get_triggerdef(t.oid)||'|'||t.tgenabled::text||'|'||md5(pg_get_functiondef(t.tgfoid))) from scope s join pg_trigger t on t.tgrelid=s.oid and not t.tgisinternal
union all select 'policy',s.relname||'.'||p.policyname,md5(concat_ws('|',p.permissive,p.roles::text,p.cmd,p.qual,p.with_check)) from scope s join pg_policies p on p.schemaname='public' and p.tablename=s.relname
union all select 'constraint',s.relname||'.'||c.conname,md5(pg_get_constraintdef(c.oid)||'|'||c.convalidated) from scope s join pg_constraint c on c.conrelid=s.oid
union all select 'index',s.relname||'.'||c.relname,md5(pg_get_indexdef(i.indexrelid)||'|'||i.indisvalid||'|'||i.indisready) from scope s join pg_index i on i.indrelid=s.oid join pg_class c on c.oid=i.indexrelid
) select jsonb_build_object('objects',(select jsonb_agg(jsonb_build_array(o.kind,md5(o.kind||'|'||o.key),left(o.key,55),substr(o.key,56,55),o.hash) order by o.kind,o.key) from objects o),'writers',(select jsonb_agg(jsonb_build_array(w.schema,w.name,w.signature_hash,w.definition_hash,w.targets,w.definer,w.anon,w.auth) order by w.schema,w.name,w.signature_hash) from writers w)) result
```

Paridade funcional não aprovada. Nenhuma RPC de negócio executada ou alteração em banco.