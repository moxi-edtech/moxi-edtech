# Aulas partilhadas por disciplina

## O que esta primeira fatia faz

Em Turmas → Horário → Ferramentas → Planear aula conjunta, a Direcção compara duas turmas do mesmo ano sem simular conflito nem sair do quadro. Leitura pelo mesmo contrato de horário das duas turmas e intersecção pelo ID da disciplina nos currículos publicados. Os nomes apenas aparecem como rótulos; ofertas, turnos, tempos e revisões continuam separados. A preview não altera horários, não reserva professor ou sala e não promete disponibilidade global. Não há DDL nesta entrega.

O contrato puro de plano recorrente é uma preparação para a etapa de escrita. Recebe snapshots com os IDs das versões curriculares, as duas revisões do horário e limites do ano lectivo. Valida vigência, pares de tempos e preserva os vínculos por turma. O comparador já integrado no quadro não preenche dados ausentes nem chama esse contrato como se a publicação já estivesse pronta.

## Antes de permitir publicar

- O vínculo existente em quadro_horarios.aula_conjunta_turma_id é um par de células. O escritor/publicador actual opera por turma e valida a aula homóloga na outra versão. Duas chamadas declaradas sucessivas não dão publicação atómica.
- O agrupamento deve ser um plano recorrente com vigência, duas (inicialmente) ofertas publicadas identificadas e pares de tempos. A futura escrita tem de usar a estrutura temporal do horário por versão: revisão de ambas as turmas, protectores actuais, conflito global de professor/sala, lotação e alteração a partir da data efectiva. Não modificar tempos globais para publicar uma só turma e não introduzir um segundo escritor de horário.
- Uma publicação faz commit das duas versões ou de nenhuma; uma alteração concorrente não apaga a prévia nem toca no oficial. Separar grupos vira nova versão efectiva, não muda histórico.
- Os consumidores mostram uma aula física ao professor e o tempo uma vez na carga. Presenças ficam nos vínculos de cada turma e avaliações/pautas no currículo do aluno. Sem transferir matrículas, inferir cursos por nome ou alterar certificados. A promoção depende de ensaio com sessões autenticadas isoladas e duas turmas sintéticas de cursos diferentes, incluindo tentativa concorrente, rollback e preservação do publicado.

## Escrita no quadro: primeira versão operacional do backend

O endpoint de aulas partilhadas chama o escritor SQL uma única vez. Recebe as duas revisões e os pares de slots, nunca professor, sala ou nova matrícula. O banco volta a ler o currículo publicado, os horários oficiais e a autoridade do actor. Não se permite publicar mudanças alheias que estejam num rascunho pendente.

Para este primeiro modo, a aula da turma de origem já está publicada e fica intacta. O professor e a sala vêm desse tempo. O grupo e a nova versão da outra turma só entram juntos, na mesma transacção, através do publicador canónico. Ao separar, o horário da turma de origem continua intacto; a outra turma muda para um tempo livre e o grupo anterior fica fechado e conservado. O backend devolve as duas revisões e as duas versões oficiais e tem leitura de confirmação do grupo.

A agenda do professor tem uma projecção nova que devolve uma ocorrência física quando há ligação explícita e compatível entre as duas turmas. Mantém os itens antigos e as referências às duas turmas, para não apagar a informação necessária à chamada. Não confundir esta projecção com lançamento agregado de presenças nem com alteração aos relatórios financeiros de carga.

Ainda fora desta etapa: aplicar numa data futura escolhida pela escola, publicar duas grelhas novas simultaneamente, chamada conjunta com gravação em lote, promover a nova acção no quadro e verificar o fluxo numa sessão alojada. Os candidatos são só para o repositório e o PostgreSQL descartável até à homologação.
