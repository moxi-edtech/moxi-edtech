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


## Rodada contextual — nove tipos
Directriz de produto: escrever a pergunta, atribuir a cotação, avançar. Tudo o resto é secundário.
- Política tipada e exaustiva em `authoringProfiles`, partilhada pelo workspace e editor. Sem sete editores independentes.
- Discursiva: enunciado e cotação, resposta recolhida; cálculo: acesso directo a fórmula, caixa predefinida; alínea: contexto do pai e adição na sequência do pai, sem cruzar grupo ou deslocar texto de apoio final.
- Escolha múltipla: alternativas directamente editáveis, remoção sob gestão explícita, confirmar remoção de alternativa preenchida. V/F: canvas mais compacto e indicação visual V/F. Lacunas: inserir `____` na selecção/cursor pelo editor, sem exigir sintaxe. Desenho: canvas compacto e resumo do rectângulo predefinido.
- Escolha, V/F e lacunas não exibem configuração de espaço de resposta por defeito; o menu permite activá-la. Respostas adicionais legadas ou explicitamente escolhidas continuam disponíveis e são preservadas. Títulos e texto de apoio não têm cotação nem resposta.
- Fórmulas secundárias em Mais nos tipos objectivos, desenho e apoio; fórmulas existentes continuam editáveis. Figuras mantidas nos oito tipos não-grupo. Grupo simples não mostra editor rico adicional; grupos ricos legados mantêm caminho de edição. Título opcional e numeração romana preservados.
- Unidade: cobertura exaustiva dos nove perfis, defaults e excepções legadas, fronteiras de alíneas e grupo. Browser: fixture dos nove tipos no Chromium/WebKit, screenshots por tipo, selecção/insert de lacuna, alternativas, caixa de desenho, resposta objectiva opcional, adição contextual de alínea, persistência e pré-visualização. Testes escritos, execução ainda pendente.
- CI anterior eb44c68e: 11/12 jobs, falha WebKit em comparação de `innerText` do enunciado (quebra de linha final). O teste de geometria do cursor já ultrapassou a falha anterior. Corrigida a asserção para ler o conteúdo dos nós de texto, sem modificar nem apagar quebras de linha do documento; teste de persistência mantém comparações do payload. Novo CI necessário.
- Sem alterações ao schema, RLS ou motor A4. Desktop contínuo preservado; homologação física e revisão das capturas pendentes. Não integrar nem publicar enquanto CI não confirmar a regressão.


## Rodada Block-First — wizard único, ecrãs contextuais
Base validada: HEAD c5cd314e, 14/14 jobs e 7/7 workflows aprovados (incluindo Chromium e WebKit, typecheck, unidade, impressão e RLS), PR #511 sem conflitos. A homologação física e visual continua pendente.

- Um único documento e wizard com cabeçalho, elaboração e pré-visualização. Sem novos modais/wizards independentes ou confirmação por bloco. `blockEditorKind` identifica grupo, apoio e pergunta; apenas um ecrã de bloco é montado no mobile. Desktop mantém edição contínua.
- Grupo: título opcional, numeração romana e resumo derivado das perguntas; sem cotação global ou individual, sem editor rico obrigatório. Texto de apoio: escrita livre, sem barra de cotação ou espaço de resposta. Alterar o tipo destes elementos fica no menu contextual. Pergunta: mantém enunciado, cotação e avanço, com ferramentas contextualizadas pelos nove perfis já implementados.
- Navegação livre pela faixa existente ou pela estrutura da prova recolhida sob demanda no menu. Cabeçalho visível recebe foco ao navegar. Grupo/apoio usam Continuar; perguntas mantêm Próxima/Seguinte. Não bloqueia navegação por conteúdo incompleto; validação permanece no fluxo de guardar/publicar.
- Nova pergunta criada no final da secção actual, antes do próximo grupo. Texto de apoio inserido no contexto seleccionado sem interromper a sequência pai/alíneas; novo grupo criado ao final do documento. Inserção não altera a pertença dos blocos existentes.
- Testes de unidade: nove tipos, limites de inserção e identidade dos proprietários dos grupos. Testes de browser: um único ecrã, ausência de cotação em elementos estruturais, tipo recolhido, navegação Continuar/estrutura, criação de segundo grupo e inserção no primeiro, preservação de conteúdo e pré-visualização. Testes escritos, novo CI pendente.
- Sem alteração ao contrato de dados, RLS, schema, impressão ou API; nenhuma migração. A PR continua draft; não integrar nem publicar antes de verificar o novo HEAD. 


## Rodada de imagens — oito tipos elegíveis
Base validada: HEAD c2fe1865, 14/14 jobs, 7/7 workflows aprovados, PR #511 mergeable. A rodada anterior Block-First passou no CI.
- Discursiva, cálculo, escolha múltipla, V/F, lacunas, desenho, alínea e texto de apoio partilham a mesma acção Imagem e o mesmo fluxo de figuras; grupo permanece excluído.
- Substituição directa no mesmo slot, sem apagar a imagem antes de validar a nova. Descrição válida preservada (descrição vazia recebe o default Figura N); restantes figuras e enunciado preservados. Remoção usa a mesma função imutável e elimina o campo figuras quando vazio.
- `mutateBlockFigure` centraliza as operações, valida PNG e limites; substituir não consome slot novo mesmo com 6 figuras por bloco/24 por prova; mantém o orçamento de conteúdo existente. Remoção permite reduzir conteúdo legado acima do orçamento. Upload continua local, PNG/JPEG/WebP até 5 MB, raster PNG optimizado, sem URLs externos ou nova Storage pública.
- Bloqueio da operação durante descodificação, feedback de processamento, verificação do slot e do estado actual antes de aplicar. Falha não elimina a figura anterior. A edição e a pré-visualização continuam a usar o mesmo contrato privado de prova; motor A4 preservado.
- Testes escritos: mutações e impressão de cada tipo, rejeição de grupo, URLs externas, slot inválido, limites e substituição com capacidade esgotada. Browser: inserir PNG, substituir JPEG, rejeitar imagem corrompida, adicionar/remover raster extra (WebP quando suportado), verificar descrição, descodificação, persistência e referências de oito imagens na pré-visualização A4, em Chromium/WebKit. Execução do novo HEAD pendente; revisão física e impressão real pendentes.
- Sem migrações, alterações de RLS, API, Storage ou motor de impressão. Não integrar/publicar antes de confirmar CI.


## Rodada final — foco, teclado e percurso de conclusão
Base validada: HEAD d4ce5476, 14/14 jobs e 7/7 workflows aprovados. Inclui testes Chromium/WebKit de imagens nos oito tipos elegíveis e os nove tipos de conteúdo. 
- Mobile: navegação Anterior/Próxima/Continuar/Adicionar pergunta movida do fim do conteúdo para o rodapé fixo já existente; sem botão duplicado ou novo modal. Professor não precisa procurar as acções após escrever um enunciado longo.
- Durante teclado nativo, rodapé permanece oculto para preservar espaço; também ficam ocultos navegação, contexto de grupo e modelos/elementos de estrutura. Ferramentas de escrita mantidas. Indicador de etapa mais discreto.
- Ao abrir/adicionar/navegar para bloco, foco no título e scroll do modal no início; não abre teclado automaticamente. Ao entrar na pré-visualização, foco no título da revisão; ao voltar, foco no bloco actual. Não altera conteúdo nem exige confirmação por pergunta.
- Guardar rascunho a partir da revisão mantém a revisão aberta; o utilizador não precisa clicar novamente em Pré-visualizar para enviar. Envio explícito continua a exigir confirmação e escala válida. Sem autosave, novos pedidos de escrita ou mudança de permissões.
- Testes adicionados: acções de navegação pertencem ao rodapé, alvos de toque >=43 px, ausência do rodapé e navegação durante teclado simulado, foco e scroll na mudança de bloco, ausência de wizard aninhado. Percurso integrado em Chromium/WebKit: criar duas perguntas, cotar 10+10, pré-visualizar, guardar sem perder revisão, confirmar envio; verificar exactamente um POST de criação e um de submissão, nenhum POST na navegação. São fixtures de browser com API simulada, não sessão real em produção.
- Novo CI ainda por confirmar; revisão das capturas, validação em telefone físico (iOS/Android) e impressão física permanecem pendentes. Nenhuma migração ou mudança de API/RLS. Não integrar ou publicar sem confirmar o novo HEAD.

## Rodada Mobile Contextual — 28/11/2026 (pós-PR #511)
- Branch `feature/provas-mobile-contextual-20261128` a partir de `6ce1c245a`. Eliminação dos modelos de composição de prova (não dos modelos matemáticos), etapa textual e mensagens de progresso redundantes no ecrã de elaboração mobile. Cotação total e barra, indicador da pergunta e menu compacto. Cabeçalho e elementos estruturais no menu; acções secundárias no rodapé sem destaque visual concorrente.
- Nove perfis existentes preservados. Alíneas visíveis junto da pergunta principal, com conteúdo rico renderizado e adição contextual; tocar numa alínea abre o seu único editor activo, preservando a estrutura linear e a cotação original. Desenho mostra o rectângulo predefinido imediatamente; ajustes recolhidos e sem duplicação de rectângulos. V/F, lacunas, alternativas e grupo/apoio conservam os seus campos específicos.
- Compositor matemático visual: retirada da pré-visualização separada e do segundo campo de valor. O input nativo único é posicionado sobre o termo activo na árvore, incluindo inserção e mudança de células, mantendo identidade DOM e selecção. `ResizeObserver` acompanha geometria; scroll horizontal mantém o termo à vista. Catálogo inicial de modelos sob demanda. Cancelar pelo cabeçalho regressa à pergunta mediante confirmação, não fecha a prova. AST, serialização, validação e undo/redo preservados.
- Excepção deliberada: LaTeX importado fora da gramática visual mantém recuperação lossless e edição avançada, sem normalização automática. Mantém o fallback de valores e a navegação de teclado; não converter arbitrariamente fórmulas que o parser não suporta. Desktop contínuo preservado, excepto remoção dos modelos de composição.
- Testes: 46/46 unidade de provas passaram localmente; regressões de browser actualizadas para a superfície única, geometria do input, foco estável, ausência de modelos, acesso contextual ao cabeçalho, alíneas, desenho e preservação do conteúdo. Primeiras execuções locais cobriram 320/390/768 px no Chromium e os nove perfis e fluxo de conclusão no WebKit; regressão de Tab do fallback e menu persistente corrigidas. Reexecução integral e CI do HEAD final exigidos; não afirmar homologação de smartphone físico nem impressão física. Não há migrações, alterações API/RLS ou deploy.

## Acabamento visual pós-auditoria da PR #512 — 28/11/2026
- Corrigido placeholder sobreposto em documentos preenchidos: decoração ProseMirror derivada do documento real; CSS limitado à superfície de escrita. Não serializa texto de exemplo. Altura reactiva ao tipo de conteúdo.
- Removida faixa horizontal de blocos; salto directo permanece em Opções > Estrutura da prova, preservando Anterior/Seguinte. Indicadores compactos, campos de tipo/cotação alinhados, selector nativo com caret Lucide, rodapé e sombras reduzidos.
- Escolha múltipla, V/F, lacunas e desenho usam enunciado compacto. Alíneas após o conteúdo específico, acção visível em cálculo/discursiva e contextual nos demais tipos; estrutura e dados preservados.
- Contraste semântico explícito no shell e nas ferramentas; no compositor, retorno a Modelos somente para expressão nova (Voltar à pergunta encerra a edição contextual). Fallback lossless preservado; expressões largas continuam com scroll horizontal interno.
- Regressões de navegador para placeholders, contraste mínimo 4,5:1 nos controlos textuais testados, alinhamento, alturas, navegação sob demanda e capturas dos nove tipos nos dois temas. 46/46 unidade na cópia local intermediária; Chromium local foi interrompido por reload do Vite ao optimizar @tiptap/pm/view e a ligação ao Mac deixou de responder. Esta revisão reconstruída no GitHub exige CI e reinspecção das capturas do HEAD antes de merge; sem migrações, alterações de API/RLS ou deploy.

### Correcção da regressão de contraste no CI
- `browser-print` falhou com 1,31:1 imediatamente após trocar para Escuro. Diagnóstico no Chromium: tokens e fundo já escuros, mas `transition-colors` do Button interpolava a cor anterior por 150 ms; após estabilização o contraste era correcto.
- A superfície ModalShell das provas opta por transições de transform/box-shadow, sem interpolar cores. Sem alteração aos tokens globais ou aos restantes modais. A regressão mede imediatamente a mudança de tema nos dois sentidos, mantendo o limiar de 4,5:1.
- Verificado localmente em Chromium 320/390 e WebKit 390: Guardar rascunho 14,50:1, Fórmula e Formatação 17,18:1 em Escuro; Guardar rascunho 18,16:1 e Fórmula 19,80:1 ao voltar para Claro. Capturas de 320/390 confirmam acções legíveis. CI integral do novo HEAD e homologação física continuam necessários.

### Navegação contextual — estabilização
- Opções e Estrutura da prova usam um único estado React mutuamente exclusivo; o painel fica no fluxo do modal, sem `details.open` imperativo, sobreposição absoluta ou scroll aninhado.
- O editor permanece montado e oculto enquanto o painel contextual está activo. Voltar à edição/Escape fecha apenas o painel; saltar para um bloco (inclusive o próprio), alterar estrutura, abrir cabeçalho, pré-visualizar e organizar limpam o contexto. O compositor matemático mantém o regresso à pergunta.
- Regresso de foco, alvos de 44 px e regressões para alternância repetida, selecção do bloco actual e preservação do DOM/conteúdo. Sem alterações de API, esquema ou RLS.
- Validação local: typecheck aprovado; fluxos principais Chromium 320/390 e WebKit 390 aprovados; nove capturas contextuais WebKit geradas. Validação integral do novo HEAD pelo CI ainda necessária.

### CI — contrato de navegação contextual
- Corrigido o helper `visit(n)` de `provas-mobile.mjs`: não espera mais pelo selector de tipo de grupo/texto de apoio quando as opções estão fechadas. Verifica o identificador exacto do cabeçalho do bloco activo, a visibilidade e unicidade do editor, a ausência do painel e `aria-expanded=false`. Mantém os percursos de imagens, inserção estrutural e os nove perfis. Nenhuma alteração de código de produção, API ou esquema. O CI integral do novo commit permanece obrigatório.

## Rodada de fricção mobile — 29/11/2026
- Branch `feature/provas-mobile-friction-20261129`, base `9b07923c` (PR #512 integrada; 15/15 checks no head da PR).
- Novo documento no professor mobile: preenche automaticamente o único ano activo retornado pela API autorizada e a única combinação matriz/trimestre autorizada, sem escolher entre opções ambíguas; não altera rascunhos existentes nem desktop. Selecções explícitas interrompem o default pendente.
- Rascunho editável no mobile retoma no primeiro bloco apenas após confirmação do contexto e dos campos obrigatórios; cabeçalho permanece acessível pelo menu. Contexto inválido fica no cabeçalho. Agendamento recolhido; medidas exactas de resposta recolhidas, preservando presets e formatos.
- Testes de browser actualizados para defaults, agendamento, medidas exactas, retoma, fórmulas e fluxo de revisão. Ainda não executados nesta rodada. Validação física permanece pendente.
- Sem alteração API, RLS, esquema, persistência ou impressão. A navegação com teclado preserva Concluir escrita; a decisão sobre novo controlo durante teclado requer teste físico. Recuperação de rascunhos e submissão coordenada ainda pendentes: primeiro definir idempotência, conflitos de versão, isolamento e recuperação de resultado ambíguo; não persistir provas em localStorage nem criar pedidos por tecla.

### Rodada de teclado e conclusão
- ModalShell recebe acções compactas opcionais apenas durante teclado nativo; no professor mobile, Cotar foca o campo da pergunta e Seguinte/Nova pergunta/Rever avança explicitamente, sem requests durante navegação. Rodapé permanece oculto, acções indisponíveis no compositor matemático, durante operações e painéis contextuais. Não avançar durante composição de texto IME.
- Na revisão do professor mobile, Enviar para revisão é a acção primária mesmo para alterações não guardadas; confirmação explícita antecede a gravação e submissão. Mantém a opção de guardar rascunho. A sequência usa a versão devolvida pelo servidor; falha de submissão mantém o rascunho confirmado para nova tentativa sem criar/guardar novamente. Resultado de criação ambíguo impede nova criação na sessão até conferência manual; não há idempotência persistente no backend, nem retry automático. Nenhuma mudança de API/RLS/schema/impressão.
- Regressão browser: teclado simulado, foco na cotação, avanço sem escrita na API, confirmação antes dos dois POSTs, erro explícito ao submeter e nova tentativa com o mesmo id/versão sem recriação. CI e dispositivos físicos pendentes. Autosave continua fora do escopo.

### Refinamento da barra de teclado — 29/11/2026
- Removido o atalho Cotar, redundante com o campo de cotação. Barra durante a escrita: Anterior, Seguinte (Nova pergunta/Rever no último bloco) e Concluir escrita. Anterior desactivado no primeiro bloco; navegação bidireccional partilha o mesmo guard de composição IME e operações pendentes. Mantém o campo de cotação e o comportamento de revisão, sem chamadas de API durante navegação.
- Browser: verificar ausência de Cotar, Anterior desactivado no primeiro bloco, retorno e avanço entre duas perguntas com teclado simulado, preservando textos e cotações. CI do novo HEAD e validação física ainda pendentes.

### Espaço de resposta contextual ao teclado — 29/11/2026
- Head anterior `662ed4ab`: 12/12 checks aprovados, incluindo browser-print. Ao escrever no professor mobile, configuração e pré-visualização do espaço de resposta ficam ocultas, sem desmontar o bloco nem modificar conteúdo/cotação/formato/dimensões. Ao voltar a um campo de escrita, a configuração nativa recolhe; após fechar o teclado, regressa o resumo de dimensão. Excepção: se o foco estiver no próprio ajuste numérico, os controlos permanecem visíveis para não expulsar o foco; a pré-visualização fica oculta. O rectângulo de desenho continua disponível sem expandir configurações quando o teclado está fechado, conforme o requisito anterior.
- Testes Chromium/WebKit actualizados para verificar ocultação e retoma, persistência de sete linhas, edição numérica sem perda de foco e rectângulo de desenho. Desktop/admin, perfis sem resposta, impressão e API/RLS/schema inalterados. CI do novo head e validação física pendentes.

### Refinamento individual — escolha, cálculo e alíneas
- Corrigido selector ambíguo do browser-print em `b721a8dd` (log do job 141372939905: summary externo e nested Medidas exactas). Verifica agora apenas `:scope > summary`, sem remover asserções.
- Escolha múltipla mobile: enterKeyHint next/done e Enter avança entre alternativas já existentes; última termina edição sem submeter ou criar automaticamente; composição IME e operações bloqueadas respeitadas. Desktop inalterado.
- Cálculo: duplo toque/clique em fórmula já seleccionada abre o editor da expressão; o botão Editar fórmula permanece acessível e o toque simples continua a seleccionar. Após aplicar uma edição existente, retoma foco na escrita imediatamente depois da expressão. Validação de duplo toque em dispositivos físicos ainda pendente.
- Alíneas: contexto da pergunta principal em resumo recolhido, conteúdo integral acessível sob demanda com navegação directa. Recolhe ao regressar à escrita. Testes de alternativas e contexto acrescentados. CI do novo head, teste específico de edição de fórmula de cálculo e validação física pendentes. Sem migrações, API/RLS ou impressão alteradas.

### Question-First + Subquestion-First — primeira fase
- Contexto composto derivado da lista existente, selector Enunciado/a)/b)/… e criação a partir de qualquer parte. Cabeçalho mantém identidade da pergunta principal; subtotal próprio + alíneas derivado, não persistido nem contado duas vezes. Navegação local, sem POST e sem segundo modal; selector oculto durante teclado. Mantido campo de cotação própria por compatibilidade com validação actual (cotação positiva de cada bloco avaliativo).
- Bloqueios de remoção/conversão de pai que possui alíneas e de movimentos que mudem silenciosamente associação; reordenar alíneas do mesmo pai permitido. Ainda não há movimentação atómica da família nem enunciado sem cotação/total exclusivamente das alíneas; exigem revisão do contrato SQL, renderização e dados históricos. Não alterar retroactivamente provas existentes.
- Regressões: subtotal, selecção contextual, criação de b) a partir de a), ida e volta preservando texto e cotação, unidade de família e movimentos. CI e dispositivos físicos pendentes. Sem backend/RLS/schema/impressão alterados.

### Enunciado contextual — cotação 100% nas alíneas
- Nova modalidade explícita `cotacao_modo: "alineas"`, só para pais discursivos/cálculo com pelo menos uma alínea no mesmo grupo. Alteração opt-in com confirmação ao retirar a cotação/área própria; redistribuição manual (sem alterações automáticas a documentos legados). Campo de cotação e resposta ocultos no enunciado contextual; as alíneas continuam avaliativas. Protecção da última alínea e preservação do modo na conversão discursiva↔cálculo.
- Validação TS/SQL e subtotal de grupos alinhados, sem dupla contagem. Trigger e importador passam a usar o mesmo validador privado de cotação, ACLs preservadas; nenhum UPDATE de provas históricas. A impressão existente omite a cotação ausente e o espaço `nenhum`.
- Migração criada inicialmente via Supabase CLI em directório temporário e numerada após o maior identificador verificado na main/branch (`20271205090400_provas_pedagogicas.sql`), incluindo execução no CI PostgreSQL isolado. Novos casos unitários/SQL/browser. Não aplicada a produção, nem merge/deploy; CI e validação física pendentes. A movimentação atómica da família permanece backlog.

### Compositor matemático no contexto do enunciado
- Professor mobile: mesma instância Tiptap permanece montada e visível durante inserção/edição matemática, em modo só de leitura e contexto compacto rolável; compositor surge abaixo, sem segundo modal ou mudança de bloco. Cabeçalho mantém identidade da pergunta/alínea. Toolbar textual e operações da prova indisponíveis durante o rascunho matemático. Motor de fórmulas e impressão preservados.
- Aplicar regressa à escrita após a expressão, incluindo edição existente; cancelar conserva conteúdo/seleção e regressa ao controlo de fórmula. Captura da posição antes de bloquear edição; composição IME protegida. Testes de visibilidade, identidade DOM, readonly, cancelamento em alínea, expressão importada e retorno de foco. Compositor mantém pré-visualização da expressão em edição; ainda não é node view matemático editável in situ. Desktop/admin mantém fluxo anterior. CI e validação física pendentes.

### Edição matemática na posição da expressão
- Professor mobile: widget temporário de decoração ProseMirror na posição exacta de cursor/seleção. React portal monta o compositor existente dentro desse widget; a fórmula original seleccionada fica visualmente oculta enquanto o rascunho ocupa o seu lugar. Texto anterior/posterior permanece no mesmo documento, sem duplicar visualização da expressão original. Nenhum placeholder é persistido, impresso ou incluído no histórico. Documento bloqueado durante a composição; aplicar faz uma substituição/inserção no intervalo original; cancelar remove apenas decoração, restaura seleção e foco. Duplo clique em expressão disponível em todos os perfis inline; desktop mantém fluxo anterior.
- Regressões browser: widget ancorado no parágrafo, única instância do editor, fórmula original invisível mas intacta, cancelamento em alínea, remoção do widget ao aplicar. Ainda requer CI e testes físicos iOS/Android (foco, teclado, acessibilidade e scroll de matrizes longas). Sem alteração adicional de schema/RLS/impressão; migração da fase de cotação continua pendente de homologação.

### Sincronização com main
- Integração de `ad7882f2` na branch, preservando todas as alterações de atribuição docente da main e a edição matemática in situ. Único conflito em RichQuestionEditor: mantido o posicionamento de cancelFormula antes do efeito de registo introduzido na main, preservando a lógica do widget. CI pendente de confirmação.

### Fine-tuning da selecção nativa e edição parcial
- Seleccionar um termo matemático novo mantém a selecção inicial completa para substituição rápida. Regressar ao mesmo termo não volta a seleccionar todo o valor; removida selecção automática em cada foco do input recursivo. Cursores e selecção parcial ficam sob controlo nativo; o fallback importado preserva o intervalo ao retocar o mesmo valor. Sem novos controlos.
- Enunciado mobile com `select-text`; não cancela mousedown em fórmulas inline, respeita selecções mistas e cliques modificados; duplo toque não abre o compositor sobre uma selecção textual mista. Desktop mantém comportamento anterior. Fórmulas continuam nós atómicos no texto; copiar/colar conteúdo matemático estruturado entre aplicações não é homologado.
- CI anterior 19/21: postgres e testes unitários/impressão verdes. browser-print falhou na linha 1255 antes de aguardar carregamento dinâmico do editor importado; aguarda agora região visível antes de verificar a âncora. Testes acrescentados de selecção textual por teclado, edição parcial, cursor e retomar intervalo no importado. full-schema falha histórica independente em `public.configuracoes_pedagogicas` ausente (42P01), fora desta rodada. Homologação do novo head e gestos nativos físicos iOS/Android pendentes.

### Homologação da selecção nativa — 29/11/2026
- Reproduzido localmente o erro do CI `74f95f26`: cursor no offset 15, Home não move o cursor em Chromium no ambiente macOS, Shift+ArrowRight a partir do fim não pode seleccionar texto. A falha não prova uma regressão na selecção por caracteres. Teste agora inicializa explicitamente o cursor no fim, verifica cada extensão nativa de seleção com Shift+ArrowLeft, confere texto exacto `soma.` e colapso com ArrowRight. Sem atalhos artificiais de selecção no produto.
- Chromium local: percurso completo da fixture 320px passou, incluindo fórmula in situ, selecção parcial do valor, impressão e persistência da fixture. Demais larguras/WebKit e CI integral ainda pendentes no momento deste registo. Replay full-schema permanece independente (nenhuma alteração nesta frente).

### Selecção de fórmulas após cancelar
- Reproduzido em Chromium e WebKit a 390px: ao tocar na fórmula pela segunda vez após Cancelar, o mousedown nativo convertia a seleção atómica em seleção do ponto final do texto adjacente, ocultando Editar fórmula. Corrigido exclusivamente no nó matemático: clique primário sem modificadores mantém a seleção atómica; eventos modificados e seleção de texto iniciada fora do nó permanecem nativos. Retirado o detector DOM que confundia a própria seleção atómica com uma seleção mista. Sem mudanças ao modelo matemático, persistência, RLS ou replay.
- Reexecução local confirmou em ambos os motores a 390px a manutenção da seleção e disponibilidade de Editar fórmula após cancelar e tocar novamente. Suite completa e gestos físicos ainda não certificados.
