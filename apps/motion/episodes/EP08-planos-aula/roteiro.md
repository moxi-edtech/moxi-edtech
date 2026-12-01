# EP08 — Plano de aula: criar e acompanhar

Estado: roteiro preliminar, inventário de código localizado; ainda não homologado. Duração criativa proposta: 35s, 30 fps, vertical 9:16. Portais: Professor → Escola. Smartphone para professor/aluno; notebook para escola. Referência visual obrigatória: [primeiro Figma](https://www.figma.com/design/tIk9zH78wEf3f0TJBWSopN).

## Storyboard de preparação

| Cena | Tempo (s) | Acção / estado pretendido |
|---|---|---|
| EP08-S01 | 0–6 | Abrir turma e plano de aula |
| EP08-S02 | 6–12 | Seleccionar contexto curricular |
| EP08-S03 | 12–18 | Criar plano com conteúdos fictícios |
| EP08-S04 | 18–23 | Preencher campos pedagógicos existentes |
| EP08-S05 | 23–29 | Guardar ou disponibilizar conforme estado real |
| EP08-S06 | 29–35 | Escola consulta planeamento do professor |

## Inventário de código (localização confirmada no snapshot; não equivale à auditoria integral)
- [components/professor/ProfessorTurmaWorkspace.tsx](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/components/professor/ProfessorTurmaWorkspace.tsx)
- [app/professor/planos-aula/page.tsx](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/app/professor/planos-aula/page.tsx)
- [app/api/professor/planos-aula/route.ts](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/app/api/professor/planos-aula/route.ts)
- [app/api/secretaria/planos-aula/route.ts](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/app/api/secretaria/planos-aula/route.ts)

## Camadas Figma independentes
- shell
- drawer
- form
- input
- textarea
- caret
- cta
- lista
- detalhe

## Coreografia
Toques, digitação e movimentos de câmara controlados em Remotion; manter os elementos persistentes nas mesmas posições. Transitar entre dispositivos apenas quando muda o papel. Não usar capturas nem interfaces inventadas. Dados fictícios consistentes em todos os estados, a definir na homologação.

## Bloqueios antes de gerar
Confirmar campos, estado de envio, eventual aprovação e acesso escolar; não criar uma etapa de revisão inexistente.

Conferir os controlos e rótulos reais, atribuir camadas e referências por cena, validar o storyboard com o produto e preencher o manifesto. Nenhum vídeo ou frame produzido nesta etapa.
