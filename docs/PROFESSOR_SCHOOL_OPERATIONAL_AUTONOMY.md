# Autonomia operacional professor–escola
Base: 61390ae76. Branch feat/professor-school-operational-autonomy.

Objectivo: completar ciclos existentes, sem novo portal, sem escritores paralelos e sem replay histórico.
## Incremento 01
- Mostrar motivo da devolução de plano no cartão e na edição.
- Professor edita apenas rascunho ou devolvido. Enviado aguarda decisão; aprovado/arquivado não são editáveis.
- A API usa filtro de estado na própria actualização e INSERT explícito; conflito de ocorrência não sobrescreve plano.
- Testes estáticos de regressão. Não constituem teste de concorrência ou RLS.
- Bloqueio de promoção: reconciliar políticas/GRANTs e triggers instalados com os candidatos pedagógicos existentes. A migração original de planos concede leitura e escrita por tenant, sem restringir propriedade; não assumir que corresponde ao catálogo remoto. Auditar todos os escritores, revisão institucional, segregação de funções, versionamento optimista e transições directas com JWT. Sem alteração SQL remota neste incremento.
## Próximas frentes
1. P0 presenças: confirmar chamada, distinguir não registado de presente, recuperar fila offline isolada por actor/escola/ano e validar replay idempotente, sem perda ou troca de contexto.
2. P0 notas: reconciliar PRs #641/#647 e contratos de revisão, concluir com versão confirmada, recuperação de alterações e reabertura contextual.
3. P0 planos e provas: reconciliar PR #667 e candidatos SQL de autoridade; estados, motivo, aprovação, imutabilidade, concorrência e testes negativos.
4. P1 A acompanhar: detalhe contextual da pendência, sem abrir operação genérica; reutilizar dados e componentes canónicos. Contadores consistentes com lista e autorização.
5. P1 materiais: editar, arquivar, upload privado autorizado, substituição e publicação; validar escopo e acesso do aluno. Sem bucket público ou nova dependência paga por omissão.
6. P1 revisão de provas e planos: retorno fundamentado, consulta de aprovados, versões e reenvio; gestão escolar deve resolver pendências sem suporte.
7. P2 reutilização de materiais, planos e provas.
## Critérios de aceitação
JWT real professor/revisor/outra escola, escopo turma/disciplina, estado anterior, concorrência, isolamento entre separadores e contas, falhas de rede, mobile, CI e homologação. Sem merge/deploy enquanto os bloqueios de segurança não estiverem resolvidos.

## Incremento 02 — fronteira de escrita
- O candidato incremental `supabase/ops/candidates/professor_lesson_plan_lifecycle_guard.sql` depende da autoridade pedagógica anterior, não a substitui. Não é migração aplicada.
- Professor: titular activo, currículo publicado, contexto/polo autorizado, sessão viva, apenas rascunho/devolvido; identidade e vínculo de aula preservados. Revisor: apenas enviado, escopo autorizado, sem autoaprovação nem alteração do conteúdo, motivo obrigatório para devolução, metadados definidos no banco. Exclusão directa negada aos autenticados.
- PATCH alternativo e revisão legada também verificam o estado anterior na operação de escrita.
- Testes PG17 em schema sintético e suite anterior executada separadamente; não representam catálogo instalado, JWT real ou compatibilidade combinada.
- Antes de promover: confirmar hashes/ACL/policies e colunas instaladas, reconciliar papel docente em multi-role (PR #550) e DP (#667), verificar RLS de leitura (incluindo consumidor aluno), revogação concorrente da atribuição, conflito entre edições de rascunho, eventuais escritores privilegiados e política de retenção. Validar candidato com guard predecessor real e JWT real. Nenhuma migração remota executada.

## Incremento 03 — Presenças explícitas e offline
- Por marcar não equivale a presente. Marcação em lote continua disponível. Finalização exige todos os alunos do contexto e uma lista válida.
- Reutiliza IndexedDB, sem nova dependência: rascunho com CAS, transição rascunho/fila atómica, chave por actor/escola/professor/ano/turma/disciplina/data, envio com Web Locks, recibo confirmado e recuperação após recarregar com identidade verificada. A limpeza de logout mantém apenas rascunhos e operações de presenças identificados; recibos sincronizados e dados offline genéricos são limpos. Sem nomes, BI ou tokens na fila de presenças. Registos legados sem identidade não são reenviados e continuam sujeitos à limpeza de logout. Não equivale a encriptação do browser nem permite verificar uma conta nova completamente offline.
- SQL candidato: `supabase/ops/candidates/professor_attendance_atomic_retry.sql`. O hash da função antiga foi confirmado em homologação e produção (639705eb7274d5cf5698a41f7b58a3d6). Mantém a função canónica, assinatura, proprietário e ACL; usa o ledger existente com escopo reservado, recibo e lançamento na mesma transacção. Sem replay histórico nem novo writer privilegiado. Valida sessão, tenant, titularidade, currículo publicado, período, matrículas activas e presença explícita; recusa aula diária ambígua. Mantém consumidor legado de array explícito autorizado, sem prometer idempotência desse consumidor sem mutation ID.
- Validação local: PG17 sintético (incluindo hash exacto do predecessor, corrida da mesma mutation e auditoria única), 22 testes unitários focados, 9 verificações no Chrome real com duas abas e servidor simulado. Browser: `ESBUILD_BIN=... CHROME_BIN=... node apps/web/scripts/qa/attendance-offline-browser.mjs`.
- Bloqueios de promoção: instalar candidato antes de publicar API nova, validar JWT e RLS reais, testar concorrência com fecho de período, mudança de matrícula/atribuição, outros criadores de aulas, reconciliação de alterações distintas vindas de dois dispositivos, notificações pós-commit (não transaccionais), política de retenção/expiração no dispositivo partilhado e experiência de conflitos. Navegador sem Web Locks mantém a chamada local sem sincronização automática; abrir novamente completamente offline depende do shell/autenticação existente. Nenhuma escrita remota executada.
