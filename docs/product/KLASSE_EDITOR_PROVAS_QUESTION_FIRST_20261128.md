# Editor de provas — Question-First

## Objectivo
Simplificar a elaboração de provas no portal do professor em smartphone, preservando funcionalidades, formato de dados e motor de impressão. Base: main após PR #505 (editor matemático).

## Implementação
- Um editor rico directamente no enunciado da pergunta e texto de apoio, montado apenas para o bloco activo no mobile. Títulos de grupos conservam o campo próprio.
- Fórmula, imagem e formatação na barra do editor; formatação recolhida. Compositor matemático existente reutilizado, sem nova API nem drawer aninhado. Regressar à escrita após inserir nova fórmula, mantendo o mesmo editor.
- Texto sem marcas nem fórmulas continua a usar o contrato texto; conteúdo formatado usa rich v1 e texto derivado. Sem alterações ao schema, RLS, publicação, figuras ou impressão.
- Limites locais de 3000 caracteres, 200 segmentos formatados e 12 fórmulas por bloco; impedir agravamento dos limites e manter o compositor aberto quando a inserção é rejeitada.
- Tipo e cotação juntos; configuração da resposta recolhida no mobile, mantendo tamanhos, linhas e rectângulo. Acções secundárias no menu da pergunta; paleta antiga removida do fluxo mobile.
- Reordenar, alterar tipo, remover, guardar/reabrir e navegar não devem reutilizar conteúdo de outro bloco. Epoch de edição remonta o editor após alterações estruturais ou resposta de gravação.
- Edição contínua desktop e fluxo administrativo mantidos nesta primeira fase para evitar montar dezenas de instâncias Tiptap. A unificação desktop é backlog, não entregue nesta rodada.

## Homologação
- CI: pendente para o HEAD desta rodada.
- Browser Chromium/WebKit: regressões ajustadas para criação, foco, escrita longa, cotação, resposta, inserção e edição de fórmula, figuras, reordenação, impressão A4 e reabertura; execução pendente.
- Verificar em dispositivos físicos: teclado iOS/Android, escrita após fórmula, selecção e colagem, rotação, menu contextual, anexo de imagem e largura 320/390 px.
- Verificar integridade de texto simples, texto rico existente e limites; impedir perda de alterações ao navegar e guardar.
- Sem migrações. Não publicar nem integrar antes da validação dos checks. Nenhuma homologação física executada.

## Backlog
- Revisão desktop Question-First com estratégia de editor activo único/lazy.
- Verificação de limite global de fórmulas por prova no cliente (continua garantido pelo schema no momento de guardar).
- Medição da redução de toques e scroll em utilização real.


## Rodada visual — 28/11/2026
- Mobile: retirar contorno, padding e fundo redundantes do card de pergunta; preservar um único contorno na superfície de escrita.
- Canvas mínimo de 176 px, barra de edição leve, alvos de toque de 44 px mantidos. Formatação recolhida e acções contextuais com cores semânticas.
- Cotação total e espaço de resposta com divisórias discretas em vez de cards; navegação activa com gold e estados de tema semânticos. Aviso de grupo vazio sem duplicação.
- Elementos de estrutura e modelos com apresentação recolhida e leve. Desktop contínuo preservado.
- CI anterior (6bc3629b): 10/11 jobs aprovados, Chromium passou; WebKit falhou na espera pela geometria do cursor em escrita longa (provas-mobile.mjs, linha 90). Typecheck e segurança aprovados. Cinco workflows retornados pelo GitHub; não se afirma execução de outros workflows.
- Correcção: ModalShell usa o extremo activo da selecção e, quando WebKit retorna um rectângulo de cursor sem altura, mede o glifo adjacente ou a linha. Limitado a modais keyboardAware em viewport mobile. O teste posiciona a selecção no fim do último texto, confirma foco, posição e visibilidade efectiva do último glifo, sem reduzir a exigência do teste.
- Regressão visual: capturas propostas nos temas claro e escuro para viewports mobile, verificação de altura mínima da escrita e ausência de overflow. Artefactos ainda não inspeccionados; novo CI e homologação visual/ física pendentes. Sem merge, deploy ou migração.
