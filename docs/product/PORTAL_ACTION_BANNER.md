# Faixa de decisões pendentes — entregas 1 e 2

A faixa já existente dos comprovativos (AppShell) torna-se PortalActionBanner. Não substitui o sino, histórico, feeds, dashboards ou filas operacionais. Não há tabelas, migrations, triggers, novos canais Realtime ou alteração dos fluxos financeiros.

- Recebimentos: conserva o hook, contador, escopo, guarda de fechamento e modais existentes.
- Pedagógico / Direcção (AppShell existente): contagens exactas de excecoes_pauta PENDENTE e planos_aula enviado, não devolvido. Apenas quando a autoridade existente da fila de reabertura é confirmada pelo servidor; não há novos grants.
- A leitura consolidada usa a escola explícita e actor autenticado. Os painéis reutilizados recebem a mesma escola/actor; callers antigos permanecem compatíveis. No modal de planos do banner só se decide enviado; a transição condicional retorna conflito para uma decisão já tomada.
- Um único polling académico por AppShell activo (120 s, visibilidade, abort, backoff, sem Realtime novo). O hub consome a mesma contagem quando gerido pelo shell; fora dele conserva o comportamento anterior. A aula do dia mantém a leitura existente na dashboard. Decisões locais disparam reconciliação.
- Contagens indisponíveis são nulas, não zero confirmado. Não se mostra alerta se o contador não foi autorizado ou confirmado. Nenhuma notificação lida resolve uma pendência.

## Gates antes de produção

CI integral e typecheck; ensaio HTTP autenticado com dois tenants, mudanças de conta e papel, autorização das filas sob RLS real; concorrência de decisões e revogação; medição de requests (dashboard e páginas internas); verificação desktop/mobile e foco ao concluir última pendência. Não activar na produção sem estes gates.

## Segunda entrega

- Secretaria: documentos gratuitos pendentes, usando o total da RPC canónica documentos_aprovacoes_pagina; não duplicar pagamentos, emissão individual ou documentos tratados. Abre a aba Solicitações da Central de Documentos. A API existente passa a aceitar escola explícita e actor quando fornecido.
- Pedagógico/Direcção: provas em revisão, com papéis exactos de provaAccess e modal existente pré-filtrado. Rascunhos, aprovadas e arquivadas ficam fora do contador.
- Financeiro/Direcção: fechos declared de terceiros, usando os papéis de aprovação do expediente; respeitar a proibição de auto-aprovação (declared_by, fallback operador_id). Abre histórico de pendências no workspace existente. Divergência pertence à mesma decisão; não duplicar alerta.
- Mesmo endpoint e ciclo de leitura por portal; o portal indica apresentação, nunca autorização. As decisões locais reconciliam o contador. Documentos reutilizam RPC paginada (devolve até dez itens internamente, só o total sai no resumo). A consulta existente do expediente e o hook de recebimentos permanecem; não prometer eliminação de todas as leituras duplicadas sem medir.
- Renderização de linhas JSX em vez de array de refs, corrigindo a origem do erro de lint observado na primeira entrega.

## Fora desta entrega

Descontos/bolsas excepcionais e propostas de alteração de horário: não foi identificada uma fila canónica de decisão na main que permita ligá-los com segurança nesta ronda. Não inventar novos estados ou transformar sugestões/rascunhos em pendências. O portal institucional separado exige mapeamento e homologação das capacidades efectivas. Não altera o sino nem a sua RLS.

## Terceira entrega — Central de Aprovações

A faixa resume os pedidos visíveis no contexto do portal; o botão único abre uma lista de registos individuais. O endpoint GET /api/portal-actions/queue consulta apenas fontes canónicas com actor autenticado, escola explícita e autoridade por domínio. É carregado só ao abrir a central ou ao mudar a página; dez registos por tipo, união ordenada das páginas carregadas, sem novo polling nem canal Realtime. Paginação por domínio; não alegar um cursor global ou snapshot transaccional entre fontes. Falhas parciais explícitas, sem transformar indisponibilidade em zero.

| Domínio | Fonte pendente | Escritor reutilizado |
|---|---|---|
| Comprovativos | vw_recebimentos_manuais_datas, comprovativo_enviado | validarPagamentoAction e fluxos existentes |
| Documentos gratuitos | documentos_aprovacoes_pagina | POST /api/secretaria/documentos/aprovacoes |
| Reabertura | excecoes_pauta, PENDENTE | PATCH /api/secretaria/notas/reabertura |
| Planos | planos_aula, enviado | PATCH /api/secretaria/planos-aula |
| Provas | provas_pedagogicas, em_revisao | provas_mutar por API existente |
| Fechos | fecho_caixa, declared, excluir autor | financeiro_fecho_aprovar |

Abertura de item específico por ID nos componentes existentes; fecho abre data respectiva. Para documentos, a página original da RPC é consultada de novo e filtrada pelo ID, nunca outro pedido; se o registo saiu dessa página, voltar à central e actualizar. O retorno de modais recarrega a lista e o contador. Áreas de domínio preservadas. Não criar uma tabela de estado espelhado, nem endpoint genérico que aceita tipo arbitrário para aprovar.

### Inventário de expansão e dependências
- **Alteração de horário:** PR #610 (feat/professor-direccao-turma) já tem API /api/professor/turmas/[id]/horario/propostas e chama class_timetable_proposals com submit/decide/list, versão publicada, escola, ano e turma explícitos. Ainda não está na main. Não criar uma tabela ou escritor concorrente; integrar após reconciliação e prova do contrato efectivo de decisão.
- **Bolsa integral/parcial:** PR #462 já consolidou gestão no perfil e RPCs klasse_definir_bolsa_integral / klasse_definir_bolsa_parcial. PUT /api/secretaria/alunos/[id]/bolsa aplica o benefício, não submete pedido pendente. PR #633 também trabalha políticas financeiras. Não confundir concessão directa, desconto comercial ou revisão fiscal com solicitação.
- **Novo fluxo de bolsa excepcional necessário:** pedido tipado ligado a matrícula, escola, aluno, ano e vigência, percentagem e motivo; leitura por autoridade real, solicitação separada da concessão. Decisão única em transacção com lock da linha, revalidação de versão/estado, escritor canónico e auditoria; rejeição justificada, sem modificar cobranças, recibos ou histórico. Não implementar concessão em dois requests, nem dar permissão nova a solicitante, nem aceitar bypass via flag. Antes de escrever migration: verificar schema/ACL instalados, definir papéis solicitante e decisor e reconciliar #633. Não implementado nesta entrega.
- **Outras filas canónicas identificadas:** FaltasJustificacoesQueue, reapreciacao_pedidos e melhoria_nota_pedidos. Mapear a autoridade e o estado accionável, e integrar sem duplicar processos. Inventário ainda não exaustivo.

Gates adicionais: revisão dos seis caminhos de detalhe, actualização após decisão, recusa de acesso trocado ou revogado, concorrência, filtro e paginação, comportamento quando último pedido desaparece, segurança de leitura das views, medição de consultas e aprovação de CI no head. Não houve migração, deploy ou alteração de produção.
