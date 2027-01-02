# Entrega isolada — transferência individual com mensalidade parcialmente paga

**Escopo:** a transferência individual de turma dentro do mesmo curso, classe, escola e ano lectivo mediante confirmação da prévia existente, preservando as notas equivalentes conforme o contrato já instalado #948 e os títulos pagos/parcialmente pagos **sem os reprecificar**. Não é uma alteração de classe, curso, progressão, transferência colectiva protegida ou reconstituição histórica de frequência/exames. Não é necessário instalar nenhum dos incrementos de continuidade histórica da #957.

## Estado e pré-condições de produção

Branch derivada de `201c78b99f17dcc64c2287bf6fa1e80f7b7e602a` da main. Apenas dois candidatos SQL, testes descartáveis e documentação. A consulta read-only às definições de produção em 28/12 confirmou:

- `internal.sync_matricula_financeiro_turma_v1`: `6506c023c42924f63db441ef2e1de7e0` e trigger `c95644f87ad307634ac92866c3436d8d`.
- `internal.course_transfer_plan_v1(...,boolean)`: `455f395b32973dfe4b99698ef43ed7c6`.
- `public.reconcile_course_transfer_v1`: `37e0a3d6ed1404cc2e485e475abe77ed`.
- `klasse_private.class_organization_preview_plan_v1`: `5b6de67aa4035d97e6ac305fa0d7bee2`.
- `public.klasse_class_organization_apply_v1`: `5010bd2faeff21b00d339d8124c33ec8`.
- `public.klasse_class_organization_ready_v1`: `75ae033c8501b36b776f97803fe48db8`.

Os candidatos exigem os fingerprints e ACLs exactos, além do trigger financeiro canónico. Divergência interrompe a aplicação antes de alterar o contrato. Esta proposta não instala migrações históricas, não activa automaticamente escolas, não abre RLS nem tabela financeira privada.

## Ordem única de instalação (só com autorização própria)

1. Confirmar baseline instalado, schema das relações financeiras/fiscais, e backup reversível das definições exactas. Verificar que não existe a coluna da nova flag nem os objetos candidatos (não repetir aplicação). Capturar os valores das flags de organização existentes.
2. Aplicar **apenas** `supabase/ops/candidates/academic_transfer_protected_finance_proof_v1.sql`. A coluna `academic_protected_title_transfer_enabled` tem valor por omissão **false** e o script verifica que todas estão desactivadas. O trigger, quando desactivado, executa o contrato anterior. A prova privada guarda exclusivamente hashes dos títulos e artefactos vinculados, IDs e hold canónico, não payload fiscal.
3. Aplicar **apenas** `supabase/ops/candidates/academic_transfer_protected_finance_operation_v1.sql`. Preflight exige prova instalada e flag inactiva; preserva os contratos anteriores para batch, mudança de curso/classe e escolas sem autorização. O percurso individual existente passa a obter revisão financeira exacta quando a flag está activa, sem botão novo. O candidate de prova e o de operação verificam que os patches cirúrgicos podem ser invertidos para o texto exacto anterior.
4. Comparar definições/ACL/RLS antes/depois, confirmar zero flags activas e testar regressão com a flag desactivada. Não aplicar outros candidatos da #957 (afiliação temporal, frequência, RAA, exames, retificação de classe). Não repetir esta dupla por outra PR; se #957 avançar, reconciliar estes dois ficheiros e evidências para evitar duplicação.
5. Só em homologação e escola de teste permanente, activar a flag exclusiva daquela escola com autorização. Produção continua inactiva. A forma de activação deve ser revertível e auditada; desligar flag não remove títulos, holds ou prova já gravados.

## Quando a operação é elegível

- Mesma escola/ano, mesmo curso e classe, matrícula activa, turma destino activa e permitida, vagas, equivalências e confirmação da prévia #948 válidas. A operação é individual.
- Título `pago_parcial` na turma de origem, saldo parcialmente liquidado positivo abaixo de valor previsto; aplicações canónicas liquidadas (status settled, settlement timestamp, natureza aplicação, sem reversão) totalizam exactamente o valor pago. Sem hold anterior, referência/ pagamento/intenção activo ou outro título aberto protegido ambíguo.
- Os documentos fiscais têm ligação escola/empresa comprovada. Os pagamentos, alocações, recibos, documentos fiscais, linhas, eventos e referências/intents ligados preservam hashes completos. Qualquer divergência, documento em falta ou concorrência no checkout aborta atomicamente.
- A prévia apresenta aviso de mensalidades parcialmente pagas intactas e revisão registada. A confirmação incorpora o fingerprint financeiro juntamente com a revisão académica. O writer exige prova do mesmo tx/actor/escola/matrícula/origem/destino, hold(s) canónico(s), zero ajuste financeiro, títulos pagos/partiais integrais e nenhum outro título aberto preso na origem. Notas equivalentes continuam com os mesmos IDs/valores e avaliações canónicas de destino conforme #948; não inventar disciplina equivalente.

## Evidência a exigir antes de permitir uso real

A suite descartável PG17 instala os dois candidatos completos contra a fixture original #948 (sem carregar afiliação temporal, frequência, exames ou revisão diferente-classe). Substitui apenas o trigger financeiro simulado da fixture pelo texto de produção capturado; executa a operação de prévia e confirmação autenticadas e a sincronização real, além de regressão de 62 alunos/1.116 notas, prova financeira e corrida com o exacto advisory key de checkout. A suite de browser assinada pré-existente comprova o percurso #948 anterior; o novo caso parcial necessita ainda de **browser autenticado específico em homologação**, não inferir certificado de CI.

Homologação obrigatória, apenas escolas/contas sintéticas e sem replay:

| Teste | Prova requisitada |
|---|---|
| Flag false | Prévia de aluno com parcial continua bloqueada e mesmas transferências anteriores funcionam. Sem novas provas/holds inesperados. |
| Quatro perfis | Director Geral (incluindo admin_financeiro no portal operações), Director Pedagógico, Secretaria e Direcção/administrador, cada qual através do percurso UI autorizado existente. Conferir sessão viva, escola/pólo e isolamento entre escolas; professor/aluno e portal financeiro puro recusados. |
| Pagamento parcial + pago + título limpo | Prévia exibe aviso de preservação, confirma só com revisão explícita, muda apenas vínculo académico/nota equivalente e título limpo conforme sincronização; título pago e parcial completos byte/fingerprint iguais, recibo e artefactos fiscais iguais, hold exacto criado na origem→destino, prova privada correspondente e logs sem repricing. |
| Negativas | Estado desconhecido/valor pago divergente, reversão/hold anterior, destino incompatível, ausência de equivalência, período fechado, turma cheia, batch e mudança de classe continuam bloqueados; referência activa após prévia, revisão desactualizada e checkout concorrente abortam sem alteração; um retry legítimo após liberação preserva título. |
| Reposição | Guardar inventário de fixture antes; reverter apenas via operação de teste autorizada e conciliação canónica do hold, nunca apagar prova ou contornar finance guard. Confirmar IDs e valores, sem novos dados órfãos; desligar flag sintética no fim. |

Não prometer suporte para exames, frequência histórica, retificação de classe com notas, equivalências entre classes, títulos com condição especial, saldo divergente ou transferências colectivas protegidas: dependem de outras provas/regras. A revisão de classe na #957 continua privada/independente e não aplica uma mudança. A activação de escola real e publicação/merge exigem autorização separada após homologação. Em caso de problema, desligar flag; preservar holds e evidências. Se for necessário reverter código SQL, repor as três definições anteriores exactas (trigger sync, preview plan, writer reconcile) com rollback revisto; não apagar as provas financeiras já registadas.
