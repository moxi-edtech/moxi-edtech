# Faixa de decisões pendentes — primeira entrega

A faixa já existente dos comprovativos (AppShell) torna-se PortalActionBanner. Não substitui o sino, histórico, feeds, dashboards ou filas operacionais. Não há tabelas, migrations, triggers, novos canais Realtime ou alteração dos fluxos financeiros.

- Recebimentos: conserva o hook, contador, escopo, guarda de fechamento e modais existentes.
- Pedagógico / Direcção (AppShell existente): contagens exactas de excecoes_pauta PENDENTE e planos_aula enviado, não devolvido. Apenas quando a autoridade existente da fila de reabertura é confirmada pelo servidor; não há novos grants.
- A leitura consolidada usa a escola explícita e actor autenticado. Os painéis reutilizados recebem a mesma escola/actor; callers antigos permanecem compatíveis. No modal de planos do banner só se decide enviado; a transição condicional retorna conflito para uma decisão já tomada.
- Um único polling académico por AppShell activo (120 s, visibilidade, abort, backoff, sem Realtime novo). O hub consome a mesma contagem quando gerido pelo shell; fora dele conserva o comportamento anterior. A aula do dia mantém a leitura existente na dashboard. Decisões locais disparam reconciliação.
- Contagens indisponíveis são nulas, não zero confirmado. Não se mostra alerta se o contador não foi autorizado ou confirmado. Nenhuma notificação lida resolve uma pendência.

## Gates antes de produção

CI integral e typecheck; ensaio HTTP autenticado com dois tenants, mudanças de conta e papel, autorização das filas sob RLS real; concorrência de decisões e revogação; medição de requests (dashboard e páginas internas); verificação desktop/mobile e foco ao concluir última pendência. Não activar na produção sem estes gates.

## Fora da primeira entrega

Documentos que exigem aprovação, provas, fecho de caixa, divergências, descontos e propostas de horário: confirmar filas, estados exactos, autorização para decidir e workspaces canónicos antes de integrar. Não contar mera actividade ou pedidos concluídos. O portal institucional separado, caso activado, exige o seu próprio mapeamento de capacidades antes de reutilizar a faixa. Não altera o sino e nem a sua RLS.
