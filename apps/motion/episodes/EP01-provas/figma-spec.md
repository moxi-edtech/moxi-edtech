# EP01 — preparação detalhada dos lotes 01 e 02

Referência visual: [original](https://www.figma.com/design/tIk9zH78wEf3f0TJBWSopN), professor mobile node 1:140. Snapshot de produto 7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59. Não reconstituir a assinatura, shell ou botões por aproximação; reutilizar nativos. Esta especificação complementa o roteiro de 55 s existente.

| Cena | Estado inicial → final | Peças animáveis |
|---|---|---|
| S01 | dashboard → Provas (drawer) → Elaborar ou editar prova → lista | shell, CTA, toque, modal |
| S02 | lista → Nova prova | botão, superfície fullscreen, header |
| S03 | identificação vazia → preenchida → Perguntas | inputs, selects, texto, caret, CTA |
| S04 | pergunta vazia → enunciado digitado | editor, texto, cursor, teclado |
| S05 | Fórmula → Criar expressão livre → 2x + 4 = 12 → Inserir fórmula | teclas, expressão vectorial por elemento, cursor |
| S06 | equação, fracções, potências/raízes e geometria → 20/20 | numeradores, denominadores, expoentes, radicais, campos, cotação e navegação |
| S07 | editor → Pré-visualizar | botão, preview A4, scroll |
| S08 | prévia → Enviar para revisão → Confirmar → em revisão | CTA, confirmação, estado |
| S09 | escola abre lista → prova em revisão | shell desktop real, filtros, linha, detalhe |
| S10 | revisão → Publicar prova → Confirmar → Publicada | CTA, confirmação, estado |
| S11 | aprovada → Imprimir prova → Por turma → Imprimir lote | painel, radio, checkbox, botão |
| S12 | documento A4 → Imprimir / Guardar PDF | documento, cabeçalho, questões, cotação, botão |

Rótulos confirmados em ProvasWorkspace.tsx: Nova prova, Perguntas, Pré-visualizar, Enviar para revisão, Publicar prova, Confirmar, Imprimir prova. ProvasPrintPanel.tsx: Modalidade de impressão, Folha genérica, Por turma, Por aluno, Imprimir lote. print.ts: Imprimir / Guardar PDF. Seleccionar Por turma para o episódio, validar turma elegível e opção de identificação; nenhuma prova publicada automaticamente. Não mostrar dados reais. Duração e escolha da modalidade são decisões criativas propostas.

Camadas persistentes: device, viewport/clip, shell, modal/surface, modal/header, modal/content, modal/footer, field/*, action/*, overlay/*, gesture/*, camera/*; textos editáveis, ícones vectoriais, A4 separado. O mesmo cabeçalho, quatro perguntas e cotações do roteiro devem persistir.

Pendências: validar a sequência de edição da expressão em viewport real de referência sem gravar; revalidar componentes do Figma original e shell escola. Estado visual confirmado: Publicada. Ver state-matrix.md para campos, condições e camadas. Gerar lote 01 primeiro após o gate; lote 02 depois. Sem nova chamada ao Figma neste commit.

A matriz detalhada [state-matrix.md](state-matrix.md) prevalece sobre a descrição abreviada desta tabela. Não gastar quota até validar os gates.

## Fixture canónica

Usar [prova-matematica-demo.json](prova-matematica-demo.json) como única fonte de conteúdo. Reutilizar as expressões e enunciados sem substituições. Os elementos matemáticos e figura opcional devem manter camadas editáveis no Figma, mesmo quando a aplicação recebe imagem raster. Não representar importação de SVG no produto. Confirmar perfil e figura antes de homologar. Preservar os 12 IDs de cena e acrescentar os subestados S06-C/D/E conforme matriz.
