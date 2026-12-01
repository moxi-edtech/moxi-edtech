# Referência visual canónica — decisão do fundador

O único padrão visual aprovado é a primeira entrega nativa: [KLASSE — Portais Professor e Aluno | AS-IS](https://www.figma.com/design/tIk9zH78wEf3f0TJBWSopN). O ZIP inicial, a reconstrução harmonizada não homologada e o protótipo MP4 conceptual não são referências de UI. Não alterar a primeira entrega.

## Referências registadas na sessão inicial (revalidar no Figma antes de gerar)

| Frame | Node |
|---|---|
| Aluno — dashboard mobile | 1:17 |
| Professor — dashboard mobile | 1:140 |
| Aluno — Académico / Notas | 1:328 |
| Aluno — Académico / Disciplinas | 1:408 |
| Aluno — Académico / Faltas | 1:520 |
| Aluno — Académico / Documentos | 1:595 |
| Aluno — situação financeira | 1:673 |
| Aluno — horário diário | 1:779 |
| Aluno — avisos | 1:866 |
| Professor — turma | 1:933 |
| Professor — chamada | 1:1021 |
| Professor — notas | 1:1110 |
| Professor — plano | 1:1197 |
| Professor — materiais | 1:1281 |
| Professor — horário | 1:1365 |
| Aluno — desktop | 1:1455 |
| Professor — desktop | 1:1638 |

Colecção de variáveis registada: KLASSE / Portal. Sora, ícones Lucide, welcome card âmbar #FEA513, verde floresta #124527 e assinatura cultural original. Reutilizar o card, a assinatura, os shells, a navegação e o drawer nativos do ficheiro em vez de os reinterpretar. Não usar as cores de marca como substituição genérica de cores concretas da UI.

390×844 é a viewport mobile proposta; dashboard professor original tinha altura longa (390×1370); recortar por viewport sem deformação e preservar scroll. Desktop conforme frame original. Mockup é camada externa à UI.

O GitHub é fonte de comportamento e de estados reais; o primeiro Figma é fonte de linguagem visual. Onde ainda não existe tela (escola, editor de provas, etc.), reconstruir a partir do código sem inventar aparência; exigir aprovação visual. Nenhuma validação Figma nova nesta etapa, por decisão de poupar quota.

## Critérios de aceitação
- Clonar/instanciar componentes existentes sempre que possível, mantendo texto editável, variantes, Auto Layout, variáveis e nomes semânticos. Nada de captura ou frame achatado.
- Comparar fontes, cores, espaçamento, raios, ícones, hierarquia, escala, estados e continuidade entre frames.
- Modal/drawer e camadas independentes; não remontar visualmente drawer ao trocar abas. Separar cursor, toque, caret, mockup, viewport e efeitos de câmara.
- Conferir relações de instâncias, estilos e variáveis depois de qualquer consolidação entre ficheiros. Preferir mestre partilhado; copiar componentes nativos, não exportar SVG como substituto do mestre.
- Usar acesso legítimo e quotas aplicáveis. Não alternar contas para contornar limites.

## Decisão reafirmada — 01/12/2026

O fundador confirmou expressamente a primeira entrega Figma como referência de UI. Prioridade absoluta: manter a linguagem visual desse ficheiro. Não usar o ZIP nem o MP4 conceptual como base. A referência deve ser reaberta e inspeccionada antes de qualquer mutação; os IDs acima são registos anteriores, não uma nova leitura. Se a quota impedir essa inspecção, o lote permanece bloqueado. Preparar tudo no GitHub antes de usar Figma.

## Reinspecção do mestre — 01/12/2026

Acesso pela conta colaboradora Motion confirmado. O dashboard professor foi visualmente inspeccionado em 390×1370. O layout preserva card âmbar com assinatura cultural, topbar branca, fundo neutro, cartões brancos com contorno, ícones cinza e navegação activa em verde. O mestre é a referência aprovada pelo fundador; esta reinspecção não homologa as novas telas do EP01.

| Elemento original | ID | Dimensões / posição |
|---|---|---|
| Dashboard professor | 1:140 | 390×1370 |
| Topbar | 1:141 | 390×65 |
| Conteúdo rolável | 1:152 | x12, y78, 366×1177 |
| PortalBottomNav | 1:276 | y1302, 390×70 |
| Drawer turma | 1:933 | 390×844 |
| Topbar drawer | 1:934 | 390×65 |
| Welcome card original | 1:945 | x12, y80, 366×180 |
| Overlay | 1:985 | 390×844 |
| PortalSheet | 1:986 | y84, 390×760 |
| Drawer chamada | 1:1021 | sheet 1:1074 |
| Drawer notas | 1:1110 | sheet 1:1163 |
| Professor desktop | 1:1638 | 1440×1000, sidebar 1:1639, topbar 1:1655, conteúdo 1:1666 |

Estrutura nativa confirmada: dashboard com 39 layers de texto, shell e conteúdo separados; drawers com overlay e sheet independentes. Não foi inspeccionada a tipografia exacta, vínculos de variáveis, instâncias ou layout do editor de provas nesta rodada. A altura do dashboard excede a viewport narrativa de 844 px: manter topbar e bottom nav fixas no recorte, conteúdo rolável sem escala artificial; corrigir eventual extrapolação de 2 px do bottom nav no clone, não no original. 

O nome fictício visível no original é «Escola Fictícia de Testes»; nos clones EP01 substituir apenas o texto para «Escola Demonstração KLASSE» conforme fixture, preservando estilo e continuidade. Não alterar o mestre. O drawer original é de turma, não de provas: reutilizar estrutura visual, reconstruir conteúdo de Provas conforme código auditado. O desktop professor não é shell de Administração/Secretaria; estes continuam pendentes. Nenhuma mutação Figma realizada.
