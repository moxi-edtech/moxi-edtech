# Organização de turmas — gate de histórico (27/12/2026)

## Evidência e decisão
- Produção (leitura): Zinga 935 matrículas activas, 917 com notas; Curtume 562, 186 com notas; escola KLASSE 17, 11 com notas. Não houve registos nas três fontes de frequência consultadas para estas matrículas. Não confundir ausência de registos com suporte a frequência.
- A #948 original protegia notas, mas o bloqueio tornava a operação de turma pouco útil no piloto.
- A extensão reaproveita o escritor de reconciliação #946 com contexto privado de transação da #948; o modo original de mudança de curso continua a usar o plano de três argumentos. Sem alterar políticas RLS, sem alterar valores de notas, sem duplicar o escritor.
- Mesmo curso e classe: só equivalência exacta de avaliação (disciplina, matriz publicada, componente, trimestre, peso, escala, snapshot). Preservar originais no arquivo; manter os IDs e valores das notas; revalidar mini-pautas pela função canónica; bloquear concorrência e revisão obsoleta. A API não recebe valores financeiros.
- O candidato de extensão depende da instalação das duas bases (#946 e #948); preflight de hashes obrigatório. Sem migração persistente ou ativação neste trabalho.

## QA executado
Homologação, escola sintética Alfa, duas turmas #840 CEJ vazias e notas sintéticas: DDL e fixtures somente dentro de BEGIN/ROLLBACK. A homologação não possuía #946 instalada: as definições exactas lidas de produção e a tabela de arquivo foram instaladas somente na transação. Resultado `SAME_CLASS_NOTES_QA_OK`:
- Prévia com oito notas equivalentes;
- Recusa sem confirmação;
- Recusa de revisão obsoleta;
- Recusa da chamada directa de mudança de curso para mesma classe;
- Transferência real autenticada como DP;
- Oito notas no destino, mesmo ID, valor e outros campos (excepto referência da avaliação e metadados de atualização), arquivo com oito originais.
- O escritor verifica também a paridade das obrigações financeiras no fim da transação.
- Ainda não se validou a revalidação de mini-pautas já concluídas no cenário de mesma classe, nem end-to-end via navegador.

Reprodução: `node scripts/qa/pedagogical-class-organization-notes.mjs --parity-sql=/path/to/reviewed-946-live-defs.sql` gera SQL de rollback para homologação, com #948 ainda não instalada. Confirmar escola sintética e ausência de dados antes de executar.

## Bloqueadores de encerramento (P0)
1. Transferência com frequência/exames/outras evidências: modelar vigência da matrícula e preservar evento por turma e data; reconciliar leitores de histórico e totais. Não mover as presenças históricas artificialmente.
2. Lote com notas: prévia por aluno, locks determinísticos, atomicidade integral, revalidação de conclusões uma vez por turma/período; homologar turma inteira com volume real e testar reverter todos em caso de falha.
3. Retificação de classe com histórico: distinguir correção administrativa de progressão; historicizar as evidências sem transferir notas automaticamente entre classes; simular financeiro e demonstrar paridade.
4. Títulos protegidos/pagos e pautas oficiais: preservar artefactos emitidos e obrigações, não cancelar nem alterar por conveniência; estabelecer fluxo de revisão. A extensão continua a bloquear estes casos.
5. Destino sem avaliações equivalentes: resolver materialização canónica da avaliação (não fabricar equivalência); testar indisponibilidade e concorrência.
6. QA autenticado de interface, três perfis, evidências antes/depois dos leitores (ficha, lista, pauta, portal docente/aluno), isolamento entre escolas, carga e CI do HEAD.
Não fechar #948 nem ativar em produção como se os seis critérios tivessem passado.
