# EP04 — Propinas: pagar e acompanhar

Estado: roteiro preliminar, inventário de código localizado; ainda não homologado. Duração criativa proposta: 35s, 30 fps, vertical 9:16. Portais: Aluno → Financeiro → Aluno. Smartphone para professor/aluno; notebook para escola. Referência visual obrigatória: [primeiro Figma](https://www.figma.com/design/tIk9zH78wEf3f0TJBWSopN).

## Storyboard de preparação

| Cena | Tempo (s) | Acção / estado pretendido |
|---|---|---|
| EP04-S01 | 0–6 | Abrir situação financeira |
| EP04-S02 | 6–12 | Seleccionar mensalidades elegíveis |
| EP04-S03 | 12–18 | Abrir Pagamento consolidado e consultar total exacto |
| EP04-S04 | 18–23 | Preencher a modalidade de pagamento suportada |
| EP04-S05 | 23–29 | Escola valida quando exigido |
| EP04-S06 | 29–35 | Aluno consulta situação e recibo |

## Inventário de código (localização confirmada no snapshot; não equivale à auditoria integral)
- [components/aluno/financeiro-portal/PaymentDrawer.tsx](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/components/aluno/financeiro-portal/PaymentDrawer.tsx)
- [components/aluno/tabs/TabFinanceiro.tsx](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/components/aluno/tabs/TabFinanceiro.tsx)
- [components/financeiro/FilaValidacaoPagamentos.tsx](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/components/financeiro/FilaValidacaoPagamentos.tsx)
- [components/financeiro/ReciboPagamentoCompacto.tsx](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/components/financeiro/ReciboPagamentoCompacto.tsx)
- [app/api/aluno/financeiro/comprovativo/route.ts](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/app/api/aluno/financeiro/comprovativo/route.ts)

## Camadas Figma independentes
- shell
- mensalidade
- checkbox
- total
- drawer
- input
- cta
- recibo

## Coreografia
Toques, digitação e movimentos de câmara controlados em Remotion; manter os elementos persistentes nas mesmas posições. Transitar entre dispositivos apenas quando muda o papel. Não usar capturas nem interfaces inventadas. Dados fictícios consistentes em todos os estados, a definir na homologação.

## Bloqueios antes de gerar
Confirmar instruções, dados obrigatórios, meios e estados; não simular débito bancário nem alteração antes de validação.

Conferir os controlos e rótulos reais, atribuir camadas e referências por cena, validar o storyboard com o produto e preencher o manifesto. Nenhum vídeo ou frame produzido nesta etapa.
