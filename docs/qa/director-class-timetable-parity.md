# Paridade de Direcção Geral e Pedagógica — turmas e horários

## Evidência de homologação anterior à correcção
Execução autenticada `51133331812`: 14/14 logins e todos os negativos de escola aprovados; ambos os directores de cada escola Alfa/Beta tinham leitura de roster e resumo de notas. Contudo, o Director-Geral institucional (`diretor`) recebia HTTP 403 em `/operacoes/turmas` e `/operacoes/horarios/quadro`, enquanto o Director Pedagógico entrava. O perfil operacional legado (`admin_financeiro`) é distinto; não convertemos papéis.

A causa atravessa três camadas: a autoridade SQL devolvia só quatro capacidades para DG; o parser rejeitava a extensão; aliases e página de Direcção exigiam DP. Não é suficiente abrir o menu.

## Incremento
- Um único leitor da autoridade existente: o mesmo bloco de capacidades de turmas, docência e horários é calculado para os dois directores exactos, com os mesmos gates por escola e sem criar roles/ACLs/RLS/escritores. O candidato valida os predecessores conhecidos, proprietário, ACL e search path; não executa replay.
- Os aliases certificados reutilizam a página institucional com autoridade live e verificação antes de qualquer consulta de área, incluindo acesso directo por query. O DG mantém os seus acessos anteriormente autorizados. Não são activadas áreas financeiras, administrativas genéricas, de RH ou novos domínios académicos neste incremento.
- O quadro e a lista consomem o mesmo componente e leitor por escola/ano; o modal de atribuição mantém o escritor canónico. O DG usa o caminho exacto de autorização existente, não uma identidade administradora inventada.

## Lista operacional (perfil legado)
As turmas recentes de Alfa/Beta não constavam na MV apesar de existirem na fonte canónica. A lista de operação e a pesquisa GET consultavam a mesma MV, e a UI inicialmente não repetia o pedido quando já tinha SSR. Ambos passam a consultar um leitor único de turmas reais, autenticado, com filtro escola/ano (session_id + ano_letivo_id), curso/classe/turno e cursor nome + ID. Contagens por turma usam os status activos já usados na MV, mas restritos à escola e sessão. A última matrícula também é da mesma sessão. O estado de falha não se converte em zero; o título visível «Turmas» identifica a página. Não há refresh global, novo cron, N+1 HTTP ou acesso por service role.

Medição SQL análoga, somente leitura, sem RLS/HTTP autenticado: Alfa 4 linhas, 7,2 ms; Zinga 27 linhas, 21,8 ms, 0 leitura de disco e 0 blocos temporários; índices de turma por escola/ano e sessão e de matrícula por escola/sessão/turma usados. Este resultado demonstra a consulta delimitada, não certifica a latência real PostgREST. A homologação deve repetir os filtros, a paginação e as contagens com sessões reais.

## Verificação exigida
CI PG17: união dos dois papéis com os gates existentes; negação por papel professor/aluno, outra escola, sessão revogada, gate editorial fechado; regressão da aula conjunta nos dois perfis. Testes frontend: parsing, aliases exactos, navegação e isolamento. Depois, no ambiente de homologação e sem dados reais: repetir 14 sessões independentes Alfa/Beta, duas listas e quadro DG/DP, seleccionar turma, abrir editor e modal de atribuição, confirmação conjunta apenas sobre fixture controlada. Ocioso, sucesso e falha não alteram dados indevidos.

Este documento regista a evidência anterior e o plano; **a certificação final não é presumida** pelo merge ou CI. Nenhuma alteração SQL de produção nesta etapa.
