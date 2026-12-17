# Homologação física — editor matemático mobile (PR #505)

Estado: **PENDENTE**. Testes Chromium e WebKit com viewport simulado não comprovam comportamento do teclado, toque ou Safari/Chrome em aparelhos físicos. Não houve acesso autorizado a dispositivos reais nesta rodada.

## Ambiente
- Usar o preview da PR (não produção) com escola de teste e professor autorizado; nunca usar dados de alunos reais.
- Registar URL/commit, modelo de aparelho, versão iOS/Android, versão do navegador, orientação e evidências anonimizadas.
- Executar Safari num iPhone físico e Chrome num Android físico. Repetir em portrait e landscape.

| Caso | Procedimento | Resultado esperado | iPhone | Android |
| --- | --- | --- | --- | --- |
| Foco | Abrir uma fracção; tocar no numerador | Campo focado com teclado adequado; sem zoom involuntário ou elemento encoberto | Pendente | Pendente |
| Sinais | Alternar 7 para -7 e voltar; testar expoente -2 e base negativa | Preview imediato; base (-2)^3 não perde parênteses; sinais conservados após reabertura | Pendente | Pendente |
| Agrupamento | Em 2+3+4, seleccionar 3 e 4; desagrupar após confirmação | 2+(3+4), depois 2+3+4; desfazer/refazer correctos | Pendente | Pendente |
| Estruturas | Editar célula, radicando, expoente e numerador aninhado | Selecção directa sem navegar em menus de profundidade | Pendente | Pendente |
| Importação | Abrir fórmula com `\\left(2+\\frac{3}{4}\\right)`; editar valor; cancelar; reabrir e confirmar | Cancelar preserva original; alteração conserva estrutura; sem duplicação | Pendente | Pendente |
| Rascunho | Apagar valor e tentar inserir; corrigir | Bloqueia gravação inválida; restauro e foco funcionam | Pendente | Pendente |
| Viewport | Com teclado aberto, tocar e alternar números, rodar dispositivo, fechar teclado | Sem deslocamento horizontal da página; expressão ampla rola apenas na sua área | Pendente | Pendente |
| Persistência | Guardar prova de teste, reabrir, visualizar A4 | Fórmula mantém notação e valores; edição não altera outras perguntas | Pendente | Pendente |

## Gate
Não declarar homologação física aprovada sem registo dos dois aparelhos, evidência e identificação do commit ensaiado. CI e homologação física são gates distintos.

## Acessibilidade — validação adicional

| Caso | Procedimento | Resultado esperado | iPhone / VoiceOver | Android / TalkBack |
| --- | --- | --- | --- | --- |
| Entrada | Abrir editor existente com leitor de ecrã e sem teclado | Foco na área de edição, anúncio do contexto; teclado fechado até activar valor | Pendente | Pendente |
| Valor | Activar valor por toque duplo do leitor; mudar para outro valor | Anúncio do valor/campo, selecção para substituição e foco correcto; sem perda da expressão | Pendente | Pendente |
| Teclado | Fechar teclado nativo, navegar para outro controlo e rodar o aparelho | Sem reabertura espontânea, campo e acções alcançáveis, nenhum salto de foco inesperado | Pendente | Pendente |
| Erro | Apagar valor e navegar ao estado de erro | Mensagem perceptível; estado inválido associado ao campo, confirmação bloqueada | Pendente | Pendente |
| Teclado físico | Usar Tab/Shift+Tab, Enter e Espaço | Ordem lógica; controlo activável; sem armadilha de foco | Pendente | Pendente |
| Retorno | Cancelar ou confirmar e continuar no enunciado | Foco volta ao botão de fórmula sem abrir teclado; selecção recuperada no cancelamento | Pendente | Pendente |

Registar também versão do leitor de ecrã. Testes de foco e viewport simulados não demonstram anúncios, comportamento real do teclado nativo ou conformidade integral de acessibilidade.


## Sprint de ergonomia Mobile-First — 28/11/2026

Objectivo: elaborar uma prova avançada no smartphone sem compreender LaTeX nem a estrutura interna do motor. Preservar o AST, a validação existente, a impressão e os mecanismos de recuperação de fórmulas.

### Implementação versionada, homologação pendente

- A área editável é a apresentação principal da expressão; renderização final recolhida em «Ver fórmula final».
- Operadores frequentes e atalhos de fracção, potência, raiz e matriz junto da confirmação; a barra deixa de ser fixa com teclado aberto e em viewport de altura reduzida.
- Atalhos acrescentam ao contexto indicado e focam directamente o primeiro valor editável. Expoentes e índices acrescentados a uma base focam o respectivo valor. Os exemplos iniciais mantêm-se editáveis.
- Símbolos avançados, agrupamento, modelos adicionais e acções estruturais secundárias recolhidos por defeito.
- Células das matrizes mantêm selecção directa; eliminada a segunda lista de células.
- Entrada de novo número selecciona o campo automaticamente; continua a exigir Aplicar. Teclado numérico/alfabético seleccionável.
- Testes de navegador verificam foco após toque nos atalhos, serialização, pré-visualização recolhida, ausência de lista duplicada de células e regressões já existentes.

### Critérios ainda por comprovar

| Percurso | Meta | Evidência necessária |
| --- | --- | --- |
| Fracção, raiz, potência, matriz | Um toque no atalho e foco no primeiro valor, sem passar por catálogo | CI e gravação em iPhone/Android |
| Alternar entre dois valores | Um toque, sem reabertura ou oscilação do teclado | Dispositivo físico |
| Editar matriz 4 × 4 | Acesso às células sem segundo formulário; deslocamento só na área da expressão | CI adicional e dispositivo físico |
| Barra inferior | Não encobrir a expressão ou campo em 320 × 568, 390 × 844 e orientação horizontal | Teste visual, teclado nativo |
| Fórmula importada não representável pelo AST | Preservar original e editar visualmente quando possível | Extensão futura da gramática com round-trip |
| Composição livre | Sem exigir conhecimento de LaTeX nas estruturas suportadas | CI e validação do professor |

Backlog: avançar entre células sem perder teclado; inserir números sem confirmação intermédia; melhorar a navegação contextual em expressões aninhadas; ampliar a edição estrutural de importações; medir toques e deslocamento vertical; homologar em aparelhos físicos. Não declarar a experiência total concluída com base apenas no CI.


## Segunda rodada — entrada directa, matrizes e importações

Implementado em código, CI e homologação física ainda por confirmar:

- Entrada de número ou variável começa com campo vazio focado. Não existe botão «Aplicar» no compositor recursivo. O primeiro valor válido entra no AST e os seguintes actualizam-no em tempo real; o campo inválido impede confirmar e a inserção vazia pode ser cancelada sem alterar a expressão.
- Matriz: «Próxima célula» e «Célula anterior» navegam em ordem de linhas, incluindo células com fracções e outras expressões aninhadas. Conservam a instância do input e seleccionam o primeiro valor editável da célula de destino. Enter avança quando existe destino. Não salta silenciosamente células sem valor editável; estas continuam seleccionáveis directamente.
- Importação: grupos com delimitadores redimensionáveis de parênteses e colchetes, vectores, barras, chapéus, sublinhado e estilos matemáticos têm representação no AST. A serialização mantém exactamente a notação original, sem normalização ao abrir.
- Mantidos os limites e a lista de comandos seguros. Delimitadores absolutos redimensionáveis, texto e outras estruturas não representadas permanecem no fallback de preservação; não se declara cobertura universal de LaTeX.
- Corrigida a tipagem da paleta de símbolos (TS2345 do CI anterior).

### Regressões novas

| Cenário | Resultado esperado |
| --- | --- |
| Iniciar expressão vazia, preencher 12 | 12 aparece imediatamente, sem Aplicar; antes de preencher não é possível confirmar |
| Inserir número numa expressão existente | Só o número válido é incorporado; cancelar campo vazio não modifica a expressão |
| Navegar matriz por células | Ordem por linhas; mesmo input e foco; conteúdo anterior preservado |
| Importar grupo redimensionável e editar valor | Edição visual e serialização preservam delimitadores |
| Importar acentos e estilos | Round-trip exacto; conteúdo editável sem comandos |
| Importar expressão ainda não suportada | Fallback seguro, cancelar sem alterações, bloqueio de comandos não permitidos |

O CI mede comportamento em browser simulado. A continuidade efectiva do teclado nativo, ergonomia do polegar e o percurso completo de elaboração de provas permanecem sujeitos à validação em aparelhos físicos.


## Terceira rodada — catálogo e agregação imediata

- Catálogo de 36 modelos, distribuídos por nove categorias: todos usam o mesmo compositor visual ao serem seleccionados; removido o formulário de composição modular antigo do percurso mobile. A recuperação de expressões importadas não representáveis pelo AST permanece disponível.
- «Adicionar modelo» é uma acção principal na barra inferior. O catálogo abre no compositor actual, sem outro modal; ao tocar num modelo, os valores de exemplo são incorporados imediatamente no contexto de edição e a área da expressão é trazida para a vista.
- Agregação preserva operador que já esteja no fim do contexto. Sem operador, o catálogo permite escolher +, −, × ou ÷ (adição por defeito, identificada visualmente), evitando concatenação acidental de números. A expressão continua a ser composta como escrita pelo professor, não é avaliada nem resolvida pelo editor.
- Repetição de modelos, agregação em fracções e edição dos respectivos valores usam o AST existente. Limites de tamanho e profundidade e proibição de matrizes aninhadas mantidos; uma tentativa incompatível preserva a expressão original.
- Novos testes unitários percorrem todo o catálogo, agregam cada modelo a uma expressão e repetem o mesmo modelo. Teste mobile a 390 px percorre os 36 modelos e verifica que abrem directamente no compositor, sem formulário de parâmetros; valida agregações sucessivas, operador escolhido e inserção dentro de uma fracção.

Estado: implementação versionada; aprovação do CI deste conjunto de alterações e homologação física ainda por confirmar. Não confundir cobertura dos modelos do catálogo com cobertura universal de todas as expressões LaTeX importadas.


## Quarta rodada — Teacher UX, quatro P0 da auditoria

Base anterior: 1772706, 13/13 checks aprovados (Chromium e WebKit incluídos).

| P0 | Alteração versionada | Critério de aceitação |
| --- | --- | --- |
| Visibilidade do modelo acrescentado | Cada elemento visual tem endereço interno; após a actualização, o compositor ajusta apenas o deslocamento horizontal da expressão para revelar o elemento seleccionado. Mantém o foco do input. | Em viewport mobile, acrescentar modelos até ultrapassar a largura; o novo termo fica visível sem deslocamento manual. Se for maior que a área, mostrar o início. |
| Remoção directa | Acção contextual junto da selecção, sem Mais opções. Motor remove base com expoentes/índices associados, inclusive quando a base está entre chavetas internas. Desfazer recupera a árvore anterior. | Remover a base de uma potência sem deixar expoente órfão; remover um valor de fracção deixa campo vazio visível e impede a confirmação; não juntar dois números inadvertidamente. |
| Chavetas internas invisíveis | Grupos TeX não visíveis deixam de renderizar chavetas no compositor; parênteses e colchetes matemáticos continuam visíveis. Em modo avançado é possível seleccionar o termo completo sem mostrar sintaxe. | Construir potência de 12; ver 12 elevado ao expoente, sem chavetas, preservando serialização exacta. |
| Aviso não bloqueante | Separados avisos de operações rejeitadas dos erros de edição do valor. Inserção incompatível não altera árvore, fecha o catálogo e permite confirmar a expressão previamente válida. | Tentar inserir matriz dentro de célula de matriz: preservar expressão e permitir confirmar; valor inválido ou estrutura incompleta continua a bloquear. |

Regressões unitárias e de browser versionadas para remoção com scripts, desfazer, chavetas transparentes, deslocamento horizontal e tentativa rejeitada de matriz aninhada. Não se alteram formato persistido, permissões, API, limites de segurança nem impressão.

Estado: implementação versionada, novo CI e homologação física pendentes. Os P1 (selecção consecutiva no catálogo, compactação adicional, representação de acentos e edição de variáveis gregas) ficam fora desta rodada.


## Quinta rodada — fluidez e ergonomia mobile

Base da rodada: 0e3d988, 13/13 checks e 6/6 workflows aprovados.

- Agregação contínua por defeito: o catálogo permanece aberto após inserir um modelo, mantendo a expressão actual; «Concluir modelos» fecha o catálogo e existe opção para voltar ao modo de inserção única. O professor pode confirmar uma expressão válida sem fechar o catálogo. O operador de ligação regressa a + após cada agregação, salvo operador já presente.
- Categoria e quatro modelos recentes: persistência opcional na sessão do separador do navegador, com validação de IDs e deduplicação. Não guardar fórmulas, alunos ou dados da escola. Sem dependência de API ou storage disponível para editar.
- Ferramentas contextuais: remoção junto aos controlos do valor, barra de acções compacta e catálogo com altura limitada e deslocamento interno. Mantidas áreas de toque de 44 px nos atalhos principais. Evitar deslocar verticalmente o compositor a cada agregação consecutiva.
- Continuidade do input: manter foco ao alternar sinal, escolher letra grega, avançar célula ou inserir estrutura com primeiro valor editável. Indicador de teclado Next em matrizes. O comportamento efectivo do teclado físico/virtual depende do browser e requer aparelhos reais.
- Letras gregas: escolher glifo directamente e normalizar para comandos já permitidos; edição usa o glifo e não exige LaTeX. Sem ampliar a lista de comandos autorizados.
- Acentos/vectores: decorar o conteúdo real no compositor, sem amostra x redundante; a pré-visualização final mantém o MathML original.
- Memoização da validação/serialização por árvore e de pré-visualizações por fonte, sem dependências novas.

Regressões: catálogo permanece aberto em agregação sucessiva, confirmação sem fechar catálogo, memória da categoria, recentes limitados a quatro, selecção de grego no mesmo input focado, normalização segura e manutenção dos P0.

Estado: código e testes versionados, aprovação do CI da rodada e homologação física pendentes. Não foram medidos toques, tempo de tarefa ou deslocamento em professores reais. Não publicar percentuais de satisfação ou cobertura universal de usabilidade com base apenas no CI.


## Sexta rodada — Expression-First / On-Demand

Base: 6575b420, 13/13 checks e 6/6 workflows aprovados. A mergeabilidade dessa base estava negativa na consulta inicial desta rodada; não houve merge nem reconciliação com a main.

- Durante a composição, catálogo, recentes e estruturas rápidas ficam recolhidos por defeito. O selector inicial de modelos permanece disponível antes de começar a expressão.
- «Adicionar modelo» abre o catálogo no mesmo compositor, liberta o foco do input e posiciona-o no título do catálogo. A selecção incorpora o modelo imediatamente e recolhe o catálogo, devolvendo foco ao accionador sem abrir teclado automaticamente. O professor retoma a edição tocando no valor desejado.
- A opção «Continuar a adicionar modelos» é opt-in, válida apenas enquanto o catálogo permanece aberto. Reabrir o catálogo não herda a opção anterior. Modelos recentes e categoria continuam a ser guardados apenas na sessão do separador.
- «Estruturas rápidas» revela fracção, potência, raiz e matriz, recolhendo após a inserção. Os seis operadores comuns e as acções de número/variável e símbolos permanecem acessíveis. Atalhos principais mantêm 44 px de altura e podem quebrar texto em ecrãs estreitos.
- Preservação de foco no input durante edição consecutiva de numerador/denominador, sinais, células, letras gregas, expoentes, índices e preenchimento de espaços. A escolha de letra grega recolhe a paleta. Enter avança a célula quando possível; caso contrário, fecha a edição nativa sem submeter o formulário. Confirmar a fórmula liberta explicitamente o foco.
- Não há alteração de permissões, API, formato persistido ou comandos matemáticos permitidos.

Regressões: ausência de catálogo/estruturas no estado normal, selecção individual fecha catálogo, continuidade explicitamente activada, reset da opção ao reabrir, ausência dos recentes fora do catálogo, transferência de foco para o título, retoma de edição directa e mesma instância do input ao mudar de numerador para denominador.

Estado: código e testes versionados; novo CI e homologação física pendentes. A preservação de foco no browser não equivale a comprovar continuidade real do teclado em Safari iOS e Chrome Android. O uso com uma mão, comportamento com teclado nativo, número de toques e deslocamento real ainda requerem teste físico. Não se considera a mergeabilidade confirmada até nova verificação.
