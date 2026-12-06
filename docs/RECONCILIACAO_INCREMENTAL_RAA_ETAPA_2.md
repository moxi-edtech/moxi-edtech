# Reconciliação incremental RAA — etapa 2

2026-12-06. Alvo exclusivo classe-homologacao (projeto klasse-homologacao). Principal consultado apenas em leitura. Complementa RECONCILIACAO_INCREMENTAL_HOMOLOGACAO_VIRADA.md.

## Instalações confirmadas

1. Ledger 20261206151658: homologacao_raa_technical_exam_documentary_pap_foundation. Ordem de fontes main (blob): raa_technical_regime_v1 c39036351889d753cc04c065b9f7ecafd25a57fa; raa_technical_catalog_semantics_v1 01455441e03731c68581480319dce7e29d652871; raa_exam_target_isolation_v1 dfefdff7ac2d26546541913c44185def36cda9cc; raa_documentary_ratification_publication_v1 619d089bb38e6aa7d193b28bfbd46642b750e7f6; raa_professional_assessment_v1 33ee9032aee5971be61b9ea5fe6928615fce8d9d. Todos em supabase/migration_candidates/. Uma transacção, sem alterar corpos SQL, apenas consolidar BEGIN/COMMIT e acrescentar asserts/timeout. Preflight: bucket privado, gate curricular false, ausência de sessões/resultados/dependências, dependências de catálogo existentes. Primeira tentativa: asserção de catálogo tentou pg_get_functiondef em agregado; rollback comprovado por ausência de função e ledger anterior. Corrigida asserção CASE prokind=f, repetição bem-sucedida. 17 fingerprints de funções exigidos iguais ao principal antes do commit; três hard gates de exame externo/PAP validados. Readback independente: sessão/resultado/dependência continuam vazios, política restritiva PAP archive instalada.

2. Ledger 20261206151827: homologacao_raa_typed_models_stage_grade_import. Ordem fontes main (blob): raa_assessment_model_default_readers_v1 0352ba91dfc1ef86ce79201558f85f50a42f7212; raa_assessment_model_defaults_v1 a5b350d31858d967430798a97bc253718e3f8d89; raa_offering_model_inheritance_v1 b9313c0bda75475fdde9c321971296ba3009ca1e; raa_professional_model_execution_v1 a921f5ccc1972725964f32df0494c32d8a667c85; raa_professional_grade_writer_v1 dd35aeb54d24b0eebe887ed08150b7d262f9f864; raa_professional_import_boundary_v1 f8afdc2898adb2ac412d17a716cff4460abfe0a4. Uma transacção, preflight de MV exacta, zero modelos, três gates anteriores, guard original de definição do candidato preservado, 30 hashes de funções e 2 views comparados antes do commit. Sem replay, sem alterações a migrations históricas, sem activar gate curricular, sem liberar defaults tipados. Readback:
```json
{
  "gates": [
    [
      "raa_external_exam_activation_gate_v1",
      "CHECK ((dependencia_id IS NULL))",
      true
    ],
    [
      "raa_pap_activation_gate_v1",
      "CHECK ((tipo <> 'pap'::text))",
      true
    ],
    [
      "raa_pap_result_activation_gate_v1",
      "CHECK ((NOT alvo_pap))",
      true
    ],
    [
      "raa_typed_model_default_activation_gate_v1",
      "CHECK (((is_default IS NOT TRUE) OR (tipo = 'trimestral'::text)))",
      true
    ]
  ],
  "counts": [
    0,
    0,
    0,
    0
  ],
  "ledger": "20261206151827",
  "mv_hash": "c6c82c403c81cd03a89b0c3cea636b7a",
  "view_hash": "1e98d51d7845b76acbf671a8adbf8f3e",
  "import_hash": "fd660e69f5da0d8b2ae3acb0c3601c05",
  "lancar_hash": "32b06e2b5f0852d55e0ac7fff3b82e5f",
  "curricular_gate": false
}
```

## Catálogo após instalação

Mesma consulta de INVENTARIO_AMPLIADO_PARIDADE_VIRADA.md. Chaves únicas conferidas. 2132/2140 (99.63%) objectos do principal coincidentes.

| Tipo | Principal | Homologação | Iguais | Divergentes | Ausentes | Extras |
|---|---:|---:|---:|---:|---:|---:|
| constraint | 619 | 619 | 619 | 0 | 0 | 0 |
| index | 540 | 540 | 539 | 1 | 0 | 0 |
| policy | 245 | 245 | 245 | 0 | 0 | 0 |
| table | 99 | 99 | 98 | 1 | 0 | 0 |
| trigger | 441 | 441 | 438 | 3 | 0 | 0 |
| writer | 196 | 196 | 193 | 3 | 0 | 0 |

| Tipo | Objecto | Estado | Identidade |
|---|---|---|---|
| index | `matriculas.idx_matriculas_escola_ano_status` | different | 0fc3a24b76f361d5fa9758460ca84416 |
| table | `pautas_oficiais` | different | ff208c4d2cd245ef934ef8ad3a3f36ec |
| trigger | `calendario_avaliacoes.klasse_sms_exam_change` | different | bb2e6ed9f8c4b5df137836c41ea81197 |
| trigger | `calendario_eventos.klasse_sms_calendar_change` | different | 82418ac90c8325d5a8fd4e0e5989e47b |
| trigger | `pautas_oficiais.klasse_sms_pauta_change` | different | 5eef430e59598a4021ab239241ceba39 |
| writer | `public.admissao_convert_to_matricula` | different | e0091f9845f0c8e8476ad363f6fbda57 |
| writer | `public.importar_alunos_v4` | different | ac8221a8252e275058c63cbf848ca45e |
| writer | `public.student_integrity_edit` | different | 024ad372149f2b469e7e91dcde03718e |

Gate S0 ainda não aprovado. Paridade de catálogo não prova comportamento; gate curricular intencionalmente diferente. Reconciliar diferenças restantes de identidade/importação, publicação/índices/notificações conforme catálogo e PRs existentes. Não executar DDL adicional nem abrir gates sem respectivos pré-requisitos. Testes de fixtures, Auth/HTTP, concorrência, Storage e web compatível não executados nesta sessão. Nenhum deploy ou alteração no principal. A homologação contém catálogo sem dados académicos para esses mecanismos; resultados não representam ensaio de migração sobre dados reais.
