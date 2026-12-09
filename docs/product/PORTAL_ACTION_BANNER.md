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
