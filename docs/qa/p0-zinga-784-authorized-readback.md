# P0 #784 — percurso autorizado e readback (Zinga / Edite)

Este documento prepara a verificação posterior à confirmação feita por um actor autorizado na aplicação real. Não simula sessão, não reatribui por SQL e não aplica nada em produção.

## Identificadores confirmados (leitura anterior)

- Escola: `28fd197c-06f7-47a0-a15d-b3a14073697e` (Colégio Zinga)
- Turma alvo: `a8e4871f-3c30-4206-86e6-b28bd11c275c` (`CCH-12-M-C`, 12.ª C Humanas)
- Turma âncora/par: `deacc2ce-6fe7-4194-bfa6-40810105ee65` (`CEJ-12-M-A`, 12.ª A Económico-Jurídicas)
- Docente: `8c11a7b9-36c7-45dc-add0-5cafd0b27627` (Edite Máquina)
- Turma âncora de Educação Física: `84b3bf46-00ef-4ed9-9e64-48b25041b0bf` (`CCH-11-M-C`, 11.ª C Humanas)
- Disciplinas: obter os UUID por nome no currículo publicado da escola antes de executar o readback.

## Antes da confirmação autorizada

Capturar o baseline do resto do rascunho da turma alvo:

```sql
SELECT set_config('readback.phase','before',false), ...
```

Executar `supabase/ops/tests/pedagogical_joint_coordinated_authorized_readback.sql` com `-v phase=before` e os UUID de escola, turma alvo, turma par e disciplina História. O script é apenas SELECT e devolve `DRAFT_REST_MD5=...`.

## Confirmação autorizada

O actor autorizado (Direcção/Pedagógico com sessão real) confirma a proposta canónica na aplicação. Não usar service role, não injectar JWT, não chamar funções internas para simular utilizador.

## Depois da confirmação

Executar o mesmo ficheiro com `-v phase=after`, acrescentando `-v professor=8c11a7b9-36c7-45dc-add0-5cafd0b27627`, `-v anchor_ef_turma=84b3bf46-00ef-4ed9-9e64-48b25041b0bf`, `-v ef_subject=<uuid de Educação Física>`, `-v expected_draft_rest_md5=<hash de before>`.

O script falha se:
- o oficial da 12.ª C não tiver exactamente 3 tempos de História da Edite ligados à 12.ª A, em tempos activos e com relógio alinhado ao par;
- a 12.ª A não mantiver os seus 3 tempos de História da Edite como âncora;
- a Educação Física deixar de estar conjunta entre 11.ª C e 12.ª C;
- o resto do rascunho da 12.ª C mudar face ao baseline.

Só com `READBACK_OK` se considera o P0 fechado no lado dos dados.
