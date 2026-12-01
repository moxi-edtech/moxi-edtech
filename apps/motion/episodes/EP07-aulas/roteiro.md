# EP07 — Entrada e saída da sala

Estado: roteiro preliminar, inventário de código localizado; ainda não homologado. Duração criativa proposta: 35s, 30 fps, vertical 9:16. Portais: Professor → Escola. Smartphone para professor/aluno; notebook para escola. Referência visual obrigatória: [primeiro Figma](https://www.figma.com/design/tIk9zH78wEf3f0TJBWSopN).

## Storyboard de preparação

| Cena | Tempo (s) | Acção / estado pretendido |
|---|---|---|
| EP07-S01 | 0–6 | Abrir aula actual no professor |
| EP07-S02 | 6–12 | Iniciar aula |
| EP07-S03 | 12–18 | Registar presença quando aplicável |
| EP07-S04 | 18–23 | Finalizar aula |
| EP07-S05 | 23–29 | Preencher resumo apenas se suportado |
| EP07-S06 | 29–35 | Escola acompanha o registo e resumo disponíveis |

## Inventário de código (localização confirmada no snapshot; não equivale à auditoria integral)
- [app/professor/page.tsx](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/app/professor/page.tsx)
- [components/professor/ProfessorTurmaWorkspace.tsx](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/components/professor/ProfessorTurmaWorkspace.tsx)
- [app/api/professor/aulas/iniciar/route.ts](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/app/api/professor/aulas/iniciar/route.ts)
- [app/api/professor/aulas/finalizar/route.ts](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/app/api/professor/aulas/finalizar/route.ts)
- [app/api/secretaria/ponto-professores/fechamento/route.ts](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/app/api/secretaria/ponto-professores/fechamento/route.ts)

## Camadas Figma independentes
- shell
- aula
- hora
- cta-inicio
- estado
- chamada
- cta-fim
- resumo

## Coreografia
Toques, digitação e movimentos de câmara controlados em Remotion; manter os elementos persistentes nas mesmas posições. Transitar entre dispositivos apenas quando muda o papel. Não usar capturas nem interfaces inventadas. Dados fictícios consistentes em todos os estados, a definir na homologação.

## Bloqueios antes de gerar
Localizar componentes de entrada/saída e acompanhamento; distinguir aula, presença e ponto docente; não inventar campos de resumo.

Conferir os controlos e rótulos reais, atribuir camadas e referências por cena, validar o storyboard com o produto e preencher o manifesto. Nenhum vídeo ou frame produzido nesta etapa.
