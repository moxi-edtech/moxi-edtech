# EP03 — Boletim: pagar, liberar e consultar

Estado: roteiro preliminar, inventário de código localizado; ainda não homologado. Duração criativa proposta: 40s, 30 fps, vertical 9:16. Portais: Aluno → Escola → Aluno. Smartphone para professor/aluno; notebook para escola. Referência visual obrigatória: [primeiro Figma](https://www.figma.com/design/tIk9zH78wEf3f0TJBWSopN).

## Storyboard de preparação

| Cena | Tempo (s) | Acção / estado pretendido |
|---|---|---|
| EP03-S01 | 0–7 | Abrir documentos e localizar boletim |
| EP03-S02 | 7–13 | Seleccionar serviço e consultar valor e instruções |
| EP03-S03 | 13–20 | Realizar etapa de pagamento suportada |
| EP03-S04 | 20–27 | Escola confirma pagamento conforme fluxo real |
| EP03-S05 | 27–33 | Papel autorizado emite/libera boletim |
| EP03-S06 | 33–40 | Aluno consulta e descarrega documento disponível |

## Inventário de código (localização confirmada no snapshot; não equivale à auditoria integral)
- [components/aluno/tabs/TabDocumentos.tsx](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/components/aluno/tabs/TabDocumentos.tsx)
- [components/secretaria/DocumentosEmissaoHubClient.tsx](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/components/secretaria/DocumentosEmissaoHubClient.tsx)
- [components/secretaria/DocumentosAprovacoesQueue.tsx](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/components/secretaria/DocumentosAprovacoesQueue.tsx)
- [app/api/aluno/boletim/pdf/route.ts](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/app/api/aluno/boletim/pdf/route.ts)
- [app/api/aluno/documentos/comprovativo/route.ts](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/app/api/aluno/documentos/comprovativo/route.ts)

## Camadas Figma independentes
- shell
- servico
- valor
- pagamento
- comprovativo
- fila
- estado
- documento

## Coreografia
Toques, digitação e movimentos de câmara controlados em Remotion; manter os elementos persistentes nas mesmas posições. Transitar entre dispositivos apenas quando muda o papel. Não usar capturas nem interfaces inventadas. Dados fictícios consistentes em todos os estados, a definir na homologação.

## Bloqueios antes de gerar
Verificar preço e política aplicável, pagamento online versus comprovativo, autorização e estado de emissão; não mostrar pagamento instantâneo fictício.

Conferir os controlos e rótulos reais, atribuir camadas e referências por cena, validar o storyboard com o produto e preencher o manifesto. Nenhum vídeo ou frame produzido nesta etapa.
