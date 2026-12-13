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
