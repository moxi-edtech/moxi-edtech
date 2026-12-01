# EP01 — Matriz de estados e contrato de camadas v3

Produto: 7bd8001eda67e7dfbfaaaa915a89d7558ca3ed59. UI canónica: [primeiro Figma](https://www.figma.com/design/tIk9zH78wEf3f0TJBWSopN), professor mobile node 1:140 (ID registado, ainda não revalidado). Sem captura como activo final. Roteiro de 55 s proposto; subestados não equivalem a frames finais de vídeo.

## Lote 01 — Professor

| ID estável | Cena | Estado e acção | Camadas independentes |
|---|---|---|---|
| EP01-S01-A | 01 | Dashboard original; tocar Provas | shell original, CTA Provas, gesto |
| EP01-S01-B | 01 | Drawer Provas; CTA Elaborar ou editar prova | backdrop, sheet, título, descrição, lista, CTA |
| EP01-S01-C | 01 | Página do editor teacherWizard; lista Provas | shell da rota, lista, filtros reais, Nova prova |
| EP01-S02-A | 02 | Nova prova; modal fullscreen; Cabeçalho da prova | superfície, header, scroll, footer |
| EP01-S03-A | 03 | Prova Trimestral; ano lectivo activo; contexto Classe e disciplina | selects separados, labels, chevrons |
| EP01-S03-B | 03 | 7.ª classe · Matemática (opção inclui curso); 1.º trimestre; Duração (min.) 45; Título automático | valor, caret, campos, resumo |
| EP01-S03-C | 03 | Agendamento Por agendar e Opções avançadas recolhidos; Série A; apresentação automática; Perguntas habilitado | details, resumo, CTA |
| EP01-S04-A | 04 | Pergunta discursiva; editor de enunciado; cotação ainda incompleta | Tipo, editor, barra, Opções, footer |
| EP01-S04-B | 04 | Digitar «Resolva a seguinte equação, apresentando os cálculos:» | texto editável, caret, teclado externo |
| EP01-S05-A | 05 | Tocar Fórmula; Expressão matemática; Criar expressão livre / Modelos matemáticos / Cancelar | editor, botões, catálogo fechado |
| EP01-S05-B | 05 | Expressão livre; Número / variável e ferramentas matemáticas rápidas | canvas, slots, input, operadores, CTA |
| EP01-S05-C | 05 | Construir 2x + 4 = 12 com slots e operadores; Inserir fórmula | tokens separados, foco, teclado, CTA |
| EP01-S05-D | 05 | Expressão inserida no enunciado, retomar edição | rich text, fórmula vectorial, caret |
| EP01-S06-A | 06 | Cotação 5; barra 5/20 | input, valor, barra |
| EP01-S06-B | 06 | Q02: inserir 3/4 + 2/3 − 1/6; cotação 5; total 10/20 | numeradores, denominadores, barras, operadores, foco, cotação |
| EP01-S06-C | 06 | Q03: inserir 3² + √49 − 2³; cotação 5; total 15/20 | base, expoente, radical, radicando, operadores, foco |
| EP01-S06-D | 06 | Q04: rectângulo 8 cm × 5 cm, área e perímetro; cotação 5 | enunciado, figura facultativa, dimensões, cotação |
| EP01-S06-E | 06 | Total 20/20; barra completa verde | indicador, barra, CTA de prévia |
| EP01-S07-A | 07 | Pré-visualizar; documento com quatro questões | preview, página, footer, scroll |
| EP01-S08-A | 08 | Enviar para revisão; confirmação «Confirmar: Guardar e enviar para revisão?» | CTA, área de confirmação, Cancelar, Confirmar |
| EP01-S08-B | 08 | Prova persistida; estado Em revisão; preview permanece | header, estado, preview |

### Contrato exacto de UI

- Entrada: professor/page.tsx abre operação exams (Provas); ProfessorExamList.tsx apresenta CTA «Elaborar ou editar prova»; rota escola/[id]/professor/provas/page.tsx usa ProvasWorkspace com teacherWizard. Não saltar o drawer nem inventar CTA.
- Cabeçalho: ProvasWorkspace.tsx L480–507. Tipo de prova, Ano lectivo, Classe e disciplina (um único select contextual), Agendamento recolhido no mobile, Trimestre, Duração (min.), Título automático, Opções avançadas (Série e Apresentação da folha). Título editável só no tipo Outra prova. Valor inicial duração 90; animar mudança para 45. Série A inicial. Ano/matriz podem ser preenchidos automaticamente; não simular selecção obrigatória se já estiverem preenchidos. Nome do curso é dado sintético a definir e conferir.
- Perguntas: ProvasWorkspace.tsx L440–455, L510–600. Mobile mostra um bloco por vez. Cotação total e barra; dourada incompleta, verde completa, vermelha excedida. Botões Anterior e Pergunta (adicionar); com teclado aberto, navegação contextual Anterior / Nova pergunta ou Rever conforme condição. Não inventar wizard de múltiplos passos nem progresso de etapa.
- Fórmula: RichQuestionEditor.tsx L197–218 e L234–244; MobileFormulaInput.tsx L58–85; RecursiveFormulaEditor.tsx (operadores rápidos +, −, ×, ÷, =, ±; input Valor ou variável). Usar editor livre, não textarea LaTeX ou teclado matemático genérico. O percurso exacto de foco e slots deve ser conferido no componente antes de desenhar; não inventar um teclado do KLASSE.
- Envio: coordinatedReview requer prévia, professor não admin e conteúdo válido. Confirmar é parte da interface real. Após mutação, ProvasWorkspace mantém selected/form e preview; não inventar redirect automático ou toast.
- Tipos e estados: schema.ts L17–19 e L74–77. Rascunho, Em revisão, Publicada, Arquivada.

## Lote 02 — Escola

| ID estável | Cena | Estado e acção | Camadas independentes |
|---|---|---|---|
| EP01-S09-A | 09 | Operações / Provas com papel admin autorizado; linha Em revisão | shell desktop, filtros, tabela, badge |
| EP01-S09-B | 09 | Abrir prova; prévia de leitura; Devolver e Publicar prova | modal, preview, footer, CTA |
| EP01-S10-A | 10 | Publicar prova; Confirmar: Publicar prova? | confirmação, Cancelar, Confirmar |
| EP01-S10-B | 10 | Estado Publicada; impressão disponível | badge, preview, Imprimir prova |
| EP01-S11-A | 11 | Secretaria autorizada abre prova publicada; Imprimir prova | shell Secretaria, lista, modal |
| EP01-S11-B | 11 | Modalidade de impressão: Folha genérica (inicial), Por turma, Por aluno | opções radio e descrições |
| EP01-S11-C | 11 | Por turma; seleccionar turma elegível; desmarcar Incluir nome, número de processo e chamada | checkbox, contagem, lote, CTA |
| EP01-S11-D | 11 | Preparação concluída; Imprimir lote habilitado | resumo real, botão |
| EP01-S12-A | 12 | Documento oficial A4; Imprimir / Guardar PDF | cabeçalho, conteúdo, linhas, rodapé, controlos de impressão |
| EP01-S12-B | 12 | Encerramento institucional externo à UI | mockup, logótipo, copy |

### Contrato exacto de UI

- Rotas: escola/[id]/(portal)/operacoes/provas/page.tsx e escola/[id]/(portal)/secretaria/(portal-secretaria)/provas/page.tsx, ambas ProvasPortalPage. Este exige distribute e usa printOnly = !admin. Papel admin revê/publica; papel Secretaria com distribuição pode imprimir. Validar shell desktop real e menus antes de gerar.
- ProvasWorkspace.tsx L457–462 e L479: Devolver, Publicar prova, Imprimir conferência (não usar como impressão final), Imprimir prova; painel de distribuição apenas quando estado interno aprovado e distribute. Estado público «Publicada», nunca «Aprovada». ProvaEstadoBadge.tsx usa âmbar em revisão e esmeralda publicada.
- ProvasPrintPanel.tsx L51–63: Folha genérica (Sem identificação), Por turma (Uma folha por aluno), Por aluno (Aluno específico). Por turma requer selecção elegível e preparação; não mostrar botão habilitado antes de existir URL. Desmarcar identificação é escolha de privacidade para o vídeo; manter dados de turma fictícios e não simular aluno real. Não confundir Folha genérica da prova publicada com «Imprimir folha genérica» em branco.
- print.ts e API print: A4 com nome de escola, ano, título, classe, trimestre, série, duração e nome/linha do aluno conforme modalidade. Botão Imprimir / Guardar PDF. Sem promessa de impressão física automática. Logótipo fictício ou autorizado, nunca inventar logótipo institucional real.

## Dados e continuidade

Usar exclusivamente [prova-matematica-demo.json](prova-matematica-demo.json) e [prova-matematica-demo.md](prova-matematica-demo.md), 5 valores cada, total 20/20; escola e turma sintéticas. Não duplicar dados de produção. 45 min é valor escolhido para a narrativa. Ano lectivo e nomenclatura do curso devem corresponder às opções do ambiente fictício. Os textos finais e a folha A4 devem corresponder à prévia.

## Contrato de geração

- ID de frame acima + nome semântico. Reutilizar os nodes originais do Figma, não redesenhar shells. Manter 390×844 viewport mobile com conteúdo recortável; desktop seguir proporções do mestre e código.
- Camadas: device (externo), viewport/clip, shell, modal/header, modal/content, modal/footer, field/label, field/value, field/caret, action, gesture, camera. Cada texto, ícone, operador, botão e segmento de barra é editável separadamente. Não usar SVG monolítico.
- Estados persistentes compartilham componente principal e variantes, sem duplicar tokens. Clonar somente quando necessário; conservar a primeira entrega intacta. Importar/consolidar componentes nativos com variáveis e instâncias verificadas.
- Gate pendente: reabrir Figma original, validar fonte Sora, componentes, layout desktop escolar e correspondência exacta do editor matemático; verificar permissões e quota; validar script de geração antes de escrever. Auditoria de código não é homologação visual. Nenhuma chamada Figma nesta revisão.

### Continuidade matemática

Q02 usa estruturas de fracção, com preenchimento de numerador e denominador; Q03 usa potência e raiz. Confirmar o percurso de foco no RecursiveFormulaEditor antes de desenhar. Q04 tem enunciado autónomo e figura opcional; importação de imagem suportada em ProvasWorkspace quando o perfil permite, não ferramenta de desenho. Escolher presença ou ausência da figura uma única vez e manter na prévia, revisão e impressão. Gabarito exclusivamente interno. IDs anteriores preservados; S06-C/D/E adicionados.
