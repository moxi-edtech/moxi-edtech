# EP06 — Calendário de avaliações

Estado: roteiro preliminar, inventário de código localizado; ainda não homologado. Duração criativa proposta: 35s, 30 fps, vertical 9:16. Portais: Escola → Professor. Smartphone para professor/aluno; notebook para escola. Referência visual obrigatória: [primeiro Figma](https://www.figma.com/design/tIk9zH78wEf3f0TJBWSopN).

## Storyboard de preparação

| Cena | Tempo (s) | Acção / estado pretendido |
|---|---|---|
| EP06-S01 | 0–6 | Abrir Central de Provas e calendário |
| EP06-S02 | 6–12 | Escolher período e turma |
| EP06-S03 | 12–18 | Seleccionar avaliação e definir data/hora |
| EP06-S04 | 18–23 | Guardar agendamento conforme UI |
| EP06-S05 | 23–29 | Consultar calendário consolidado |
| EP06-S06 | 29–35 | Professor consulta avaliação no seu calendário |

## Inventário de código (localização confirmada no snapshot; não equivale à auditoria integral)
- [components/academico/CalendarioAvaliacoesClient.tsx](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/components/academico/CalendarioAvaliacoesClient.tsx)
- [components/provas/ProvasSchedulePanel.tsx](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/components/provas/ProvasSchedulePanel.tsx)
- [app/api/escola/[id]/calendario-avaliacoes/route.ts](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/app/api/escola/%5Bid%5D/calendario-avaliacoes/route.ts)
- [app/api/escola/[id]/provas/agendamento/route.ts](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/app/api/escola/%5Bid%5D/provas/agendamento/route.ts)
- [app/api/professor/calendario/route.ts](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/app/api/professor/calendario/route.ts)

## Camadas Figma independentes
- shell
- tabs
- filtros
- calendario
- evento
- modal
- date
- hora
- cta

## Coreografia
Toques, digitação e movimentos de câmara controlados em Remotion; manter os elementos persistentes nas mesmas posições. Transitar entre dispositivos apenas quando muda o papel. Não usar capturas nem interfaces inventadas. Dados fictícios consistentes em todos os estados, a definir na homologação.

## Bloqueios antes de gerar
Confirmar se existe publicação explícita ou apenas persistência do agendamento; validar conflitos e actualização no portal.

Conferir os controlos e rótulos reais, atribuir camadas e referências por cena, validar o storyboard com o produto e preencher o manifesto. Nenhum vídeo ou frame produzido nesta etapa.
