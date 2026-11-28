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
