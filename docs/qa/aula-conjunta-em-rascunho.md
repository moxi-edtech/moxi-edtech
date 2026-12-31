# Aula conjunta antes de publicar

Candidato: `supabase/ops/candidates/pedagogical_shared_lesson_draft_v1.sql`. **Não aplicado** em produção nem em homologação.

## Comportamento

- Junta turmas do mesmo ano, de qualquer curso, publicadas ou em rascunho. Disciplina, professor, hora e sala ficam guardados no rascunho de todas, numa só transacção.
- Nenhum quadro oficial, grupo ou presença muda antes de publicar.
- Ao publicar uma turma, sai o horário dela e, das turmas juntas, **só a disciplina junta**. O resto do rascunho delas fica por publicar e não bloqueia.
- Excepção: se o rascunho pôs a aula conjunta na hora oficial de outra disciplina, essa disciplina muda na mesma publicação. O aviso diz quais saem.
- Uma turma nunca publicada passa a ter um horário oficial só com essa disciplina, visível para alunos e professores.
- Se uma publicação for recusada, nenhuma turma muda.

## Instalação

Depois de `pedagogical_shared_lesson_scheduler_v1.sql`. O ficheiro pára se o gravador do quadro não for exactamente a versão conhecida (`31febec0a0ed5883fc3df23894c29007`), lida em produção e homologação a 23/12/2026.
A aplicação funciona sem ele: responde 503 `SHARED_LESSON_UNAVAILABLE` e o quadro mantém o comportamento anterior.

## Reversão

1. `DROP FUNCTION` de `public.pedagogical_shared_lesson_draft_publish_v1`, `public.pedagogical_shared_lesson_draft_v1`, `public.pedagogical_shared_lesson_draft_read_v1`, `internal.shared_lesson_publish_plan_v1` e `internal.shared_lesson_working_items_v1`.
2. No gravador de 5 argumentos, repor `AND ov.status='publicada'` na condição alterada.
3. Rascunhos já ligados deixam de poder ser gravados até separar as turmas; os horários publicados não são afectados.
