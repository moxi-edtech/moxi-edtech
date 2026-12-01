# EP01 — Da ideia ao papel

Roteiro preliminar de 55 s, 30 fps (proposta criativa). Sem Figma homologado nem animação final.

Mensagem: o professor cria a prova pelo telemóvel; a escola revê, publica e imprime. A operação permanece coerente entre portais. Não representar aprovação automática.

## Referências de código (auditoria parcial)
Snapshot: 7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59.
- [ProvasWorkspace](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/components/provas/ProvasWorkspace.tsx): Nova prova, Perguntas, Pré-visualizar, Enviar para revisão, Publicar prova, confirmação e cotação total.
- [Acesso](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/lib/provas/access.ts): autoria, administração, distribuição.
- [Painel de impressão](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/components/provas/ProvasPrintPanel.tsx): destinatários e Imprimir lote.
- [Motor de impressão](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/lib/provas/print.ts): cabeçalho, A4, Imprimir / Guardar PDF.
- [API de impressão](https://github.com/moxi-edtech/moxi-edtech/blob/7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59/apps/web/src/app/api/escola/%5Bid%5D/provas/print/route.ts): aprovação exigida para impressão oficial normal.

## Storyboard
| Cena | Tempo | Portal | Acção / resultado | Motion |
|---|---|---|---|---|
| S01 | 00–03 | Professor / smartphone | Dashboard → Provas → Elaborar ou editar prova → lista de provas | Aproximação ao dispositivo |
| S02 | 03–06 | Professor / smartphone | Nova prova → formulário de identificação | Toque e abertura fullscreen |
| S03 | 06–10 | Professor / smartphone | Prova Trimestral, ano lectivo, Classe e disciplina, 1.º trimestre, duração 45 min | Selecção controlada |
| S04 | 10–15 | Professor / smartphone | Perguntas → escrever enunciado | Digitação carácter por carácter |
| S05 | 15–20 | Professor / smartphone | Fórmula → Criar expressão livre → 2x + 4 = 12 → Inserir fórmula | Close-up sobre expressão e teclado real |
| S06 | 20–25 | Professor / smartphone | Fracções, potências, raízes e geometria → 20/20 | Montagem condensada; close-up da fracção; continuidade |
| S07 | 25–29 | Professor / smartphone | Pré-visualizar → folha da prova | Reveal da prévia |
| S08 | 29–34 | Professor / smartphone | Enviar para revisão → confirmação → em revisão | Toque, confirmação, transferência de foco |
| S09 | 34–39 | Admin autorizado / notebook | Central de provas → abrir prova em revisão | Câmara muda de smartphone para notebook |
| S10 | 39–44 | Admin autorizado / notebook | Rever → Publicar prova → confirmar → Publicada | Foco no CTA e estado |
| S11 | 44–50 | Secretaria autorizada / notebook | Imprimir prova → Por turma → seleccionar turma → Imprimir lote | Modal e abertura do documento |
| S12 | 50–55 | Documento A4 | Imprimir / Guardar PDF → conclusão institucional | Reveal de página e assinatura KLASSE |

## Continuidade e dados fictícios
Escola Demonstração KLASSE (nome fictício), Matemática, 7.ª classe, 1.º trimestre, ano lectivo 2026/2027, 45 min, série A. Conteúdo canónico: [prova de Matemática](prova-matematica-demo.md) e [fixture estruturada](prova-matematica-demo.json). Quatro perguntas de 5 valores: equação, fracções, potências/raízes e área/perímetro do rectângulo. Total 20 valores. O mesmo conteúdo e metadados devem aparecer na revisão e impressão.

## Camadas necessárias
Shell do professor; header/modal fullscreen; campos e selecções; editor de perguntas; editor matemático com teclas e caret; cotação e barra; prévia; confirmação; estado de revisão; shell desktop da escola; lista de provas; detalhe e publicação; painel de destinatários; papel A4 e footer institucional. Separar cada peça manipulável em Figma; nomear por cena e elemento; conservar dimensões e tipografia da aplicação.

## Pendências
Conferir sequência exacta de entrada na Central, todos os campos e variantes, rótulos de estado, comportamento de teclado e edição matemática, fluxo de distribuição, aparência da folha e autorização de cada papel. Homologar frames Figma e só depois construir composição Remotion. Encerramento e duração são escolhas criativas, não funcionalidades do produto.

## Revisão de precisão — 01/12/2026

A navegação do professor inclui o drawer Provas e o CTA «Elaborar ou editar prova» antes de «Nova prova». O estado interno `aprovada` é exibido como «Publicada» (schema.ts). Ver [matriz de estados](state-matrix.md) para as camadas e condições exactas. O tempo de 55 s é proposta de montagem, não duração de uso real. A referência Figma original ainda precisa ser inspeccionada.

## Conteúdo definitivo para Motion — revisão v3

A prova demonstrativa substitui as perguntas preliminares. Preservam-se as 12 cenas e respectivos IDs. Os cinco segundos inicialmente reservados a S06 são uma montagem condensada, não demonstração integral de digitação; reavaliar a duração no animatic se o close-up da fracção perder legibilidade. Sem homologação curricular ou visual nesta revisão.
