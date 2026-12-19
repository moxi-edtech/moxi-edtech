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

Executar o verificador abaixo com a ligação operacional de leitura permitida e guardar o resultado **antes** da confirmação normal. Substituir os valores entre < > pelos UUID confirmados:

```sh
psql -X -v phase=before -v school='<escola>' -v target_turma='<alvo>' \
  -v peer_turma='<par>' -v subject='<História>' \
  -f supabase/ops/tests/pedagogical_joint_coordinated_authorized_readback.sql
```

A saída `DRAFT_REST_BASELINE=v2:…` identifica a versão e as aulas do rascunho fora de História. `DRAFT_REST_BASELINE=none` confirma que não existia rascunho. O antigo `DRAFT_REST_MD5`, calculado com `concat_ws`, omitia posições NULL e **não é comparável**. Sem baseline v2 prévio, não o reconstruir depois da operação nem pedir uma confirmação adicional só por causa do teste: o estado actual pode ser lido, mas a preservação histórica do rascunho fica por verificar.

## Confirmação autorizada

O actor autorizado (Direcção/Pedagógico com sessão real) confirma a proposta canónica na aplicação. Não usar service role, não injectar JWT, não chamar funções internas para simular utilizador e não escrever directamente nos horários.

## Depois da confirmação

Repetir o comando com `-v phase=after` e os parâmetros adicionais:

- `-v professor='<Edite>' -v anchor_ef_turma='<turma âncora de EF>' -v ef_subject='<Educação Física>'`.
- `-v expected_draft_rest_v2='<v2:hash ou none, tal como impresso antes>'`, **somente** se capturado antes.

A verificação decorre numa transacção com snapshot consistente e somente de leitura. Exige três aulas de História no horário oficial da turma alvo e três na âncora, com professora, sala e relógio alinhados. O tempo histórico de uma âncora pode seguir o encadeamento de antecessores para um tempo activo com o mesmo turno/dia/horas; coincidência de relógio sem vínculo ou qualquer passo inválido não serve. Em EF, valida separadamente a âncora e a turma ligada, e exige correspondência de docente, sala e tempo. Falha se o rascunho do baseline desapareceu, foi substituído ou mudou fora de História.

`READBACK_OK` significa que todos os critérios foram verificados. `READBACK_PARTIAL` significa que não havia baseline comparável ou que EF não foi fornecida; não é prova de preservação integral.

O teste isolado usa exclusivamente dados sintéticos e cria um banco temporário. No cluster local descartável do CI (PostgreSQL 17), executar:

```sh
PGDATABASE=setup_resolution_fixture python3 supabase/ops/tests/pedagogical_joint_authorized_readback_pg17.py
```
