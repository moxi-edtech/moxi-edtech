# Inventário de catálogo — ciclo lectivo

2026-12-06. Comparação de metadados somente leitura: principal PG17 e homologação PG17. Escopo de tabelas por nomes explícitos e padrões RAA/rematrícula/PAP/estágio/bolsa/preço, conforme consulta abaixo. Não inclui dados escolares. Detecção de writers por regex DML textual em prosrc (public/internal/klasse_connect_private), não prova cobertura de SQL dinâmico, cascatas, wrappers indirectos, outras schemas ou APIs. Hashes de definições e grants não equivalem a comportamento homologado.

## Resumo

| Tipo | Principal | Homologação | Iguais | Divergentes | Ausentes na homologação | Extras na homologação |
|---|---:|---:|---:|---:|---:|---:|
| constraint | 242 | 241 | 241 | 0 | 1 | 0 |
| index | 277 | 276 | 274 | 1 | 2 | 1 |
| policy | 104 | 104 | 104 | 0 | 0 | 0 |
| table | 31 | 31 | 29 | 2 | 0 | 0 |
| trigger | 254 | 246 | 243 | 3 | 8 | 0 |
| writer | 130 | 127 | 118 | 9 | 3 | 0 |

## Divergências

| Tipo | Objecto | Estado | Hash principal/extra | Hash homologação |
|---|---|---|---|---|
| constraint | `modelos_avaliacao.raa_typed_model_default_activation_gate_v1` | missing | 15dbc666beddd298564e47de9a7a9043 | — |
| index | `matriculas.idx_matriculas_escola_ano_status` | different | b33bab57a730291a6ed63c93562dd96e | a654680a546956f9f56e5ff2d1938f05 |
| index | `modelos_avaliacao.modelos_avaliacao_curso_tipo_default_v1` | missing | b74f01845fe921582be02a2550e167aa | — |
| index | `modelos_avaliacao.modelos_avaliacao_escola_tipo_default_v1` | missing | d7d0a670f08b1bf493d104a37143be95 | — |
| table | `pautas_oficiais` | different | edfbce18112e92f9ee7c8af4a85fdff0 | 6372960d93840cd7a5ca069dcaf0a75b |
| table | `turma_disciplinas` | different | 2ecfd728041d28770981824568083a38 | 90e2ed7a8566f9ce5dbff4478b24786f |
| trigger | `avaliacoes.raa_guard_stage_assessment_write_v1` | missing | c96114cbee31effe5b9c3c5578055e4f | — |
| trigger | `calendario_eventos.klasse_sms_calendar_change` | different | 5c68e30729e7b593178af915fdf90ce9 | 793caaac6115940223bb8f3911b0abeb |
| trigger | `frequencias.a_01_curricular_eligibility` | missing | 6deb1f977d3e12ac6143f29912c61e57 | — |
| trigger | `matriculas.a_01_curricular_move` | missing | 9a83b9664982a4a8105e27dd83881936 | — |
| trigger | `modelos_avaliacao.raa_model_default_write_guard_v1` | missing | 5dbe51beb2679587f597f2a05223b2d3 | — |
| trigger | `notas.a_01_curricular_eligibility` | missing | d90121ac2731791f3770adf1bb75a4c6 | — |
| trigger | `notas.raa_guard_stage_grade_reference_v1` | missing | 527566f796df51a380d609416af5a25b | — |
| trigger | `pautas_oficiais.a_01_curricular_publication` | missing | f1a18f3191316524c6bcdd04dd737f31 | — |
| trigger | `pautas_oficiais.klasse_sms_pauta_change` | different | 7c0aac19c11931335b36cff7db3b8115 | daaf4107514bbebb541fdc2c1097aa6a |
| trigger | `turma_disciplinas.raa_offering_snapshot_guard_v1` | missing | d1d059abf74103a111f46e55c7012975 | — |
| trigger | `turma_disciplinas.trg_turma_disciplinas_assessment_identity` | different | d1ccf35bd89e33d0ff45e3d399035699 | 102cf5ede550080086d3193247646035 |
| writer | `internal.raa_create_model_v1(p_escola uuid, p_nome text, p_tipo` | missing | 8b8adb478c2b2f2e78c4db60938d54bf | — |
| writer | `internal.raa_prepare_stage_v1(p_escola uuid, p_matricula uuid, ` | missing | dfa8ff87406e28758dbfc604b80b0b18 | — |
| writer | `internal.raa_set_model_default_v1(p_escola uuid, p_curso uuid, ` | missing | fa32f7720663a3066ddad53deb10f6a2 | — |
| writer | `public.admissao_convert_to_matricula(p_escola_id uuid, p_candid` | different | 0c7a5773364ab8eceb9b4d33c9639ad1 | ce289a89f46a67d25e7036af04376710 |
| writer | `public.aplicar_virada_importacao(p_importacao_id uuid)` | different | 10682dcc2843cdfc3127b603825bb60a | 49889a1c5d40c1d2362b964c8de27798 |
| writer | `public.curriculo_create_avaliacoes_for_turmas(p_escola_id uuid,` | different | 02d5ee63b6142df8adb666dd9bfa380d | ed1d9b855a5b933aaf7da330421cad1b |
| writer | `public.curriculo_sync_published_offerings(p_escola_id uuid, p_c` | different | 23021bea0326d0a21e1ab74c172d4f16 | fd8fbd6b49d7895f226955688fdb545b |
| writer | `public.gerar_turmas_from_curriculo(p_escola_id uuid, p_curso_id` | different | 3edf403c024fa9f25a12b78af1bc3b09 | 475ffb88e71abf7ebed1db075c6dc04f |
| writer | `public.importar_alunos_v4(p_import_id uuid, p_escola_id uuid, p` | different | 4cb90ba7cc56e52e5cacc90090f0a199 | 4361ef515924075c8021b5f1ff543a28 |
| writer | `public.lancar_notas_batch(p_escola_id uuid, p_turma_id uuid, p_` | different | 2b4074de8d90f16ef0f2a94655f9bbe1 | 091209c3d4f572d5095183d23f6a24eb |
| writer | `public.promover_aluno_pos_pagamento(p_escola_id uuid, p_aluno_i` | different | be9f9e073bbdbb0ffcf7c52739938953 | e6af1a8079ba81c0214438c4ba74b6af |
| writer | `public.student_integrity_edit(p_escola_id uuid, p_aluno_id uuid` | different | de69b9c7ce3a7e88e37cd4063e4417a0 | ac8df4efe9c495ef12a21dd0e8ea7dbf |
| index | `modelos_avaliacao.modelos_avaliacao_curso_default_ux` | extra | d48e6ea1fd301413c0cdd2b31ac515a9 | — |

## Escritores directos candidatos — principal

| Função/assinatura | Tabelas | Definer | Anon execute | Authenticated execute | Hash da definição |
|---|---|---|---|---|---|
| `internal.activate_med_annual_offering_pointers()` | school_education_offerings | true | false | false | 6d66ad36414fed9086e729f5cd2cf302 |
| `internal.bootstrap_new_school_med_terms()` | periodos_letivos | true | false | false | a7b46ca5e09ea68f604d4cab57f36c48 |
| `internal.curriculo_publish_legacy(p_escola_id uuid, p_curso_id uuid, p_ano_letivo_id uuid, p_version integer, p_rebuild_turmas boolean)` | curso_curriculos, curso_matriz | false | false | true | 7dc90e029acbf67928e14a73440763db |
| `internal.curriculo_publish_single(p_escola_id uuid, p_curso_id uuid, p_ano_letivo_id uuid, p_version integer, p_rebuild_turmas boolean, p_classe_id uuid)` | curso_curriculos, curso_matriz | false | false | true | 9cd7541acb51b076efd0c1844de8ba6a |
| `internal.raa_create_model_v1(p_escola uuid, p_nome text, p_tipo text, p_componentes jsonb, p_regras jsonb, p_formula jsonb, p_default boolean)` | modelos_avaliacao | true | false | true | 43d45effbd13256204526f46a70a67fa |
| `internal.raa_prepare_stage_v1(p_escola uuid, p_matricula uuid, p_td uuid, p_periodo uuid)` | avaliacoes, turma_disciplinas | true | false | true | 1d9f1f242f910eb5d3401acd039b794f |
| `internal.raa_set_model_default_v1(p_escola uuid, p_curso uuid, p_tipo text, p_modelo uuid)` | modelos_avaliacao | true | false | true | e8f89068795b034a8b4f9986661a09ac |
| `internal.student_identity_archive(p_escola_id uuid, p_source_id uuid, p_canonical_id uuid, p_operation_id uuid, p_reason text)` | alunos | true | false | false | 6351dd6b8f5f6bade263fb6e6f919131 |
| `internal.sync_matricula_financeiro_turma_v1()` | mensalidades | true | false | false | b0027ca124565e0ca899fff722231f6b |
| `public.activate_aluno_after_matricula()` | alunos | false | false | false | 2f353b579b4608bbf4258a2cb929cea6 |
| `public.admissao_convert(p_candidatura_id uuid, p_turma_id uuid, p_metodo_pagamento text, p_comprovativo_url text, p_amount numeric, p_idempotency_key text)` | alunos | true | false | true | 77b6091cdcd1e6a91f0f84bea6d0e2f6 |
| `public.admissao_convert_to_matricula(p_escola_id uuid, p_candidatura_id uuid, p_metadata jsonb)` | alunos | true | false | true | e390288650f26c9e800417163ec72dab |
| `public.aluno_atualizar_contatos_proprios(p_escola_id uuid, p_aluno_id uuid, p_email text, p_telefone text, p_endereco text)` | alunos | true | false | true | 400ef5fd0c6c83da691d55c2a2de0f14 |
| `public.aluno_submeter_comprovativo_pagamento(p_mensalidade_id uuid, p_evidence_url text, p_valor_informado numeric, p_meta jsonb, p_mensagem text)` | pagamentos | true | false | true | 13fa0a4fad668813a4ca9c98fd950774 |
| `public.aplicar_calendario_med_canonico_v1(p_escola_id uuid, p_ano_base integer, p_periodos jsonb, p_eventos jsonb, p_ofertas jsonb)` | anos_letivos, calendario_eventos, periodos_letivos, school_education_offerings | true | false | true | 6f45829a67d4dd057490ac4bad5112a1 |
| `public.aplicar_desconto_familiar_interno(p_escola_id uuid, p_ano_letivo_id uuid)` | matriculas, mensalidades | true | false | false | 42494671ffb0076d8adafa3d56871815 |
| `public.aplicar_virada_importacao(p_importacao_id uuid)` | historico_anos, matriculas, notas, virada_importacoes | true | false | true | fd660e69f5da0d8b2ae3acb0c3601c05 |
| `public.aprovar_turmas(p_escola_id uuid, p_turma_ids uuid[])` | matriculas, turmas | true | false | true | e86ce690216825d1e4a7edb19006654a |
| `public.aprovar_turmas(p_turma_ids uuid[], p_escola_id uuid)` | turmas | true | false | true | dedb4a48dfda732b19a2f476581497d1 |
| `public.aprovar_virada_importacao(p_importacao_id uuid)` | virada_importacoes | true | false | true | 01e2a62e1145fd407756b206d61b8078 |
| `public.assign_professor_turma_disciplina_atomic(p_escola_id uuid, p_turma_id uuid, p_curso_matriz_id uuid, p_professor_id uuid, p_horarios jsonb, p_planejamento jsonb)` | turma_disciplinas | true | false | true | 64845ebc597ccd9dc04001aadef4e536 |
| `public.assign_teacher_regime_atomic(p_escola_id uuid, p_turma_id uuid, p_regime text, p_professor_id uuid, p_matriz_ids uuid[])` | turmas | true | false | true | ae3a8cd0b0436f657354c686ee343333 |
| `public.balcao_concluir_publicacao(p_escola_id uuid, p_matricula_id uuid, p_chave uuid, p_token uuid, p_sucesso boolean)` | pautas_oficiais | true | false | true | 2fe732de4713160d9bde9f5a6140bddc |
| `public.balcao_corrigir_turma_origem_pauta(p_escola_id uuid, p_matricula_id uuid, p_turma_destino_id uuid)` | matriculas | true | false | true | efe07d74c3a7f419d4a396261b2f86c0 |
| `public.balcao_resolver_academico(p_escola_id uuid, p_matricula_id uuid, p_acao text, p_payload jsonb, p_chave uuid)` | pautas_oficiais, raa_eja_avaliacoes_oficiais, raa_eja_frequencias_oficiais | true | false | true | d5ddffef658b4840b2b721e346852074 |
| `public.clone_academic_structure(p_escola_id uuid, p_from_ano_id uuid, p_to_ano_id uuid, p_clone_professores boolean)` | turmas | true | false | true | 1e31b44327f9c55a651a7af7aec6569a |
| `public.clone_academic_structure_v1(p_escola_id uuid, p_from_session_id uuid, p_to_session_id uuid, p_readjust_percent numeric)` | periodos_letivos, turma_disciplinas, turmas | true | false | true | 26c8e3a15cf422c17c5c22eaaa6f3a27 |
| `public.config_commit(p_escola_id uuid, p_ano_letivo_id uuid, p_changes jsonb, p_idempotency_key text, p_user_id uuid)` | curso_curriculos, periodos_letivos, turma_disciplinas | true | false | true | 06098d521fda1de3eee2c33a8963948f |
| `public.confirmar_conciliacao_transacao(p_escola_id uuid, p_transacao_id uuid, p_aluno_id uuid, p_mensalidade_id uuid, p_user_id uuid)` | mensalidades | true | false | true | d207a49c34b74c33c21cba9587fafa24 |
| `public.confirmar_matricula(p_matricula_id uuid)` | matriculas | true | false | false | d7d08205e0f3446b5c03e78a1a0cd24b |
| `public.confirmar_matricula_core(p_aluno_id uuid, p_ano_letivo integer, p_turma_id uuid, p_matricula_id uuid)` | alunos, matriculas | true | false | false | e08307cea6d48077f421c5fa9106cff0 |
| `public.corrigir_nome_aluno_balcao(p_aluno_id uuid, p_escola_id uuid, p_nome text, p_nome_anterior text)` | alunos | true | false | true | 1947f890063459bc61e31d6526a2ad00 |
| `public.create_or_get_turma_by_code(p_escola_id uuid, p_ano_letivo integer, p_turma_code text)` | turmas | true | false | true | db44fdabcef99dbe34a4e49f97a23a19 |
| `public.create_or_update_professor_academico(p_escola_id uuid, p_user_id uuid, p_profile jsonb, p_teacher jsonb, p_disciplina_ids uuid[])` | escola_users | true | false | true | a9f55891d712f4201181d340caac1ff3 |
| `public.curriculo_backfill_matriz_from_preset(p_escola_id uuid, p_curso_id uuid)` | curso_matriz | true | false | true | 00c36b83ef68daf28062434a7b6c84cb |
| `public.curriculo_create_avaliacoes_for_turmas(p_escola_id uuid, p_curso_id uuid, p_ano_letivo_id uuid, p_classe_id uuid)` | avaliacoes | false | true | true | 514e65e171c55d2f60061b2ce9b26c36 |
| `public.curriculo_install_orchestrated(p_escola_id uuid, p_preset_key text, p_ano_letivo_id uuid, p_auto_publish boolean, p_generate_turmas boolean, p_custom_data jsonb, p_advanced_config jsonb, p_idempotency_key text)` | classes, curso_curriculos, curso_matriz | true | false | true | 16c271f557dde2ab9bd9d03207865cbc |
| `public.curriculo_sync_published_offerings(p_escola_id uuid, p_curso_id uuid, p_ano_letivo_id uuid, p_classe_id uuid)` | turma_disciplinas | false | false | true | d72f3842dfa1a2fffa20407e3437f3e4 |
| `public.curriculum_recalc_status(p_escola_id uuid, p_curso_matriz_id uuid)` | curso_matriz | true | false | true | 04e6ac366a24c5c04a4b296dadc128f0 |
| `public.curso_matriz_fill_curriculo_id()` | curso_curriculos | false | false | false | f4d5fddff53ce2215e9c6560e61563ab |
| `public.curtume_2025_espelhar_notas_finais(p_escola_id uuid, p_limite integer)` | avaliacoes, notas | true | false | true | 5135945fb8ca1267dcc98ea8bd4cdd65 |
| `public.curtume_2025_espelhar_notas_finais_manutencao(p_escola_id uuid, p_limite integer)` | avaliacoes, notas | true | false | false | b714bc046b1b358cc0568563d5b23363 |
| `public.curtume_2025_regularizar_origem_documental(p_escola_id uuid, p_matricula_id uuid, p_aluno_id uuid, p_referencia text, p_motivo text)` | matriculas | true | false | true | 81b0840d5a454eeec8abe8df1864c09c |
| `public.cutover_ano_letivo_retroativo(p_escola_id uuid, p_from_session_id uuid, p_to_session_id uuid)` | anos_letivos, matriculas | true | false | true | be5213838d76a3fbcf94fe975c7ac781 |
| `public.cutover_ano_letivo_v1(p_escola_id uuid, p_from_session_id uuid, p_to_session_id uuid)` | anos_letivos | true | false | true | 910d4cf9735762a8a429466fc461ccfb |
| `public.cutover_ano_letivo_v2(p_escola_id uuid, p_from_session_id uuid, p_to_session_id uuid, p_conflict_strategy text)` | anos_letivos, matriculas, mensalidades, turmas | true | false | true | 4b6b4a21aa8be14d08aaf4f21ede561a |
| `public.cutover_ano_letivo_v3(p_escola_id uuid, p_from_session_id uuid, p_to_session_id uuid)` | anos_letivos | true | false | true | 3d59f90c5d29b93323c485ecb6fc2ed8 |
| `public.ensure_aluno_from_escola_usuario()` | alunos | true | false | false | 2fdd8cd90d160d608cedb94be961a462 |
| `public.ensure_escola_user_professor()` | escola_users | false | false | false | bdd09b3238c339e9bf5be082faab3c45 |
| `public.ensure_k12_course_offering(p_escola_id uuid, p_course_id uuid, p_curriculum_preset_id text)` | school_education_offerings | true | false | true | c2cfd5249014e7812d7a09225f2db482 |
| `public.estornar_mensalidade(p_mensalidade_id uuid, p_motivo text)` | mensalidades | true | false | false | df9830d66a078e117c8d7191c2648e0a |
| `public.fechar_periodo_academico(p_escola_id uuid, p_turma_id uuid, p_periodo_letivo_id uuid)` | frequencia_status_periodo, periodos_letivos | false | true | true | fa7e84b8d8abb8d0f8a04d8d584ae2ea |
| `public.fill_frequencias_periodo_letivo()` | frequencias | true | false | false | eab1529d20a22c5dc470b7cfe55c1259 |
| `public.finalistas_concluir_arquivar(p_escola_id uuid, p_reclassificacao_ids uuid[], p_motivo text)` | matriculas | true | false | true | 910799fa4962695d0916f9c84960fa22 |
| `public.finalistas_matricular_novo_ciclo(p_escola_id uuid, p_reclassificacao_ids uuid[], p_turma_destino_id uuid, p_motivo text)` | matriculas | true | false | true | 99940c07bf739a355d615c1810131b1d |
| `public.finalizar_matricula_blindada(p_escola_id uuid, p_matricula_id uuid, p_motivo text, p_is_override_manual boolean, p_status_override text)` | historico_anos, matriculas | true | false | true | 34d1aa93b458f99a9150afa41b44334e |
| `public.finalizar_origem_academica(p_escola_id uuid, p_matricula_id uuid, p_resultado_final text, p_fonte text, p_motivo text, p_observacao text)` | historico_anos, matriculas | true | false | true | cbfab5a33253865f9d427a35e2dda529 |
| `public.finalizar_rematricula_balcao(p_escola_id uuid, p_aluno_id uuid, p_matricula_origem_id uuid, p_ano_letivo_id uuid, p_destino_turma_id uuid, p_pedido_id uuid)` | matriculas | true | false | true | df897c95f7bf59097d75248b38779f51 |
| `public.finance_confirm_payment(p_intent_id uuid, p_dedupe_key_override text)` | mensalidades, pagamentos | false | true | true | e2b8014c1de398e49aa5b89aa02e6a77 |
| `public.financeiro_alocar_pagamento_multiplas_mensalidades(p_pagamento_id uuid, p_alocacoes jsonb, p_actor_id uuid)` | mensalidades | true | false | false | 346403646b716dcef48fcf4909541817 |
| `public.financeiro_aplicar_pagamento_existente(p_pagamento_id uuid, p_actor_id uuid)` | mensalidades | true | false | false | 9f4e1e0e785828c5b354056a428f38f5 |
| `public.financeiro_materialize_intent_payment()` | pagamentos | true | false | false | 756a3211aa51aa219d5647b7cacc8af8 |
| `public.financeiro_registrar_pagamento_secretaria(p_escola_id uuid, p_aluno_id uuid, p_mensalidade_id uuid, p_valor numeric, p_metodo pagamento_metodo, p_reference text, p_evidence_url text, p_gateway_ref text, p_meta jsonb)` | pagamentos | true | false | true | 173557bbc358f0d896e1d0d6d10b6df1 |
| `public.financeiro_settle_pagamento(p_escola_id uuid, p_pagamento_id uuid, p_settle_meta jsonb)` | pagamentos | true | false | true | e9f16d7ec6a9f95852b625fbc341ffae |
| `public.fix_academic_session_ids(p_escola_id uuid)` | matriculas, turmas | true | false | true | 76c767a2e7442c5b1aab218f46515a85 |
| `public.fn_ledger_insert_once(p_escola_id uuid, p_aluno_id uuid, p_tipo financeiro_tipo_transacao, p_origem financeiro_origem, p_referencia_tabela text, p_referencia_id uuid, p_tipo_evento text, p_versao_evento integer, p_event_key text, p_valor numeric, p_data_competencia date, p_descricao text, p_metadata jsonb)` | financeiro_ledger | true | false | false | e17f022f21fc86a10c5e9f9821b13988 |
| `public.fn_transitar_alunos(p_escola_id uuid, p_turma_origem_id uuid, p_turma_destino_id uuid, p_ano_letivo_origem integer, p_ano_letivo_dest integer, p_aluno_ids uuid[])` | matriculas | true | false | true | 621069d986cbc7c190ca532391937d12 |
| `public.garantir_vinculo_financeiro_rematricula(p_escola_id uuid, p_matricula_id uuid, p_ano_letivo_id uuid)` | matriculas | true | false | true | 10ab15ef9d0d9c4b65ba53d98c02b219 |
| `public.gerar_historico_anual(p_matricula_id uuid)` | historico_anos | true | false | true | cc4f5626b6109191de99e97e9bca2321 |
| `public.gerar_mensalidades_lote(p_escola_id uuid, p_ano_letivo integer, p_mes_referencia integer, p_dia_vencimento_default integer, p_turma_id uuid)` | mensalidades | true | false | true | eb3f2735636ecd29571a58ea7ebe6ff4 |
| `public.gerar_mensalidades_nova_matricula()` | mensalidades | true | false | false | 333b2a8a0da71bd13a701e51f38c04e1 |
| `public.gerar_turmas_from_curriculo(p_escola_id uuid, p_curso_id uuid, p_ano_letivo integer, p_generation_params jsonb)` | turma_disciplinas, turmas | true | false | true | 172d9fd340db393917b62f51ee16c184 |
| `public.gerar_turmas_from_curriculo(p_escola_id uuid, p_curso_id uuid, p_ano_letivo integer, p_generation_params jsonb, p_idempotency_key text)` | turma_disciplinas, turmas | true | false | true | 915f9d34fc7101404fb8c5f82050a3f9 |
| `public.hard_delete_aluno(p_aluno_id uuid, p_reason text)` | alunos | true | false | true | 17b44e2c5a7ddefabfb98bcbe28a468b |
| `public.hard_delete_curso(p_curso_id uuid, p_escola_id uuid)` | classes, turmas | false | true | true | fc9b0fc9eec2f673068ba75bbe7446f0 |
| `public.historico_set_snapshot_state(p_escola_id uuid, p_matricula_ids uuid[], p_ano_letivo_id uuid, p_novo_estado text, p_motivo text, p_run_id uuid)` | historico_anos, historico_snapshot_locks | true | false | true | b46b69eebfe71c70a1cd7cf0dac462c1 |
| `public.horario_auto_configurar_cargas(p_escola_id uuid, p_turma_id uuid, p_strategy text, p_overwrite boolean)` | turma_disciplinas | true | false | true | 1d99d0ecb9b92c4a3d7ce72511af91e4 |
| `public.importar_alunos(p_import_id uuid, p_escola_id uuid, p_ano_letivo integer)` | alunos, matriculas, turmas | true | false | false | 1a061862806268daa2b3c06b22af4a07 |
| `public.importar_alunos_v2(p_escola_id uuid, p_ano_letivo integer, p_import_id uuid, p_alunos jsonb)` | alunos, matriculas, turmas | true | false | false | 384b0c3b6874bedf7f0c7574b35e0a96 |
| `public.importar_alunos_v4(p_import_id uuid, p_escola_id uuid, p_modo text, p_data_inicio_financeiro date)` | alunos, matriculas, turmas | true | false | false | 507723f8eb54365bd3c4fae9237e41ab |
| `public.increment_pautas_lote_job(p_job_id uuid, p_success boolean, p_failed boolean)` | pautas_lote_jobs | true | false | false | 20a406b880c463bb8a5e001a60b0566c |
| `public.klasse_bolsa_candidatura_matriculada()` | matriculas | true | false | false | 5d153dd341fefb42006f4e860fff0034 |
| `public.klasse_definir_bolsa_integral(p_escola_id uuid, p_aluno_id uuid, p_matricula_id uuid, p_bolseiro boolean, p_motivo text, p_vigencia_inicio date, p_regularizacao_retroativa boolean, p_justificativa text)` | matriculas, mensalidades | true | false | true | 2c6fc3e9e52693752036aaf0681241e2 |
| `public.klasse_definir_bolsa_parcial(p_escola_id uuid, p_aluno_id uuid, p_matricula_id uuid, p_percentagem numeric, p_motivo text, p_vigencia_inicio date, p_regularizacao_retroativa boolean, p_justificativa text)` | matriculas, mensalidades | true | false | true | bd29d3066203e4aae854d5123f84f37e |
| `public.klasse_reconciliar_bolsa_matricula()` | mensalidades | true | false | false | 63433db12064fb092f9ffc8f47dca1d5 |
| `public.lancar_notas_batch(p_escola_id uuid, p_turma_id uuid, p_disciplina_id uuid, p_turma_disciplina_id uuid, p_trimestre integer, p_tipo_avaliacao text, p_notas jsonb, p_is_isento boolean)` | avaliacoes, notas | true | false | true | 32b06e2b5f0852d55e0ac7fff3b82e5f |
| `public.liberar_acesso_alunos_v2(p_escola_id uuid, p_aluno_ids uuid[], p_canal text)` | alunos | true | false | true | 22e495366c976392762084602ba52d94 |
| `public.matricular_lista_alunos(p_escola_id uuid, p_turma_id uuid, p_ano_letivo integer, p_aluno_ids uuid[])` | matriculas | true | false | true | c6e740a5ff829e5da4224f5ea0e6b4a5 |
| `public.onboard_academic_structure_from_matrix(p_escola_id uuid, p_session_id text, p_matrix jsonb)` | classes, curso_curriculos, turmas | true | false | true | 7dc17483595c8a8e7ab5b238da109744 |
| `public.pauta_lote_publicacao_v1(p_job uuid, p_school uuid, p_turma uuid, p_period uuid, p_tipo text, p_actor uuid, p_action text, p_token uuid)` | pautas_oficiais | true | false | false | 0d58504183683e01a4eb33ad60612eb9 |
| `public.preparar_aluno_para_rematricula(p_escola_id uuid, p_aluno_id uuid, p_from_session_id uuid, p_to_session_id uuid, p_turma_destino_id uuid)` | matriculas | true | false | true | 1434fe5976196475415dc4cff9f1a710 |
| `public.prepare_curricula_for_academic_year(p_escola_id uuid, p_from_session_id uuid, p_to_session_id uuid)` | curso_curriculos, curso_matriz | true | false | true | e7c18560ecaae0f2d840bf8086e41232 |
| `public.promover_aluno_pos_pagamento(p_escola_id uuid, p_aluno_id uuid, p_from_session_id uuid, p_to_session_id uuid)` | matriculas | true | false | true | b313e2409d20ec929431666f223440c3 |
| `public.promover_aluno_pos_pagamento(p_escola_id uuid, p_aluno_id uuid, p_from_session_id uuid, p_to_session_id uuid, p_turma_destino_id uuid)` | matriculas | true | false | true | c4f21879ca96f7bcd65a107524098eed |
| `public.provisionar_escola_from_onboarding(p_request_id uuid, p_escola_id uuid, p_actor_id uuid)` | anos_letivos, classes, turmas | true | false | true | f7b344c52660a8093d358b024f46ebea |
| `public.ratificar_resultado_historico_escola(p_escola_id uuid, p_matricula_id uuid, p_resultado_confirmado text, p_referencia_documental text, p_motivo text)` | historico_anos | true | false | true | e3c3ea6a90f035758b59cec49baea1a9 |
| `public.reativar_matricula_desistente(p_matricula_id uuid, p_motivo text)` | matriculas | true | false | true | 4a49b4d8547fe75c0f0d0b3af9c3cced |
| `public.reclassificar_aluno_virada(p_escola_id uuid, p_matricula_id uuid, p_turma_destino_id uuid, p_motivo text)` | matriculas | true | false | true | a63410450b6841679edbc9fb43dc30fc |
| `public.refresh_frequencia_status_periodo_deprecated(p_turma_id uuid, p_periodo_letivo_id uuid)` | frequencia_status_periodo | false | true | true | e59e8f86f5ad7faf374e57627ef2c5f5 |
| `public.registar_desistencia_matricula(p_matricula_id uuid, p_motivo text)` | matriculas | true | false | true | 423033513a288ad2d1e88bde70061f6d |
| `public.registrar_pagamento(p_mensalidade_id uuid, p_metodo_pagamento text, p_observacao text, p_valor_pago numeric, p_promessa_liquidacao date)` | pagamentos | true | false | true | a7b89cb0ce93dca8e232c1159dfe399e |
| `public.rematricula_em_massa(p_escola_id uuid, p_origem_turma_id uuid, p_destino_turma_id uuid)` | matriculas | true | false | true | 3602ab44ffb6d1f7f62d0133a2546188 |
| `public.remediate_cutover_gaps(p_escola_id uuid, p_action text, p_dry_run boolean)` | mensalidades | true | false | true | edbce41b6a7f959668a75d79822a9c2a |
| `public.remove_teacher_assignment_atomic(p_escola_id uuid, p_turma_id uuid, p_disciplina_id uuid, p_professor_anterior_id uuid, p_scope text, p_expected_matriz_ids uuid[])` | turma_disciplinas, turmas | true | false | true | 9902853e4ed39e5fbcfff14f9cc99227 |
| `public.renumerar_matriculas_turma(p_turma_id uuid)` | matriculas | true | false | true | bbce42efaf337ab326c76797060888d5 |
| `public.replace_teacher_subjects_atomic(p_escola_id uuid, p_turma_id uuid, p_professor_novo_id uuid, p_scope text, p_expected jsonb)` | turmas | true | false | true | 0197ef7a7b624f6ac185174f9cb875a3 |
| `public.replace_teacher_titular_atomic(p_escola_id uuid, p_turma_id uuid, p_professor_anterior_id uuid, p_professor_novo_id uuid)` | turmas | true | false | true | bac1acddb9660fa008f512634e8b13f9 |
| `public.resolve_financeiro_mensalidade_reconciliacao(p_escola_id uuid, p_mensalidade_id uuid, p_problema text, p_acao text, p_target_matricula_id uuid, p_justificativa text, p_confirmacao boolean)` | mensalidades | true | false | true | ed32e12ff8e25c3f74bd43edcee1fbd4 |
| `public.retificar_classe_matricula(p_matricula_id uuid, p_turma_destino_id uuid, p_motivo text, p_confirmar_historico boolean)` | matriculas | true | false | true | 7b1ba4c7de7186be4a964b27362585d9 |
| `public.reverter_pagamento_realizado(p_pagamento_id uuid, p_motivo text, p_idempotency_key text)` | mensalidades, pagamentos | true | false | true | 912f681ca7487daccc45076a325854a6 |
| `public.setup_active_ano_letivo(p_escola_id uuid, p_ano_data jsonb)` | anos_letivos | true | false | true | 7315aa2e1dcb7a0c5ccd1190241a295d |
| `public.soft_delete_aluno(p_id uuid, p_deleted_by uuid, p_reason text)` | alunos | true | false | true | e98d903c7e641587996e0a5ed79e9723 |
| `public.student_identity_restore(p_escola_id uuid, p_archive_id uuid, p_operation_id uuid, p_reason text)` | alunos | true | false | true | 63997a1b364bc2d9f807bdadfc0e1a0d |
| `public.student_integrity_auth_bind(p_event_id uuid, p_user_id uuid)` | alunos, escola_users | true | false | false | 14a95b9b65cc2d007a5bf24e06da7ab7 |
| `public.student_integrity_edit(p_escola_id uuid, p_aluno_id uuid, p_patch jsonb)` | alunos | true | false | true | bda6e639582b33a5b140b2c8e71bacb0 |
| `public.student_integrity_register(p_escola_id uuid, p_payload jsonb)` | alunos | true | false | true | 62ab926175e52515d4aa1cf59bbce0b7 |
| `public.super_admin_reclassificar_aluno_turma(p_matricula_id uuid, p_turma_destino_id uuid, p_reprecificar_abertas boolean, p_reprecificar_pagas boolean, p_motivo text)` | matriculas | true | false | true | 1b2f291cdc33e482b6baade011cd240f |
| `public.super_admin_reconciliar_mensalidade_transferida(p_escola_id uuid, p_mensalidade_id uuid)` | mensalidades | true | false | true | 498f4c51178adac6f033618223d0294a |
| `public.tg_fill_turma_disciplinas()` | turma_disciplinas | false | false | false | 52c81ae826991af8543293ae2019a647 |
| `public.transferir_aluno_turma(p_matricula_origem_id uuid, p_turma_destino_id uuid, p_motivo text)` | matriculas | true | false | true | 6332754bd96d32c26b609f797901d9fd |
| `public.transferir_matricula(p_escola_id uuid, p_matricula_id uuid, p_target_turma_id uuid)` | matriculas | true | false | false | ecf6bbc4e9e0f731d00a2ece00dd5a1b |
| `public.transferir_turma_em_lote(p_turma_origem_id uuid, p_turma_destino_id uuid, p_ano_letivo_id uuid, p_motivo text)` | matriculas | true | false | true | d0b0717b7161c718177eaade2ebe23c9 |
| `public.trg_sync_professor_escola_user()` | escola_users | false | false | false | 04a4f9d95261eeba4e5b5da221a44017 |
| `public.trocar_professor_turma_disciplina_atomic(p_escola_id uuid, p_turma_id uuid, p_curso_matriz_id uuid, p_professor_anterior_id uuid, p_professor_novo_id uuid)` | turma_disciplinas, turmas | true | false | true | 42dbb5a18829e1db3192cf29c6559528 |
| `public.try_start_pautas_lote_job(p_job_id uuid, p_escola_id uuid)` | pautas_lote_jobs | false | true | true | 056c6dde6682dbbfdcc2ff7f3207b656 |
| `public.turma_set_status_fecho(p_escola_id uuid, p_turma_id uuid, p_status text, p_reason text)` | turmas | true | false | true | ffcfdaa4a94b8cbb8394e5b723e51c0b |
| `public.update_import_configuration(p_import_id uuid, p_cursos_data jsonb, p_turmas_data jsonb)` | turmas | true | false | true | 9dc3d372807074cbde953aa080dc4dbc |
| `public.upsert_bulk_periodos_letivos(p_escola_id uuid, p_periodos_data jsonb)` | periodos_letivos | true | false | true | baf25b6e82621d6ed77935e6781b8dd6 |
| `public.upsert_frequencias_batch(p_escola_id uuid, p_turma_id uuid, p_disciplina_id uuid, p_data date, p_presencas jsonb)` | frequencias | true | false | true | f69fed39cc0b420e002e5dfca984176f |
| `public.validar_pagamento(p_pagamento_id uuid, p_aprovado boolean, p_mensagem_secretaria text)` | pagamentos | true | false | true | a7744312335aac27bc85aa26e073fbc9 |

## Consulta reproduzível

```sql
with scope as (select c.oid,c.relname,c.relrowsecurity,c.relforcerowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') and c.relname ~ '^(anos_letivos|periodos_letivos|calendario_eventos|turmas|turma_disciplinas|matriculas|alunos|classes|curso_curriculos|curso_matriz|school_education_offerings|modelos_avaliacao|avaliacoes|notas|frequencias|frequencia_status_periodo|historico_anos|historico_snapshot_locks|pautas_oficiais|pautas_lote_jobs|mensalidades|financeiro_ledger|pagamentos|recibos|virada_importacoes|fechamento_academico_jobs|fechamento_academico_job_steps|escola_users|escola_user_roles|raa_.*|rematricula.*|.*pap.*|.*estagio.*|.*bolsa.*|.*preco.*|.*precario.*)$'), funcs as (select p.oid,n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) args,p.prosrc,p.prosecdef,pg_get_functiondef(p.oid) def from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','internal','klasse_connect_private') and p.prokind in ('f','p')), writers as (select f.nspname||'.'||f.proname||'('||f.args||')' as key, array_agg(s.relname order by s.relname) tables,md5(f.def) hash, f.prosecdef definer,has_function_privilege('anon',f.oid,'execute') anon,has_function_privilege('authenticated',f.oid,'execute') authenticated from funcs f join scope s on f.prosrc ~* ('\m(insert\s+into|update|delete\s+from|truncate(\s+table)?|merge\s+into)\s+(only\s+)?(public\s*\.\s*)?"?'||s.relname||'"?\M') group by f.oid,f.nspname,f.proname,f.args,f.def,f.prosecdef), objects as (
select 'table' kind,s.relname key,md5(concat_ws('|',s.relrowsecurity,s.relforcerowsecurity,(select string_agg(a.attname||':'||format_type(a.atttypid,a.atttypmod)||':'||a.attnotnull||':'||coalesce(pg_get_expr(d.adbin,d.adrelid),''),'|' order by a.attnum) from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=s.oid and a.attnum>0 and not a.attisdropped), (select string_agg(r||':'||v||':'||has_table_privilege(r,s.oid,v),'|' order by r,v) from unnest(array['anon','authenticated','service_role']) r cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) v))) hash from scope s
union all select 'trigger',s.relname||'.'||t.tgname,md5(pg_get_triggerdef(t.oid)||'|'||t.tgenabled::text||'|'||md5(pg_get_functiondef(t.tgfoid))) from scope s join pg_trigger t on t.tgrelid=s.oid and not t.tgisinternal
union all select 'policy',s.relname||'.'||p.policyname,md5(concat_ws('|',p.permissive,p.roles::text,p.cmd,p.qual,p.with_check)) from scope s join pg_policies p on p.schemaname='public' and p.tablename=s.relname
union all select 'constraint',s.relname||'.'||c.conname,md5(pg_get_constraintdef(c.oid)||'|'||c.convalidated) from scope s join pg_constraint c on c.conrelid=s.oid
union all select 'index',s.relname||'.'||c.relname,md5(pg_get_indexdef(i.indexrelid)||'|'||i.indisvalid||'|'||i.indisready) from scope s join pg_index i on i.indrelid=s.oid join pg_class c on c.oid=i.indexrelid
union all select 'writer',w.key,md5(w.hash||'|'||w.definer||'|'||w.anon||'|'||w.authenticated) from writers w
) select jsonb_build_object('objects',(select jsonb_agg(to_jsonb(o) order by o.kind,o.key) from objects o),'writers',(select jsonb_agg(to_jsonb(w) order by w.key) from writers w)) result
```

Nenhuma RPC de negócio executada. Nenhuma migration aplicada. A paridade funcional permanece condicionada à resolução de divergências e testes autenticados com fixtures isoladas.