# Piloto: horário e chamada de aulas conjuntas

Base: #779 reconciliada com os contratos de horário e atribuição que já estão na main. Nenhum SQL deste piloto deve ser aplicado até a cadeia de instalação ser verificada em homologação.

## Aceitação

1. **Direcção e Direcção Pedagógica.** A partir de uma aula do quadro, juntar uma turma e depois adicionar uma terceira. O contexto é a disciplina e o tempo clicado; a confirmação mostra o professor, a sala, as turmas e o efeito no horário. Mudar de turma ou perder a autorização invalida a proposta antiga. Depois de confirmar, os quadros reflectem a operação sem recarregar manualmente. Se uma publicação não puder ser concluída, nenhum quadro muda. Separar a partir da próxima ocorrência, ou da data escolhida, não altera aulas anteriores.
2. **Aluno.** Com três sessões independentes, cada aluno vê o horário oficial da turma e curso da sua própria matrícula. Só o tempo comum recebe «Aula conjunta». Tempos e sala coincidem, sem criar um curso combinado, sem mostrar matrículas de terceiros e sem revelar horários arquivados ou rascunhos. Testar a âncora e os membros.
3. **Professor.** A agenda tem uma entrada por ocorrência física, não uma por turma. A partir dela, a chamada mostra os alunos uma só vez, por turma de origem. A presença fica na matrícula e na ocorrência certas. Dois tempos da mesma disciplina e dia não se sobrescrevem; alunos transferidos ou com vínculo não confirmado não são inferidos pelo horário. Um erro em qualquer turma aborta toda a gravação. Repetir a confirmação não duplica faltas nem notificações. A chamada normal continua a funcionar.
4. **Publicação controlada.** Confirmar separação agendada sem sessão aberta, preservação de rascunhos e arquivos, permissões por perfil e isolamento entre escolas. Testar com dados sintéticos e perfis reais de homologação, sem pedir ao cliente para usar a primeira versão como teste.

A agenda agrupada e a chamada agrupada são critérios distintos. Teste da prévia, existência de candidatos SQL ou CI parcial não aprovam o piloto.
