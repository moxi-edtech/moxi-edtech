# Remanejar uma aula conjunta no quadro

A atribuição rápida já sabe apresentar uma prévia antes de «Juntar e ajustar». O planeador anterior parava em três aulas deslocadas e não via o professor que a publicação iria preencher numa aula antiga. A Direcção ficava sem proposta mesmo quando havia tempos livres.

- O planeador privado usa o horário oficial, resolve professor em falta somente quando os dois vínculos concordam e procura um plano com até oito aulas de origem (doze itens incluindo turmas que já partilham uma aula). Valida turno, duração, currículo, turma, sala e professor. Entre as propostas exploradas, prefere a de menor deslocação; se não encontrar solução dentro do limite, não propõe publicação parcial.
- O quadro reaproveita a mesma prévia e o mesmo botão. Mostra uma proposta automática por vez. Não é um selector manual de destinos e não muda a duração padrão, o turno nem o intervalo da escola.
- Ao confirmar, o contrato existente refaz a prévia sob os locks da escola e valida as revisões e o publicador canónico. Continua a publicar só as aulas abrangidas; não publica nem substitui o resto do rascunho. Se a proposta expirar, o mesmo professor fica seleccionado e «Actualizar proposta» só consulta.
- Âmbito: escritores e permissões existentes de Direcção/Direcção Pedagógica. Nenhuma RPC pública, tabela, tarefa agendada ou acesso adicional. A procura limita as alternativas a 24 por aula e o conjunto de planos parciais a 64 por etapa acima de três origens. Até três origens preserva a procura exaustiva já usada.
- Implantação: candidato incremental posterior à autoridade de Direcção e à resolução de tempos activos; aceita também a extensão de zero movimentos. Não fazer replay. Este incremento não carrega dados de uma escola nem inclui o alinhamento da grelha de 50 para 45 minutos.

## Aceitação

1. Num ensaio sem dados reais, reproduzir cinco conflitos na turma alvo, incluindo três cujo docente só aparece nos vínculos. Com as aulas de 45 minutos, a prévia deve trazer os cinco remanejamentos sem mexer nas demais turmas.
2. A confirmação mostra os destinos e publica somente o plano aprovado. O rascunho não é publicado; o horário anterior permanece no histórico. Refazer com uma confirmação já obsoleta: não escrever nada e voltar à prévia no quadro.
3. Testar zero movimentos, choque do professor numa turma fora do plano, reclamação de sala, perfil de outra escola, mais de oito origens e ausência de destino. Uma falha nunca abre a publicação do rascunho inteiro.
4. O ensaio descartável cobre os limites e o determinismo do selector e reaplica os testes de publicação e isolamento para os dois perfis. Antes de promover, confirmar o percurso visual em desktop com sessão legítima e comparar a latência com a do planeador anterior.

## Reconciliação com #838 e #845

Mantém o escritor e o publicador existentes, incluindo erros PT409 determinísticos e a integridade dos tempos oficiais activos; nenhum corpo de função da #838 é substituído pelo candidato. Os testes de sincronização de sucessores da #836 continuam no workflow, tal como a fronteira de permissões de atribuição no workspace da #845. A prova de navegador usa o quadro real e respostas HTTP sintéticas: conflito descoberto ao atribuir, remanejamentos visíveis, confirmação obsoleta recusada, professor preservado e actualização apenas em leitura antes de confirmação explícita. Não é uma sessão autenticada alojada.

O planeador também exclui destinos atravessados por indisponibilidade docente, reproduzindo a condição do publicador oficial (`professor_disponibilidade`). A prova PG17 bloqueia o destino inicial e exige alternativa válida ou recusa, nunca nova proposta inválida. Mede ainda a consulta num cenário sintético com 23 turmas adicionais × 25 períodos de 45 minutos; os dados de escala são revertidos antes da prova de escrita real do mesmo teste. O tempo medido é de leitura, não uma previsão de latência de produção.
