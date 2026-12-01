# EP02 — Notas: lançar e consultar

Estado: roteiro preliminar, inventário de código localizado; ainda não homologado. Duração criativa proposta: 35s, 30 fps, vertical 9:16. Portais: Professor → Escola → Aluno. Smartphone para professor/aluno; notebook para escola. Referência visual obrigatória: [primeiro Figma](https://www.figma.com/design/tIk9zH78wEf3f0TJBWSopN).

## Storyboard de preparação

| Cena | Tempo (s) | Acção / estado pretendido |
|---|---|---|
| EP02-S01 | 0–6 | Abrir turma e seleccionar disciplina |
| EP02-S02 | 6–12 | Seleccionar período e abrir lançamento |
| EP02-S03 | 12–18 | Preencher classificações de alunos fictícios |
| EP02-S04 | 18–23 | Guardar e concluir conforme permissões |
| EP02-S05 | 23–29 | Escola acompanha situação académica |
| EP02-S06 | 29–35 | Aluno abre Académico → Notas e consulta classificação autorizada |

## Inventário de código (localização confirmada no snapshot; não equivale à auditoria integral)
- [components/professor/ProfessorTurmaWorkspace.tsx](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/components/professor/ProfessorTurmaWorkspace.tsx)
- [app/api/professor/notas/route.ts](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/app/api/professor/notas/route.ts)
- [app/api/professor/notas/concluir/route.ts](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/app/api/professor/notas/concluir/route.ts)
- [components/aluno/academico/AcademicoWorkspace.tsx](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/components/aluno/academico/AcademicoWorkspace.tsx)
- [components/aluno/tabs/TabNotas.tsx](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/components/aluno/tabs/TabNotas.tsx)

## Camadas Figma independentes
- shell
- drawer
- periodo
- pauta
- input-nota
- caret
- cta
- estado
- cartao-nota

## Coreografia
Toques, digitação e movimentos de câmara controlados em Remotion; manter os elementos persistentes nas mesmas posições. Transitar entre dispositivos apenas quando muda o papel. Não usar capturas nem interfaces inventadas. Dados fictícios consistentes em todos os estados, a definir na homologação.

## Bloqueios antes de gerar
Validar ordem, publicação, períodos, rótulos e visibilidade do aluno.

Conferir os controlos e rótulos reais, atribuir camadas e referências por cena, validar o storyboard com o produto e preencher o manifesto. Nenhum vídeo ou frame produzido nesta etapa.
