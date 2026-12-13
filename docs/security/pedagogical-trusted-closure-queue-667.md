# Escritor confiável da fila académica — PR #667

## Desenho implementado

- Uma fila existente e um único orquestrador canónico. A reserva autenticada
  deriva actor de auth.uid(), confirma academic.close, ano activo, escola e
  escopo escolar integral, e fixa a lista autoritativa de turmas. A chave
  existente é por escola/ano/período; não aceita fechos parciais neste novo
  percurso. Matrículas sem turma reconciliada bloqueiam a reserva.
- O marker queue_authority é protegido contra DML directo, mesmo por um
  administrador legado. Não se instala o diff histórico e662. A reserva e
  recuperação auditam atomicamente com a escrita.
- Inngest revalida a sessão/competência e lê o job pelo cliente autenticado,
  não confia em parâmetros académicos do evento. CAS do worker evita execução
  concorrente; o escritor service-only protege metadados e auditoria. Nenhuma
  service role em rota humana, nenhuma RPC de negócio com o cliente de máquina.
- Estados/etapas seguem a sequência do tipo de fecho, com evidência de etapa
  anterior; o trimestre requer auditoria do escritor canónico para cada
  turma depois da reserva/claim. O anual requer que todo o âmbito das
  matrículas conste do resultado, ano de origem desactivado, sucessor activo
  e auditoria de cutover. Não considerar a auditoria isoladamente prova
  suficiente; o executor confiável e os escritores canónicos são obrigatórios.
- Sem excepções críticas, override de reabertura ou modo síncrono neste novo
  percurso; a UI canónica já usa fila assíncrona. O legado mantém os seus
  contratos. Redelivery da reserva pendente mantém o mesmo run_id.
- Uma etapa STARTED é suficiente para impedir replay após falha parcial.
  Uma queda abrupta após claim pode requerer reconciliação operacional;
  não há recuperação automática de resultados mutantes incertos.
- Nenhuma alteração de políticas RLS executada neste incremento. O diff
  de leitura f667 é proposta separada, não instalada. Não remover o
  bloqueio do perfil até homologação anual/JWT e restante matriz de acesso.

## Evidência e limites

PG17 descartável exercita reserva escolar, recusa de outro tenant/polo,
idempotência, exclusão de jobs concorrentes (sequencial), isolamento do
escritor de máquina e falsificação por admin, sequência de etapas e
transição terminal. O trimestre executa o corpo canónico e exige evidência
de todas as turmas. Anual: reserva, transições e recusa de replay; não é
execução integral de GradeEngine/histórico/virada real. As fixtures
contêm doubles de sessão, polo, frequência e calendário.
Testes dirigidos TS incluem separação do cliente académico e metadados.
Adicionar teste de concorrência real, revogação entre etapas, cadeia anual
real, falhas do preflight, JWT GoTrue/PostgREST e UI autenticada antes de
promoção. Sem custos novos ou infra nova; o fluxo exige no máximo uma
reserva RPC e utiliza o worker existente. Medição de latência pendente.

## Instalação

Somente candidato incremental, depois de catálogo e homologação:
pedagogical_closure_queue_write_fence.sql → pedagogical_closure_trusted_queue.sql
→ políticas de leitura aprovadas f667 → restantes dependências.
Não aplicar e662. O perfil integral mantém o bloqueio explícito.
Nenhum ambiente alojado foi alterado.
