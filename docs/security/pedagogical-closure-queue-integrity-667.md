# Bloqueio de integridade da fila de fechos — PR #667

Data: 2026-12-12. Aprovação histórica e662: commit 1cd07f4e5.
A autorização permitiu testar o diff exacto; não obriga a promover um diff inseguro.
**O candidato e662 não deve ser instalado em Supabase alojado.**

## Evidência reproduzida
O teste PG17 descartável instala o baseline da fila, os helpers canónicos, e o
diff e662 exactamente como aprovado, sem dados reais. Com uma sessão simulada
autenticada de Director Pedagógico e turma autorizada, a escrita directa consegue
declarar DONE para fecho anual e fabricar uma etapa DONE sem invocar um escritor
de negócio. A sequência de estados, isoladamente, não é prova de execução.
Marcadores observados: UNVERIFIED_ANNUAL_COMPLETION_ACCEPTED=t;
UNVERIFIED_STEP_COMPLETION_ACCEPTED=t.

## Contenção verificada
O candidato separado pedagogical_closure_queue_write_fence.sql não modifica
políticas RLS, ACLs ou escritores académicos. Os dois triggers invoker negam
DML directo originado pelo papel authenticated no âmbito pedagógico exacto
da escola. O helper existente preserva a distinção de memberships noutras
escolas. O teste verifica negação de reserva, progressão, conclusão e etapa
fabricada, ausência de resíduos, funcionamento do escritor administrativo
legado e recusa de replay do candidato. A leitura continua regida pelas
políticas instaladas. Não é um novo escritor privilegiado.
A API POST/PATCH e o worker bloqueiam a nova autoridade de fecho antes de
reservar/executar; consultas existentes não são removidas. O worker usa a
autoridade viva e lê o job pelo cliente autenticado, preservando o requisito
de papel legado. O candidato de perfil integral tem bloqueio explícito até
à conclusão do contrato da fila. Nenhuma alteração em produção/homologação
alojada. Testes usam doubles de sessão/polo/cálculo, não JWT GoTrue real.

## Fechar a funcionalidade sem bypass
Não desbloquear o perfil removendo apenas o bloqueio ou confiando em status,
counters, contexto ou etapas enviados por um cliente. O caminho definitivo
deve tornar reserva/preflight/recuperação e metadados autoritativos de um
escritor restrito e comprovado, não aceitar aprovações de excepção fabricadas,
e reutilizar os escritores canónicos de negócio com a sessão viva do actor.
O executor assíncrono existente pode servir de fronteira de execução, mas
não se deve passar service role a endpoints humanos nem substituir o actor
das RPCs. A notificação Inngest não substitui o registo persistido autorizado.
A sequência anual e trimestral deve ser testada incluindo falha parcial,
revogação, repetição de eventos, idempotência, auditoria e concorrência.

A futura proposta de RLS que substitua e662 exige aprovação do diff exacto.
Este incremento não conclui a escrita confiável, os documentos, a agenda,
a sidebar integral ou a homologação autenticada. Manter PR draft.

Reprodução: bash supabase/ops/tests/run_pedagogical_closure_queue_integrity.sh
