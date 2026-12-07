# Aprovação necessária — Agent 3
run_id: DFCF8A67-DEED-44FF-9B73-D755DCD95DEE
timestamp: 2026-12-06T19:24:03Z

## Acção proposta
Introduzir uma indicação explícita de que uma oferta foi adicionada intencionalmente
à turma, para que não seja confundida com uma alternativa rejeitada ou um resíduo
legado. Por defeito, as ofertas existentes não são classificadas como personalizadas.
O campo não altera nem remove dados existentes e não autoriza a cópia por si só.

## Diff
```diff
--- a/public.turma_disciplinas
+++ b/public.turma_disciplinas
@@
+ALTER TABLE public.turma_disciplinas
+  ADD COLUMN personalizada_turma boolean NOT NULL DEFAULT false;
```

## Risco
A marcação incorrecta poderia copiar uma alternativa excluída ou alterar o percurso
académico. A implementação subsequente precisa de validar a identidade da escola,
curso, classe e ano, rejeitar qualquer alternativa não escolhida por disciplina,
ter escrita autorizada e auditada, e reconciliar matrícula, publicação, avaliações,
horários e consumidores de pautas. Ofertas históricas sem proveniência não podem
ser classificadas automaticamente. É necessário testar RLS e permissões efectivas.
Esta alteração isolada não entrega a funcionalidade e não deve ser aplicada antes
de o plano integrado e os testes estarem concluídos.

## Como aprovar
Commit com mensagem: `APPROVE: DFCF8A67-DEED-44FF-9B73-D755DCD95DEE`

## Como rejeitar
Commit com mensagem: `REJECT: DFCF8A67-DEED-44FF-9B73-D755DCD95DEE [motivo]`
