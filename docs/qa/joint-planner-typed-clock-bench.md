# Aula conjunta: tempo ocupado pelo planeador

A #784 preserva os tempos previamente descritos. Este incremento só muda a representação interna dos tempos escolhidos na busca limitada a 3 grupos × 24 opções. Mantém a ordenação, os movimentos, o digest, a autorização, os dois locks, a transacção e o publicador existentes. Não adiciona índices, chamadas, serviços ou dependências.

## Ensaio PG17 descartável

Com 444 linhas de aulas publicadas (24 quadros sintéticos adicionais), um caso com três grupos deslocados e quatro movimentos. Cada amostra confirmou três aulas e foi revertida. Foram sete pares alternados no mesmo banco, descartando o primeiro para aquecimento. O timestamp do lock foi colocado na cópia de teste da RPC imediatamente após obter ambos os locks; a medida termina quando a gravação e a publicação canónica retornam, antes do rollback. A optimização não introduz instrumentação na implementação de produção.

| Medição, milissegundos | Antes | Depois |
| --- | --- | --- |
| Prévia (mediana) | 263,2 | 256,1 |
| Ambos os locks até à conclusão da publicação (mediana) | 545,2 | 519,2 |

A prévia completa, incluindo o digest, foi idêntica em todos os pares. A amostra é curta e houve variação entre iterações, incluindo uma prévia nova mais lenta. Isto mede a redução modesta neste cenário, não a latência do Zinga nem o tempo de espera numa requisição do portal.

A suite regressiva cobre sobreposição e adjacência com microssegundos, aulas à meia-noite em dias diferentes, paridade exacta de movimentos, confirmação e preservação de rascunho/arquivo. Em duas ligações autenticadas, uma publicação independente em andamento recusa a confirmação; após o commit a prévia permanece válida. Quando a outra turma ocupa o destino com o docente deslocado, a prévia anterior expira sem publicação parcial.

## Fora do incremento

Não mudar o âmbito dos locks: partilham-nos os escritores de atribuição, publicação, quadros, tempos, carga, currículo e os seus guardas. O publicador e as verificações CAS continuam a proteger o âmbito. O leitor completo do editor é chamado só para revisões/versões em mais de uma etapa, mas uma versão leve exige demonstrar paridade de permissão, integridade e condições de indisponibilidade antes de substituir o leitor instalado. Nada foi aplicado em homologação alojada ou produção.
