# Piloto: horário e chamada de aulas conjuntas

Base: #779 reconciliada com os contratos de horário e atribuição que já estão na main. Nenhum SQL deste piloto deve ser aplicado até a cadeia de instalação ser verificada em homologação.

## Aceitação

1. **Direcção e Direcção Pedagógica.** A partir de uma aula do quadro, juntar uma turma e depois adicionar uma terceira. O contexto é a disciplina e o tempo clicado; a confirmação mostra o professor, a sala, as turmas e o efeito no horário. Mudar de turma ou perder a autorização invalida a proposta antiga. Depois de confirmar, os quadros reflectem a operação sem recarregar manualmente. Se uma publicação não puder ser concluída, nenhum quadro muda. Separar a partir da próxima ocorrência, ou da data escolhida, não altera aulas anteriores.
2. **Aluno.** Com três sessões independentes, cada aluno vê o horário oficial da turma e curso da sua própria matrícula. Só o tempo comum recebe «Aula conjunta». Tempos e sala coincidem, sem criar um curso combinado, sem mostrar matrículas de terceiros e sem revelar horários arquivados ou rascunhos. Testar a âncora e os membros.
3. **Professor.** A agenda tem uma entrada por ocorrência física, não uma por turma. A partir dela, a chamada mostra os alunos uma só vez, por turma de origem. A presença fica na matrícula e na ocorrência certas. Dois tempos da mesma disciplina e dia não se sobrescrevem; alunos transferidos ou com vínculo não confirmado não são inferidos pelo horário. Se algumas turmas já fecharam a chamada, ficam em consulta. A gravação é atómica para todas as restantes: uma mudança no conjunto aberto ou na lista de alunos obriga a rever antes de guardar. Um erro recua o lote inteiro. Repetir a confirmação não duplica faltas nem notificações. A chamada normal continua a funcionar.
4. **Publicação controlada.** Confirmar separação agendada sem sessão aberta, preservação de rascunhos e arquivos, permissões por perfil e isolamento entre escolas. Testar com dados sintéticos e perfis reais de homologação, sem pedir ao cliente para usar a primeira versão como teste.

A agenda agrupada e a chamada agrupada são critérios distintos. Teste da prévia, existência de candidatos SQL ou CI parcial não aprovam o piloto.

## Prévia da separação

- Escolher uma ocorrência futura no quadro, apresentada em hora de Luanda. O leitor reutiliza o alocador canónico e não grava nem aplica separações vencidas.
- Mostrar o destino de cada tempo, a primeira ocorrência no novo horário, as turmas que ficam juntas ou se o grupo termina. As contagens vêm de matrículas activas e curricularmente elegíveis, no âmbito da turma e do ano lectivo. São informativas: não distinguem cursos dentro de uma turma nem validam lotação.
- A prévia não reserva tempos. A confirmação envia os destinos vistos e as revisões de todas as turmas para o escritor existente. Se o destino, o quadro ou o acesso mudar, o plano é recusado; a interface descarta a prévia anterior, busca destinos novos e exige outra confirmação, sem repetir a escrita. Ao executar uma separação agendada, revalidar novamente; a data escolhida não garante que um destino permaneça disponível.
- Fora desta entrega: escolha manual do destino quando não há tempo livre, contagens no fluxo de juntar e benchmark de prévia em quadro de escala real. Ensaio do contrato em PostgreSQL 17 com três turmas: 12 leituras, mediana 4,96 ms de banco (dados sintéticos); não é medição HTTP nem do cenário de 444 aulas.

## Dependências e evidência desta entrega

1. Reconciliar os candidatos com o catálogo exacto de homologação. Aplicar apenas incrementos, sem replay: escritor de grupos da #779; leitor da prévia de separação; correcção do UUID de presença da #776 se o default ainda não existir; identidade privada da ocorrência; escritor transaccional; captura/consulta da agenda; projecção do horário do aluno. Verificar a existência do contrato curricular canónico exigido pelo leitor do aluno. A #776 não é aplicada por esta PR.
2. As rotas novas usam a sessão normal e as permissões canónicas de cada turma. A agenda só oferece a chamada em grupo quando recebe prova do conjunto exacto de turmas/tempos. Ligações antigas mantêm «Chamada por turma» explícita; não são promovidas a grupo por semelhança de horário.
3. A captura nova só é admitida para o dia actual em Angola e a partir do início da aula publicada. Depois, a Chamada permite consultar as ocorrências previamente capturadas por data e recuperar uma delas. Não gera ocorrências históricas a partir do horário actual. As turmas e matrículas de origem mantêm-se; a autorização actual e o fecho de cada turma continuam a ser respeitados.
4. Ensaios locais: Chromium com dados sintéticos para célula, aluno e formulário do professor; PostgreSQL 17 para captura, autorização, dois tempos no mesmo dia, três turmas, turma sem alunos, preservação da chamada normal, repetição sem duplicar e reversão integral quando uma turma falha. Ainda não é homologação autenticada ponta a ponta do portal nem confirmação do agendamento autónomo.
