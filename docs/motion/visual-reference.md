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
