# EP05 — Bolsa de estudos: atribuir e reflectir

Estado: roteiro preliminar, inventário de código localizado; ainda não homologado. Duração criativa proposta: 30s, 30 fps, vertical 9:16. Portais: Escola → Aluno. Smartphone para professor/aluno; notebook para escola. Referência visual obrigatória: [primeiro Figma](https://www.figma.com/design/tIk9zH78wEf3f0TJBWSopN).

## Storyboard de preparação

| Cena | Tempo (s) | Acção / estado pretendido |
|---|---|---|
| EP05-S01 | 0–5 | Pesquisar estudante fictício |
| EP05-S02 | 5–10 | Abrir ficha e situação financeira |
| EP05-S03 | 10–15 | Seleccionar modalidade de bolsa |
| EP05-S04 | 15–20 | Informar percentagem ou bolsa integral |
| EP05-S05 | 20–25 | Confirmar nos controlos existentes |
| EP05-S06 | 25–30 | Aluno consulta mensalidades elegíveis actualizadas |

## Inventário de código (localização confirmada no snapshot; não equivale à auditoria integral)
- [app/api/secretaria/alunos/[id]/bolsa/route.ts](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/app/api/secretaria/alunos/%5Bid%5D/bolsa/route.ts)
- [components/aluno/BolsaIntegralCard.tsx](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/components/aluno/BolsaIntegralCard.tsx)
- [components/aluno/financeiro/MensalidadesTable.tsx](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/components/aluno/financeiro/MensalidadesTable.tsx)

## Camadas Figma independentes
- shell
- pesquisa
- ficha
- modal
- input-percentagem
- cta
- mensalidade
- valor

## Coreografia
Toques, digitação e movimentos de câmara controlados em Remotion; manter os elementos persistentes nas mesmas posições. Transitar entre dispositivos apenas quando muda o papel. Não usar capturas nem interfaces inventadas. Dados fictícios consistentes em todos os estados, a definir na homologação.

## Bloqueios antes de gerar
Localizar componente real da edição; confirmar âmbito, retroactividade, mensalidades protegidas e estado exibido.

Conferir os controlos e rótulos reais, atribuir camadas e referências por cena, validar o storyboard com o produto e preencher o manifesto. Nenhum vídeo ou frame produzido nesta etapa.
