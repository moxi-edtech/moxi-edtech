# Continuidade histórica nas alterações de turma e classe

## Escopo e baseline
A #948 publicada resolve operações académicas de mesma classe/curso com notas equivalentes, lote atómico, rectificação sem evidência académica e turmas vazias, preservando pagamentos e documentos. A autorização de rollout foi limitada ao escopo comprovado. Esta frente não deve remover guardas para obter um sucesso aparente.

Objetivo: permitir as alterações administrativas que são legítimas com histórico, sem inventar equivalências, mudar a turma de origem de uma aula/exame, contabilizar faltas duas vezes ou alterar evidência financeira. Sem replay histórico, sem alterar dados reais em testes, sem alargar RLS.

## Diagnóstico da leitura de frequência
Eventos de frequência persistem `matricula_id`, `data`, `aula_id` com unicidade por escola/matrícula/data/aula. A aula tem `turma_disciplina_id`, data, início/fim previstos e reais, e possível ocorrência partilhada. A oferta identifica a turma real da execução. O resumo de período persiste turma, matrícula, trimestre e contadores. A matrícula hoje só guarda a turma corrente.

Auditoria de produção por leitura: 34 rotinas referem frequência/ocorrências e matrícula/turma. Entre as rotinas activas, estas funções fazem depender a autorização, roster ou denominador de frequência da turma **corrente** da matrícula:

| Contrato | Fingerprint antes da extensão | Dependência |
|---|---|---|
| `internal.shared_attendance_member_v1` | `33b95a42d4177d7b801a11b84377e776` | Roster elegível e escrita por aula na turma actual |
| `klasse_private.pedagogical_attendance_scope` | `7df157ac50c2fe019c52e35bd4343df2` | Escopo histórico do DP derivado da turma actual |
| `klasse_private.school_attendance_coverage_v1` | `2e64e458470df1b0dd28936272445d7f` | Alunos elegíveis por ocorrência e turma actual |
| `public.frequencia_resumo_periodo` | `718a2f3434db66b87b8cc5a393cb180a` | Base e denominadores por turma actual |
| `public.klasse_class_attendance` | `92ddb1e0bda3b281c7d875941f05ded1` | Roster por turma actual, intervalo de dias |
| `public.aluno_emitir_declaracao_frequencia` | `ea59953fc28caee1f74f8f417c582326` | Turma da matrícula actual |
 
As políticas de frequência do DP chamam `pedagogical_attendance_scope` mesmo com `p_turma=NULL`, logo o cenário de mudança entre pólos poderia tanto esconder evidência antiga legítima como expor histórico da origem ao pólo de destino. Não substituir por uma autorização genérica por aluno. Inspeccionar também os leitores e escritores de presença partilhada, fecho de período, progressão, arquivo, declarations e as superfícies de professor/aluno. O resultado de exame tem identificador, oferta original, sessão e componente; não alterar a identidade da oferta para fazer caber na turma nova.

## Contrato proposto para implementação incremental
1. **Fonte única da turma actual:** continuar a usar `matriculas.turma_id`. Registo privado append-only e auditado dos movimentos confirmados, com escola, matrícula, ano, aluno, turma de origem/destino, vigência, actor e revisão. O movimento e o registo são atómicos no writer canónico. Sem backfill/replay de eventos históricos. Para matrícula sem transições registadas, a turma corrente só pode ser inferida nos intervalos sem divergência de eventos; detectar legado inconsistente, não inventar afiliação.
2. **Vigência explícita:** o sistema determina o limite de aulas da origem/destino. Aula com data/hora disponível utiliza a ocorrência efectiva, em África/Luanda; eventos sem hora ou ambíguos no mesmo dia não podem ser reclassificados. O operador deve ver a data efectiva e o que fica intacto na prévia, nunca transferir faltas por nome da disciplina. Datas futuras exigem um contrato claro de efectivação, não actualizar `turma_id` antecipadamente.
3. **Leitores e escritores:** resolver a afiliação na data/ocorrência para o roster e a autorização, usar a aula/oferta gravada para evidência histórica, somar denominadores dentro da vigência de cada turma e desduplicar ocorrências partilhadas. Proteger períodos fechados/artefactos definitivos; manter histórico da origem acessível só aos perfis e pólos autorizados. Não duplicar nem apagar presenças. 
4. **Rectificação entre classes distintas com notas:** não é progressão. O modelo, disciplina e avaliação de outra classe não são automaticamente equivalentes. Reusar arquivo canónico revisto da #946/#948 para distinguir notas a manter e evidência exclusivamente histórica, com prévia explícita e leitores de histórico correctos. Antes de qualquer remoção da vista activa, provar que o registo original completo está preservado, pode ser consultado e não conta automaticamente para a classe destino. Não inventar política curricular.
5. **Pagamentos protegidos:** o trigger financeiro existente cria `mensalidade_transfer_holds` em casos que não podem mudar o título e recusa pagamento/referência em processamento (P1064). Testar uma transferência académica dentro da mesma classe e preço, com título parcialmente liquidado, somente se linha do título, pagamentos, recibos, alocações e artefactos estiverem integralmente intactos; vínculo de revisão financeira canónico e transparente. Nunca reprecificar o título. Pagamento externo activo continua impedindo alteração até conciliar.
6. **Interface:** manter prévia/revisão/confirmação contextual e resultado verificável. O utilizador lê o que precisa preservar e o que fazer quando existe um bloqueio real, sem abrir chamadas ao suporte para um caso resolúvel pelo contrato.

## Gate P0 em homologação, antes de produção
- A → B no mesmo curso/classe com frequência antes da efectivação: mesmos IDs, aula, classe original e status; nova aula só aceita matrícula em B depois da vigência. Uma aula conjunta = uma ocorrência, sem duplicação.
- Comando reverso B → A, duas sessões concorrentes, escola e pólo diferentes, revisão desactualizada e sessão revogada. Sem sobreposição de vigência; qualquer falha reverte afiliação, matrícula, notas, presença, arquivo e financeiro.
- Comparar antes/depois todos leitores afectados: lista nominal e ficha, presença professor, relatório director, frequência trimestral, declaração, histórico e exame. RLS do DP por aula real/afiliação temporal e acesso à turma de origem/destino.
- Rectificação com notas de classe diferente: destino sem falsa nota equivalente; arquivo histórico exacto, contadores e pauta por turma correctos, recusa se período/artefacto definitivo exigir reabertura autorizada.
- Pagamento parcial protegido: exacta linha financeira, alocações/recibo preservados; financeiro em processamento recusado; auditoria de revisão já existente. 
- Dados fictícios apenas, readback de reposição, signed HTTP/browser nos perfis DG/Diretor/DP/Secretaria e negativas; não aumentar timeouts nem afrouxar regras para passar QA.

Ainda não há incremento instalado nem habilitação desta extensão. Primeira implementação deve ser a afiliação temporal em modo inactivo, seguida por leitores e escritores afectados, paridade e testes; não desbloquear o histórico enquanto os consumidores não estiverem reconciliados.
