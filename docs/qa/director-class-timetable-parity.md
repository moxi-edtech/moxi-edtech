# Paridade de Direcção Geral e Pedagógica — turmas e horários

## Evidência de homologação anterior à correcção
Execução autenticada `51133331812`: 14/14 logins e todos os negativos de escola aprovados; ambos os directores de cada escola Alfa/Beta tinham leitura de roster e resumo de notas. Contudo, o Director-Geral institucional (`diretor`) recebia HTTP 403 em `/operacoes/turmas` e `/operacoes/horarios/quadro`, enquanto o Director Pedagógico entrava. O perfil operacional legado (`admin_financeiro`) é distinto; não convertemos papéis.

A causa atravessa três camadas: a autoridade SQL devolvia só quatro capacidades para DG; o parser rejeitava a extensão; aliases e página de Direcção exigiam DP. Não é suficiente abrir o menu.

## Incremento
- Um único leitor da autoridade existente: o mesmo bloco de capacidades de turmas, docência e horários é calculado para os dois directores exactos, com os mesmos gates por escola e sem criar roles/ACLs/RLS/escritores. O candidato valida os predecessores conhecidos, proprietário, ACL e search path; não executa replay.
- Os aliases certificados reutilizam a página institucional com autoridade live e verificação antes de qualquer consulta de área, incluindo acesso directo por query. O DG mantém os seus acessos anteriormente autorizados. Não são activadas áreas financeiras, administrativas genéricas, de RH ou novos domínios académicos neste incremento.
- O quadro e a lista consomem o mesmo componente e leitor por escola/ano; o modal de atribuição mantém o escritor canónico. O DG usa o caminho exacto de autorização existente, não uma identidade administradora inventada.

## Verificação exigida
CI PG17: união dos dois papéis com os gates existentes; negação por papel professor/aluno, outra escola, sessão revogada, gate editorial fechado; regressão da aula conjunta nos dois perfis. Testes frontend: parsing, aliases exactos, navegação e isolamento. Depois, no ambiente de homologação e sem dados reais: repetir 14 sessões independentes Alfa/Beta, duas listas e quadro DG/DP, seleccionar turma, abrir editor e modal de atribuição, confirmação conjunta apenas sobre fixture controlada. Ocioso, sucesso e falha não alteram dados indevidos.

Este documento regista a evidência anterior e o plano; **a certificação final não é presumida** pelo merge ou CI. Nenhuma alteração SQL de produção nesta etapa.
