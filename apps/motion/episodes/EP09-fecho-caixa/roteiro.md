# EP09 — Fecho diário de caixa

Estado: roteiro preliminar, inventário de código localizado; ainda não homologado. Duração criativa proposta: 35s, 30 fps, vertical 9:16. Portais: Secretaria → Administração. Smartphone para professor/aluno; notebook para escola. Referência visual obrigatória: [primeiro Figma](https://www.figma.com/design/tIk9zH78wEf3f0TJBWSopN).

## Storyboard de preparação

| Cena | Tempo (s) | Acção / estado pretendido |
|---|---|---|
| EP09-S01 | 0–6 | Consultar movimentos e iniciar fecho |
| EP09-S02 | 6–12 | Informar numerário contado |
| EP09-S03 | 12–18 | Informar pagamentos digitais por meio |
| EP09-S04 | 18–23 | Declarar fecho |
| EP09-S05 | 23–29 | Consultar resultado sem divergências |
| EP09-S06 | 29–35 | Admin consulta resumo e valida quando aplicável |

## Inventário de código (localização confirmada no snapshot; não equivale à auditoria integral)
- [components/secretaria/FechoCaixaCego.tsx](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/components/secretaria/FechoCaixaCego.tsx)
- [components/secretaria/ResumoCaixaSecretaria.tsx](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/components/secretaria/ResumoCaixaSecretaria.tsx)
- [components/financeiro/FechoMovimentacoes.tsx](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/components/financeiro/FechoMovimentacoes.tsx)
- [app/api/financeiro/fecho/declarar/route.ts](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/app/api/financeiro/fecho/declarar/route.ts)
- [app/api/financeiro/fecho/aprovar/route.ts](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/app/api/financeiro/fecho/aprovar/route.ts)

## Camadas Figma independentes
- shell
- movimentos
- modal
- numerario
- digital
- cta
- resultado
- resumo-admin

## Coreografia
Toques, digitação e movimentos de câmara controlados em Remotion; manter os elementos persistentes nas mesmas posições. Transitar entre dispositivos apenas quando muda o papel. Não usar capturas nem interfaces inventadas. Dados fictícios consistentes em todos os estados, a definir na homologação.

## Bloqueios antes de gerar
Preservar o fecho cego: não revelar valores esperados antes da declaração; confirmar condições de aprovação e relatório.

Conferir os controlos e rótulos reais, atribuir camadas e referências por cena, validar o storyboard com o produto e preencher o manifesto. Nenhum vídeo ou frame produzido nesta etapa.
