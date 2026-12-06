# Reconciliação incremental — identidade e publicação, etapa 3

2026-12-06. Alvo exclusivo klasse-homologacao; principal somente leitura. Complementa RECONCILIACAO_INCREMENTAL_RAA_ETAPA_2.md.

## Instalações verificadas

- Ledger 20261206153029, homologacao_student_record_metadata_import_parity. Fontes canónicas main: supabase/migration_candidates/student_record_metadata_v1.sql (blob 3f96a0429c9dab841951e789bb3888c70c5456bc) e student_record_import_v1.sql (62a71f4de9b3daf4f6576d670c9e4e00d37e2faf). Uma transacção com preflight de hashes antigos, alunos=0, gate curricular false, guard original de privacidade preservado. Seis funções e os seus grants coincidentes antes de commit: internal.student_record_apply, internal.student_record_legacy_extras, public.admissao_convert_to_matricula, public.admissao_upsert_draft, public.importar_alunos_v4 e public.student_integrity_edit. Readback independente confirmou os hashes e ausência de acesso directo anon/authenticated a alunos.campos_extras (SELECT/INSERT/UPDATE). Não afirmar homologação HTTP nem autorização integral por hash.
- Ledger 20261206153124, homologacao_pauta_publication_cutover_parity. Fonte main supabase/migration_candidates/pauta_publication_cutover_v1.sql (b6fd004ee53941d0563ba671d4d1fcd87e9d431f). Preflight: homologação sem alunos, pautas, jobs, pg_cron ou sessões cliente activas; fonte e worker RPC fingerprints iguais ao principal. Candidato original com lock de tabelas e verificação de jobs activos; acrescentadas asserções de ausência de grants directos e preservação de SELECT. Escolha: fechar escrita directa no alvo isolado/vazio, sem activar gate curricular. Não houve confirmação de quiescência de dispatch HTTP externo ou deploy do worker; verificar integração antes de usar o ambiente em testes funcionais. Não alterar principal nem publicar.

Readback:
```json
{
  "jobs": 0,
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
  "ledger": "20261206153124",
  "pautas": 0,
  "privacy": 0,
  "pauta_select": [
    false,
    true,
    true
  ],
  "curricular_gate": false,
  "direct_pauta_writes": 0
}
```

## Paridade de catálogo (mesma consulta do inventário ampliado)
2136/2140 (99.81%) coincidência literal.

| Tipo | Principal | Homologação | Iguais | Divergentes | Ausentes | Extras |
|---|---:|---:|---:|---:|---:|---:|
| constraint | 619 | 619 | 619 | 0 | 0 | 0 |
| index | 540 | 540 | 539 | 1 | 0 | 0 |
| policy | 245 | 245 | 245 | 0 | 0 | 0 |
| table | 99 | 99 | 99 | 0 | 0 | 0 |
| trigger | 441 | 441 | 438 | 3 | 0 | 0 |
| writer | 196 | 196 | 196 | 0 | 0 | 0 |

## Divergências explicadas
- idx_matriculas_escola_ano_status: definição CREATE INDEX idêntica em ambos; indisvalid=false no principal, true na homologação; indisready=true/indislive=true/indisunique=false em ambos. Preservar índice válido no alvo; reparar índice principal em frente própria após avaliar impacto/locks. Não invalidar para obter hash.
- Três triggers SMS (calendario_avaliacoes.klasse_sms_exam_change, calendario_eventos.klasse_sms_calendar_change, pautas_oficiais.klasse_sms_pauta_change): mesmas tabelas/eventos/colunas, expressões OR de IS DISTINCT FROM com os mesmos operandos, estado O e função capture_sms_audience hash 4e1b5ecbd4a3cd05a8246bad358b8f01. Diferença observada apenas nos parênteses da decompilação pg_get_triggerdef. Sem recriar triggers nem disparar notificações.
- Gate curricular fora desta contagem permanece false na homologação, true no principal. Intencional até execução de testes isolados e autorização de activação.

| Tipo | Objecto | Estado | Identidade |
|---|---|---|---|
| index | `matriculas.idx_matriculas_escola_ano_status` | different | 0fc3a24b76f361d5fa9758460ca84416 |
| trigger | `calendario_avaliacoes.klasse_sms_exam_change` | different | bb2e6ed9f8c4b5df137836c41ea81197 |
| trigger | `calendario_eventos.klasse_sms_calendar_change` | different | 82418ac90c8325d5a8fd4e0e5989e47b |
| trigger | `pautas_oficiais.klasse_sms_pauta_change` | different | 5eef430e59598a4021ab239241ceba39 |

Nenhum replay, merge, deploy ou alteração de produção. Próxima etapa: inventariar dependências indirectas e testar 3 ciclos lectivos, dois tenants, Auth/HTTP, concorrência, rollback, publicação/worker, RAA e finanças. O S0 não é funcionalmente homologado; não confundir coincidência de catálogo com testes de comportamento. A decisão de não copiar o índice inválido e não recriar triggers equivalentes evita degradação desnecessária.
