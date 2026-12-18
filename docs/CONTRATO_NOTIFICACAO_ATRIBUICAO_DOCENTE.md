# Notificação de atribuição docente: contrato antes da instalação

Estado: desenho e inventário. **Não é uma migração nem uma correcção funcional.** A #765 permanece inalterada; a geração do UUID de frequência é uma frente independente.

## Causa e fronteira

Em `479a734`, a aplicação chama `dispatchProfessorNotificacao(TURMA_ATRIBUIDA)` depois da gravação. O dispatcher tenta ler as notificações do destinatário para agrupar, depois grava o evento e a notificação em pedidos separados. No catálogo de produção consultado em 18/12, a leitura da notificação autenticada é restrita ao destinatário; não há política permissiva de INSERT para notificações. Não alargar estas políticas: a atribuição pode ter sido confirmada mesmo que a notificação tenha falhado (e, dependendo da autoridade do actor, já exista um evento sem notificação).

A #765 troca isso por um único RPC de notificação, mas a sua entrada (escola, destinatário e turmas) prova apenas **vínculo actual**, não a operação de atribuição nem a disciplina alterada. A janela de 12 horas por escola/destinatário faria duas atribuições genuínas colidirem. `min(papel)` também não equivale à autoridade multi-papel do escritor académico. O candidato também não grava `action_url`; para esses eventos o worker actual cairia em `/aluno/dashboard`.

O CI vermelho detecta dois pontos de chamada no ficheiro, não duplicidade em execução: os ramos dessa versão são mutuamente exclusivos. Mantém-se o requisito de um único sinal por evento confirmado; mudar só a contagem do teste não resolve a causa.

## Percursos efectivos

| Interface / acção | RPC chamada na aplicação | Mutação em que deve nascer a evidência |
| --- | --- | --- |
| Atribuir disciplina individualmente | `assign_professor_turma_disciplina_atomic` | O próprio escritor, após confirmar mudança de dono. Reparar vínculo legado do mesmo dono não é nova atribuição. |
| Aceitar proposta | `school_teacher_confirm_proposal_v1` | Delega ao escritor individual. |
| Confirmar aula conjunta | `pedagogical_joint_first_assignment_v1` | Delega ao escritor individual; a prévia não escreve. A confirmação só é válida se o plano também for persistido na mesma transacção. |
| Atribuir em lote | `assign_professor_turmas_disciplina_batch` | Itera no escritor individual; o contrato público devolve só contagem, não a lista das mudanças. |
| Trocar um professor | `trocar_professor_turma_disciplina_atomic` | CAS com dono anterior. A rota usa `replace_teacher_subjects_atomic` no caso específico do último vínculo do titular; essa via também chama os escritores folha. |
| Configurar docência / trocar titular / substituir disciplinas | `assign_teacher_regime_atomic`, `replace_teacher_titular_atomic`, `replace_teacher_subjects_atomic` | Chamam atribuição e/ou troca; o fluxo de docência não usa o dispatcher actual. |

O [inventário SQL](../supabase/ops/tests/teacher_assignment_notification_inventory.sql) foi executado em modo de consulta no catálogo de produção: os oito contratos acima estavam instalados, todos usam o mesmo lock de atribuição escolar e nenhum escreve directamente em `public.eventos`. Não existe `notify_teacher_assignment_v1`. O escritor individual não tem o mesmo recibo de auditoria para todos os papéis (`TEACHER_ASSIGNMENT_CONFIRMED` apenas na via pedagógica); a troca regista `PROFESSOR_ATRIBUICAO_TROCA` com outra forma. Não se deve presumir que a auditoria existente oferece uma chave universal.

## Contrato para a implementação

1. Criar recibo a partir dos dois escritores folha, depois de validar e executar a mudança real de professor, utilizando a transacção e o lock que estes já possuem. Autoridade vem do escritor original, não de uma segunda lista de papéis. Não adicionar RPC público que aceite pedidos avulsos de notificação. A manutenção/retirada sem novo destinatário não gera aviso.
2. Quando o escritor for composto, agregar apenas os vínculos realmente alterados para o mesmo destinatário naquela operação atómica. Identidade é a operação confirmada e o destinatário, jamais a mera turma/destinatário ou uma janela temporal. Um recibo interno tem identificador gerado no servidor; nenhum cliente decide destinatário, conteúdo, URL, actor ou chave de agrupamento. Não usar fila global disparada por reparações, importações ou replay.
3. A atribuição, a evidência e o par evento/notificação têm de fazer commit em conjunto, ou deixar uma intenção persistida e inequívoca na mesma transacção para retoma; não produzir evento órfão. Reutilizar a recuperação de push existente para eventos confirmados; se houver sinal imediato, devolvê-lo por contrato versionado só depois do commit e sinalizar uma vez por ID, mantendo a recuperação se o HTTP ou Inngest falhar. Preservar o destino no Portal do Professor.
4. Não alterar assinaturas públicas existentes sem plano explícito de compatibilidade app/banco. Antes de publicar qualquer incremento, comparar corpos, donos, grants e pré-condições dos escritores e ensaiar com duas sessões autenticadas e duas escolas sintéticas. Não repetir o histórico.

## Critérios de homologação que tornam a decisão verificável

- Direcção e Pedagógico autorizado: primeira atribuição confirmada produz uma notificação visível apenas pelo professor certo; outra atribuição real ao mesmo professor, na mesma turma mas noutra disciplina, gera a sua própria notificação. Seleccionar sem confirmar, tentar de novo sem mudança ou reparar um vínculo do mesmo dono não gera aviso extra.
- Confirmar proposta, aula conjunta e lote pelo mesmo entrypoint da UI; lote com mudança e no-op notifica só as mudanças, enquanto conflito em qualquer item e falha do plano conjunto deixam zero novos eventos e zero novas notificações.
- Troca, fallback de titular e docência: o professor novo recebe uma notificação por operação; o anterior não recebe a mensagem de atribuição nova. Sem acesso a outra escola, a uma turma fora do âmbito, ou com sessão expirada, nenhuma notificação é persistida.
- Duas sessões no mesmo vínculo: uma confirmação ou troca válida e um no-op ou conflito deixam exactamente um recibo. Duas mudanças distintas não se anulam. Validar isolamento dos professores em sessões independentes e recuperação do push quando o sinal imediato não chega.
- Conferir o contador de envios olhando a execução dos dois caminhos, não contando ocorrências de uma função no código. O facto de o CI estatístico passar não substitui estes ensaios.
