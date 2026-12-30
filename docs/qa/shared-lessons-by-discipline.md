# Aulas partilhadas por disciplina

## O que existe

Em Turmas → Horário → Ferramentas → Planear aula conjunta, a Direcção compara turmas do mesmo ano sem sair do quadro. A leitura usa o mesmo contrato de horário de cada turma e cruza pelo ID da disciplina nos currículos publicados; nomes são só rótulos.

O candidato SQL `pedagogical_shared_lesson_write_v1.sql` (não aplicado; exige o corte coordenado da #778) guarda o grupo real: uma disciplina, um professor, uma sala, uma turma âncora e N turmas membros (3 ou mais incluído), com ocorrências recorrentes — cada ocorrência tem um tempo por turma membro. A âncora mantém `quadro_horarios.aula_conjunta_turma_id` a NULL e as outras turmas apontam para a âncora; é essa coluna que a agenda do professor lê, por isso grupo e coluna têm de reconciliar sempre. Uma turma só pode estar num grupo activo por escola/ano/disciplina.

Toda a alteração publica versões novas pelo publicador canónico, na mesma transacção para todos os quadros afectados. Versões arquivadas nunca são reescritas: o que já foi leccionado fica como estava.

## Acções do escritor

`pedagogical_shared_lesson_write_v1` recebe escola, ano, turma primária, turma secundária, as duas revisões, disciplina, tempos e acção, mais os parâmetros opcionais `p_group`, `p_effective_from`, `p_teacher`, `p_room` e `p_revisions`.

- **Juntar (`join`)**: a primária é a âncora de um grupo novo ou um membro do grupo que a secundária vai integrar (`p_group` nomeia o grupo; omitido, é inferido da primária). Os tempos emparelham o tempo do membro primário com o tempo da turma que entra, um par por ocorrência; `secondary_from_slot_id` diz onde a aula da turma que entra está hoje quando precisa de mudar. Só o quadro da turma que entra é republicado, já ligado à âncora.
- **Separar (`separate`)**: a secundária sai do grupo; a primária fica e passa a âncora se quem sai era a âncora e restam pelo menos duas turmas. Tempos vazios pedem destinos automáticos (mesmo turno e duração, o mais próximo possível, livres para turma, professor e sala; nunca se movem aulas alheias). Com tempos explícitos, cada par mapeia o tempo do membro primário para o destino da turma que sai. Se restar uma turma, o grupo dissolve-se e a ligação é limpa no quadro dela.
- **Editar (`edit`)**: a primária é a âncora. `p_teacher`/`p_room` a NULL mantêm os valores; os tempos emparelham o tempo actual da âncora com o novo tempo para cada ocorrência que muda de hora (vazio = sem mudança de hora). `p_revisions` traz a revisão de cada turma membro e protege todos os quadros. Professor, sala e hora propagam para todos os membros na mesma transacção, sem separar o grupo. A troca usa o escritor canónico de disciplina de cada turma. Como o docente da disciplina é comum a todos os seus tempos naquela turma, a troca também actualiza os tempos não partilhados da mesma disciplina que ainda tenham o docente anterior, sem os mover.

O recibo devolve grupo, acção, vigência, âncora, professor, sala, a lista de membros (turma, âncora ou não, revisão e versão oficial de cada uma, separação pendente quando exista), as revisões/versões primária e secundária, `effective_from` e `separation_pending`. A leitura (`pedagogical_shared_lesson_read_v1`) devolve o grupo activo da primária (ou da secundária) com membros, tempos por ocorrência e os campos primário/secundário de compatibilidade. Como a leitura aplica separações vencidas, é volátil: chamar por POST, não como GET só-leitura.

Pré-requisitos, em linguagem simples para a interface: os quadros de todas as turmas envolvidas têm de estar publicados e sem rascunhos por publicar; a disciplina tem de estar no currículo publicado de cada turma com o mesmo professor; destinos têm de estar livres para a turma, o professor e a sala. Uma separação pendente de cada vez por grupo: juntar, editar ou separar outra turma espera que ela seja aplicada.

## Separar a partir de uma data

`p_effective_from` a NULL separa já. Uma data futura só agenda: a turma continua membro de pleno direito, os quadros não mudam, os destinos ficam reservados e o recibo vem com `separation_pending`. Datas no passado (mais de um minuto) são recusadas; datas para lá do fim do ano lectivo — quando a schema o expõe — ou de um ano também.

Na data, `internal.apply_due_shared_lesson_separations()` publica a separação: quadro da turma que sai no destino sem ligação, promoção da nova âncora ou dissolução se restar uma turma, `valid_until` na data efectiva mesmo que a aplicação atrase. Corre por pg_cron a cada minuto quando o cron existe (job `klasse-shared-lesson-separations`) e também de forma preguiçosa no início da leitura e da escrita, depois da autorização; há ainda `pedagogical_shared_lesson_apply_due_v1` para disparo autenticado no âmbito da escola. Cada separação é a sua subtransacção: se falhar (rascunho entretanto criado, destino ocupado entretanto, publicador a recusar o contexto do cron), fica pendente com o erro registado e não bloqueia as outras nem quem lê. Antes de aplicar, destinos e quadros são revalidados.

Atenção na homologação: verificar que o job existe e dispara (`SELECT jobname, schedule, active FROM cron.job WHERE jobname='klasse-shared-lesson-separations'`) e se o leitor/publicador canónicos aceitam o contexto sem sessão do cron. Se não aceitarem, a separação aplica na próxima leitura/escrita autenticada e `separation_error` regista a tentativa do cron — comportamento correcto, mas mais tardio do que a data escolhida.

## Protecção dos quadros publicados

Uma guarda diferida reconcilia, no commit, cada grupo activo com os quadros publicados: cada ocorrência presente em cada membro com disciplina, professor e sala do grupo, âncora sem ligação, restantes a apontar para a âncora, horas iguais e nenhuma ligação conjunta extra — de um membro ou de uma turma de fora — para a disciplina. Republicar um quadro fora do escritor que desligue ou altere a aula conjunta falha a transacção inteira com `SHARED_LESSON_OFFICIAL_DETACHED` (PT409). Ao editar ou promover outra âncora, são arquivadas na mesma transacção as versões de saída previamente conferidas; depois o publicador canónico valida e publica a âncora e os restantes quadros. Nenhuma sessão externa vê o estado intermédio. Todos os choques com aulas de fora e entre versões finais continuam protegidos. Um erro recua o grupo inteiro.

Concorrência: um lock consultivo por escola serializa escritas de aulas partilhadas e de atribuição de professores; quem não o obtém recebe `SHARED_LESSON_RETRY` (40001) e repete com revisões frescas. Depois vêm locks das turmas e a verificação de revisão de cada quadro. O assert cobre revisões desactualizadas e rejeições; o ensaio CI `pedagogical_shared_lesson_concurrent.py` exercita duas sessões independentes a criar o mesmo grupo, sem grupo concorrente. A disputa entre `edit` e `separate` não é coberta por esse ensaio.

## Erros que a interface distingue

| Código | Significado |
| --- | --- |
| `SHARED_LESSON_FORBIDDEN` (42501) | Sem permissão para estas turmas |
| `SHARED_LESSON_STALE` / `SHARED_LESSON_RETRY` (40001) | Um quadro mudou ou está a ser editado; actualizar e repetir |
| `SHARED_LESSON_NEEDS_PUBLISHED_BOARDS` | Quadros por publicar ou com rascunho |
| `SHARED_LESSON_OFFERING_OR_TEACHER_CHANGED` | Disciplina ou professor já não batem com o grupo |
| `SHARED_LESSON_GROUP_EXISTS` | A turma já está noutro grupo desta disciplina |
| `SHARED_LESSON_ANCHOR_ALREADY_SHARED` | Ligação antiga na coluna, de turma fora do grupo, por resolver primeiro |
| `SHARED_LESSON_NO_FREE_SLOT` | Sem tempo livre para separar automaticamente |
| `SHARED_LESSON_DESTINATION_BUSY` | Destino ocupado para turma, professor ou sala |
| `SHARED_LESSON_TIME_MISMATCH` | Tempos com horas ou duração diferentes |
| `SHARED_LESSON_EFFECTIVE_IN_PAST` / `SHARED_LESSON_EFFECTIVE_TOO_FAR` | Data efectiva inválida |
| `SHARED_LESSON_SEPARATION_PENDING` | Já há uma separação agendada neste grupo |
| `SHARED_LESSON_GROUP_STALE` | O grupo mudou desde a leitura |
| `SHARED_LESSON_OFFICIAL_DETACHED` | Republicação directa tentou desligar a aula conjunta |

## Por verificar na homologação

- Sessões autenticadas reais (Direcção e Director Pedagógico) a juntar a terceira turma, editar e separar com data, incluindo o que cada papel vê no menu.
- No PostgreSQL 17 descartável, o percurso autenticado como admin_escola passou: terceira turma, carga deduplicada, edição de sala/tempo/professor, recusa e rollback de um destino ocupado, separação com data aplicada no acesso autenticado, reentrada, nova âncora e dissolução. O teste não certifica execução do cron sem sessão.
- pg_cron presente e a disparar, como acima; sem cron, confirmar que a aplicação preguiçosa chega para as escolas.
- Lotação da sala ao editar para uma sala menor: o escritor valida existência e conflitos de hora, não capacidade face ao total de alunos do grupo.
- Reentrar num grupo de onde a turma já saiu reactiva a linha de membro; o episódio anterior fica nas versões arquivadas dos quadros, não numa segunda linha.
- A agenda agrupa os membros na mesma aula quando todos apontam para uma única âncora publicada na mesma hora, sem perder as referências por turma. A [chamada conjunta](shared-lesson-pilot-acceptance.md) guarda presenças por ocorrência e matrícula de origem; a agenda agrupada, por si só, não grava presenças. O percurso autenticado completo continua a ser critério de homologação.
