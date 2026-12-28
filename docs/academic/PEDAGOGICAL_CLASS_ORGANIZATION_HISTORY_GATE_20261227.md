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

## Extensão: lote com notas e títulos liquidados (28/12)

- Prévia de todos os membros com revisão agregada; detalhe das revisões é privado. Locks de turmas, matrículas, avaliações, títulos e conclusões tomados antes de confirmar. O escritor canónico executa os membros num único RPC, não em pedidos separados; qualquer recusa reverte todos.
- Revalidação de conclusões uma vez, depois da última transferência. Notas no mesmo curso/classe actualizadas em conjunto por matrícula; verificação de IDs/valores e archive permanece obrigatória. A chamada directa de replay da organização não devolve informação financeira.
- Títulos com status pago/isento/cancelado mantêm toda a linha original (incluindo turma histórica); pendentes não podem mudar o preço/tabela no mesmo curso/classe. Obrigações abertas protegidas ou parcialmente pagas continuam bloqueadas. Teste de título sintético pago preservou a linha inteira e as oito notas, com rollback.
- QA de 8 alunos/64 notas: 1,422 s, 4 mini-pautas de destino revalidadas para 9 alunos; falha sintética no segundo aluno reverteu o primeiro e todos os restantes.
- QA de 40 alunos/320 notas: 6,575 s antes da optimização, 5,221 s depois.
- QA de 62 alunos/1116 notas (maior turma activa observada em produção: 62; maior volume de notas observado: 1100): 10,450 s, nove mini-pautas do destino para 63 alunos, nove conclusões da origem removidas do conjunto actual, todos os IDs/valores preservados. Recusa injectada no segundo aluno provou atomicidade. Nenhum efeito persistente.
- Authenticator/authenticated têm statement_timeout=8s. Excepção candidata exclusiva ao RPC de execução: 25s, lock_timeout 3s, limite de 80 alunos/1600 notas para revisão assistida. Não houve alteração de timeout global. Precisa prova HTTP PostgREST/Cloudflare com a configuração instalada; SQL rollback não comprova comportamento do gateway.
- Reproduzir com `scripts/qa/pedagogical-class-organization-batch-notes.mjs` e `scripts/qa/pedagogical-class-organization-paid-notes.mjs`. Homologação utiliza definições instaladas em produção de #946 e pauta_components_v2 somente durante a transação de teste.

## Bloqueadores de encerramento (P0)
1. Transferência com frequência/exames/outras evidências: modelar vigência da matrícula e preservar evento por turma e data; reconciliar leitores de histórico e totais. Não mover as presenças históricas artificialmente.
2. Lote com notas: prova SQL de volume real e atomicidade concluída; falta HTTP/browser e concorrência real em duas sessões.
3. Retificação de classe com histórico: distinguir correção administrativa de progressão; historicizar as evidências sem transferir notas automaticamente entre classes; simular financeiro e demonstrar paridade.
4. Títulos liquidados simples: provados por SQL; títulos abertos protegidos, pagamentos em processamento, frequência e pautas oficiais continuam bloqueados. Preservar artefactos emitidos, sem cancelar ou alterar por conveniência.
5. Destino sem avaliações equivalentes: resolver materialização canónica da avaliação (não fabricar equivalência); testar indisponibilidade e concorrência.
6. QA autenticado de interface, três perfis, evidências antes/depois dos leitores (ficha, lista, pauta, portal docente/aluno), isolamento entre escolas, carga e CI do HEAD.
Não fechar #948 nem ativar em produção como se os seis critérios tivessem passado.

## Reconciliação com #952 e paridade operacional (28/12)
- Reconciliado com main que contém #952. O snapshot oficial parcial continua imóvel, mas a existência de qualquer item de lote (inclusive falhado) ainda bloqueia o plano de transferência: é necessário distinguir processamento activo, artefacto definitivo e histórico parcial atestado. Não apagar artefactos nem reabrir pautas sem o contrato oficial.
- A autoridade de organização tornou-se específica para os perfis operacionais certificados: DP mantém as duas capacidades, Diretor mantém classes.edit, DG operacional e Secretaria usam sua associação exacta e portal. Sessão, tenant, flag, aluno/pólo/ano, CAS e nonce mantidos. A Secretaria só pode entrar no escritor de reconciliação pelo nonce privado da mesma classe; não ganha a operação genérica de mudar curso. Perfil financeiro puro negado.
- Os formulários existentes de transferência individual e colectiva da Secretaria e DG reutilizam a prévia e o writer canónicos quando readiness é verdadeira; correcção de classe/curso legada continua no caminho financeiro existente. A verificação falhada impede trocar inadvertidamente de writer. Perfil Diretor usa a mesma acção no quadro, sem expandir o leitor privado DP.
- Validação local focada: contrato de autorização da API e lista de turma passaram; falta homologar as chamadas e gravações efectivas dos perfis, incluindo confirmação do leitor de conclusões, isolamento e o fluxo de escrita em browser. A suite geral local usando dependências de um checkout antigo teve três erros de resolução de módulo (não se considera verde); o CI deste novo SHA deve comprovar o conjunto.

### Snapshot parcial e transferência
- CI 31/31 verde no head 79127b2e (repetição do cenário de horário sintético).
- A evidência legada original inclui qualquer lote (até falhado), e o novo contrato #952 preserva snapshots parciais em lote terminal. A organização de mesma classe passou a distinguir: documento definitivo ou bytes anteriores, reserva activa, lote em processamento, artefacto desconhecido ou atestação inválida continuam a bloquear; lote falhado sem artefacto ou snapshot trimestral terminal com ledger exacto, checksum e caminho determinístico podem permanecer como histórico, sem reescrita.
- Preservados todos os outros tipos da função de evidência legada; hash exacto dessa função e do lock canónico de pauta em produção e homologação verificados. A mesma classe usa o plano com nonce mesmo quando só há documentos no destino ou na origem, e mesmo sem notas do aluno. Não se modifica a autoridade nem a função de transferência legada.
- O writer de pauta bloqueia a turma com NOWAIT antes de reservar/confirmar; o writer de transferência detém o lock de ambas as turmas antes de reconsultar os bloqueadores. Uma nova fila pode iniciar depois da transferência; não publica a partir de uma reserva concorrente antiga. Ainda falta prova integrada de concorrência e reimpressão do snapshot após transferência.
- Regressão PG17 isolada adicionada ao Class Transfer Disposable DB: executa exactamente o helper candidato sobre dados fictícios; inclui destino definitivo, reserva activa, falha sem PDF, atestação, actor/tenant, checksum e cancelamento inválidos. Não equivale à homologação do writer completo.
