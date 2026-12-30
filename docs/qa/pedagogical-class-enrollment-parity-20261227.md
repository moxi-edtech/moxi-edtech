# Paridade académica: turmas e matrículas — 2026-12-27

Base auditada: main 49b4216241d3094e65d5ad2a3b63a3174dcf6426 (#946). Branch própria; #912 (leitores de turmas arquivadas), #925 (indicadores), #947 (pautas) não são alteradas.

## P0 — lista de alunos no detalhe da turma (delta desta PR)

- `DirectorTeacherAssignmentWorkspace` partilha cartões/tabela da Secretaria, mas o detalhe só montava identidade da turma e acções docentes, sem lista nominal.
- Reutiliza `AlunosListClient` académico (a mesma lista de Alunos do DP), com turma/ano fixos, status de matrícula canónico activo, pesquisa, ordenação, paginação, abertura da ficha e recuperação de erro. Não existe filtro que permita escapar ao contexto na tela; pedidos e links obrigam os mesmos identificadores. Montado só após turma resolvida e autoridade `students.read` + readiness `contract.students` no servidor. Mudança de actor/escola/ano/turma remonta a lista.
- Mantém `GET /api/escolas/[id]/admin/alunos` → `authorizePedagogicalOperation(...students.read...)` → `listAlunos academicOnly` → `klasse_pedagogical_students_page_v1` (projecção privada e escopo de aluno/turma/pólo). Sem chamada à API antiga de Secretaria que lê mensalidades e usa `authorizeTurmasManage`; esse guard rejeita o DP explicitamente.
- Leitura SQL somente: função instalada em homologação e produção contém filtro exacto por status e private reader. Agregado de matrículas nos anos activos: homologação 39 activo/true; produção 1514 activo/true, 23 anulado/false, 1 pendente/false; zero aliases e zero activo/false nesse recorte. O status persistido canónico é `ativo`. Dos 1514 vínculos activos de produção, 1513 referem alunos activos não eliminados logicamente e 1 aluno activo com deleted_at preenchido; o leitor privado exclui este último. Abrir incidente separado de integridade para reconciliar este vínculo, sem restaurar/eliminar dados automaticamente. Se aparecer drift, reconciliar ou estender o contrato privado para aplicar também `matriculas.ativo IS TRUE`; não ocultar via filtragem pós-paginação.
- Carregamento por demanda apenas no detalhe; 30 por pedido, pesquisa com debounce já existente, cancelamento, sem polling, sem Realtime, sem nova infra. Nenhum dado real alterado. Latência da tela não medida.

## P0 — diagnóstico original das escritas (antes da implementação)

| Acção | Diagnóstico e contrato canónico | Trabalho necessário |
|---|---|---|
| Transferir um aluno | `TransferForm` e API Secretaria /matriculas/[matriculaId]/transfer; RPC `transferir_aluno_turma` instalada; guard SQL lista apenas secretaria/admin/admin_escola/staff_admin. A API lê matrícula por RLS antes do writer, DP tem leitor privado separado. | Capacidade específica verificada em sessão viva e escopo de aluno, origem/destino, escola, pólo e ano na transacção; prévia sem financeiro privado; mesma matrícula, motivo/auditoria, capacidade e locks. Reutilizar formulário no dossier. |
| Corrigir classe | `RetificarMatriculaAction`, `TransferForm`, /matriculas/[matriculaId]/rectify-class e RPC `retificar_classe_matricula`. Dossier académico (`CommandCenterStudentDossier`) passa slotMatricula=null. Rectificação ordinária não inclui DP; lê registos académicos e financeiros; #946 acrescentou via separada de reconciliação de mudança de curso. | Retificação não é promoção. Preservar referência/histórico, propinas recebidas e recibos; mudanças de preço só pelo writer financeiro existente com autoridade correspondente; disponibilizar impacto académico sem expor dados privados. Se envolver equivalências, usar o contrato revisto de #946 quando aplicável, não simular uma alteração simples. |
| Transferir turma inteira | `TurmasListClient` contém modal, selecção de destinos e API /secretaria/turmas/[id]/transferir. RPC `transferir_turma_em_lote` instalada em homologação; guard SQL exclui DP; exige mesma escola/ano/curso/classe, estado aberto/activo, capacidade; fecha atomicamente o lote e recusa evidência académica (P1050). | Reutilizar o mesmo modal/serviço e transacção, autorizar origem e destino por pólo e capacidade; prévia quantidade/vagas + confirmação; testar tudo ou nada e concorrência. Com notas/presenças/exames, implementar/reutilizar reconciliação temporal validada antes de permitir. Não iterar chamadas individuais como fallback. |
| Desactivar turma | DELETE /api/escolas/[id]/turmas/[turmaId]/delete arquiva via status_validacao=arquivado; recusa qualquer matrícula vinculada, inclusive histórica; guard genérico exclui DP. | Não apagar registros. Validar regra de contagem/arquivamento dentro de uma transacção serializada com novas matrículas/transferências; impedir vínculo concorrente na turma arquivada. Usar leitores da #912 e conservar arquivo/histórico. Não substituir pela desactivação de toda a turma após transferência sem confirmação. |
| Criar turma a partir de curso | `DirectorClassManagement` já abre `CurriculumConfigurationWorkspace` com criarTurmas=curso. Visibilidade depende de canManageClasses (inclui canAssign, classes.create/edit) + canManage do writer curricular, e escolhas de currículos publicados. | Homologar abertura e criação com DP, verificar se a dependência de teachers.assign é desnecessária para criar/editar separadamente; manter publicação de matriz e ano/pólo, sem criar outro gerador. |

Não ampliar RLS genérica, alias de papel, ou usar service_role como bypass. A decisão de produto é paridade académica; financeiro permanece segregado. Escritas exigem provas do backend e de UI, incluindo ligação ao dossier, e revisão de rollout. A tabela acima é a auditoria inicial. O delta implementado está abaixo; ainda não está publicado.

## Gates de validação

- Teste de regressão acrescentado a `pedagogical-student-list-ui.spec.cjs`: lista académica actual, contexto imutável, links, ausência de opções financeiras e gate de readiness.
- CI integral/SSR e browser autenticado pendentes; checkout directo indisponível no executor. Não declarar PASS de homologação.
- Homologação: comparar IDs/ordem do roster DP com a lista nominal canónica no mesmo tenant/ano; turma vazia, 31+/50+ alunos, pesquisa por nome/número, status anulado, turma de mesmo nome noutro ano, origem/destino após transferência, abrir ficha e voltar, 403/503 com retry, mobile e desktop.
- Negativos: professor/aluno/financeiro sem capacidade académica aplicável, outra escola/pólo, sessão revogada, alteração do ano no URL, turma arquivada. Confirmar ausência de valores financeiros na resposta do DP. Testar mudança de turma durante fetch.
- Validação de escritas: destino lotado; outro curso/classe/ano; duplicação; dupla aba; matrícula alterada; notas, pautas publicadas e frequência; nenhuma cobrança duplicada; antes/depois + revalidação e trilha de auditoria por matrícula. Aplicar SQL apenas em homologação quando autorizado; não publicar produção a partir deste draft.


## Delta implementado (draft #948)

- Dossier DP: tab Matrícula com alteração de turma e rectificação administrativa de classe; não monta painel financeiro ou de documentos. Reutiliza TransferForm, motivos, confirmação e prévia. Lista e ficha revalidam após sucesso.
- Detalhe de turma: transferência de todas as matrículas activas para turma de mesmo curso/classe/ano e desactivação auditada, com confirmação explícita. Recarrega lista ou regressa à lista após arquivar. O gerador curricular existente já cria a partir de curso; CTA tornou-se explícito, sem duplicar motor.
- API privada /academico/organizacao-turmas: sessão viva, papel exacto de DP, capabilities classes.edit e students.read, readiness por escola, schema validado, no-store, nenhuma leitura directa de tabela. Preview e execução sempre pelo contexto canónico.
- SQL candidato `supabase/ops/candidates/pedagogical_class_organization_20261227.sql`: preflight de seis hashes de funções instaladas (produção/homologação iguais). Flag nova, default false. Mantém writers canónicos e não alarga RLS. Prévia scoped escola/pólo/ano/aluno/origem/destino, revisão CAS, bloqueios, locks, nonce privado transaccional; chamada directa de writer DP não substitui confirmação. Lote atómico. Archive por RPC com lock comum às matrículas e guarda de estado arquivado. A rota legacy também chama RPC; aplicar candidato antes de promover código. A flag de organização não é substituto de students.read. 
- Decisões conservadoras: rectificação ordinária neste painel limita-se ao mesmo curso, não é progressão; não reaproveitar automaticamente notas de outra classe. Matrículas com evidência académica exigem reconciliação formal, incluindo quando a origem e o destino partilham disciplina. Arquivamento recusa **qualquer** matrícula vinculada, inclusive histórica. Não há eliminação em cascata. A reconciliação de mudança de curso da #946 não foi ampliada nesta PR. Uma transferência só é considerada concluída depois do resultado canónico e revalidação.

## Evidências reais obtidas no banco de homologação (rollback integral)

Cada ensaio envolveu BEGIN; candidato sem COMMIT final; lock_timeout 2s; statement_timeout 25s; flags apenas dentro da transacção; claims de sessão QA de Alfa/Beta com SET LOCAL ROLE authenticated; ROLLBACK. Não é uma sessão HTTP/browser GoTrue, nem ensaio concorrente entre duas conexões.

| Prova | Resultado |
|---|---|
| DDL/preflight de candidato, grants | PASS; authenticated EXECUTE; anon sem EXECUTE; sem INSERT authenticated na nonce |
| Readiness sem students.read | Recusada como esperado; Alfa/Beta têm flag de alunos desactivada fora do ensaio |
| Readiness com capabilities + preview em Alfa | 19 contextos válidos; escola externa recusada |
| Transferência individual | 1 elegível e 1 aplicada; revisão inválida recusada; mesma matrícula e turma nova confirmadas por nova prévia |
| Transferência em lote | 1 matrícula transferida, contagem igual à prévia, origem reconsultada com 0 activas |
| Arquivamento | turma vazia arquivada, segunda chamada idempotente, turma com vínculos recusada |
| Rectificação | 0 destinos elegíveis em Alfa/Beta; sem prova de escrita |
| Reversão | função/flag candidata ausentes; flag de alunos Alfa restaurada; nenhum dado persistido |

## Gates de promoção

1. CI integral do HEAD final (tipos, testes, visual, build); não confundir status de commits anteriores.
2. Fixture QA dedicada: retificação entre classes do mesmo curso com destino publicado, validação do identificador da matrícula, efeitos financeiros pelo writer canónico, pagamentos e recibos preservados; teste 2+ matrículas em lote e rollback integral se uma bloqueada; sessão revogada; duas conexões (concorrência/lotação/inserção contra archive); nonce direct call denied; outra escola e polo; confirmação obrigatória.
3. Homologar portal com login real de DP, DG e Secretaria, listas de turmas, perfil, criação pelo curso, rosters de 31+/50+, erros e retry, mobile, mudanças de filtro e volta. Teste real do gerador e paridade dos leitores de arquivo da #912.
4. Antes de rollout alinhar política de reconciliação formal para turma já com notas/frequência; sem escrita cega. Revisar guarda de criação dependente de teachers.assign e eventual recuperação de turma arquivada (não solicitada).
5. Aprovar candidato SQL/rollout: aplicar em homologação, revalidar; produção apenas após revisão. Nenhuma activação permanente feita neste trabalho.


## Revalidação de fechamento — 27/12 (hora Brasil)

- CI anterior `c964791b`: Theme Switcher Guard falhou na regra de contraste de CTA dourada. Corrigido em `9eb76078` e `f4dad4af` com text-klasse-gold-900 e tokens semânticos; Theme Switcher Guard do segundo commit concluído com sucesso. CI reinicia para o HEAD que inclui o gerador aditivo.
- Homologação Alfa, sessão QA via claims + SET LOCAL ROLE authenticated, rollback: transferência em lote com **8** matrículas activas, total da prévia confirmado e origem reconsultada com zero. Chamada directa ao writer e revisão inválida recusadas; reconsulta após recusa manteve a contagem integral (2 recusas).
- Criação de turma: na escola [QA] Aula conjunta Estevão, perfil MED reconciliado, escritor canónico gerou 1 turma. Alfa/Beta não têm perfil MED reconciliado (0/13 e 0/4 turmas respectivamente); o writer recusou com ACADEMIC_MED_PROFILE_NOT_RECONCILED, correctamente. Produção (leitura): Zinga 26/26, Curtume 13/13 e Escola KLASSE 28/28 perfis de nível de turma reconciliados; não é prova de todos os períodos nem escrita na produção.
- Lacuna de criação: o escritor legado interpreta quantidade como total de letras A..N, de modo que quantidade 1 num turno ocupado pode resultar em TURMA_GENERATION_CONFLICT mesmo existindo outras letras livres. A API DP agora pede explicitamente appendNew=true; o escritor aloca a primeira letra sem colisão de identidade/código/nome, preserva archived identities, exige capacidade e currículo publicado, reutiliza lock canónico, aborta em conflito e mantém idempotência por actor. Legado inalterado.
- Divergência instalada entre homologação e produção no gerador: hashes 1acdf45d0677252bc8461ccf1e979703 e be8216a9b789be915ac54d301fba9ad6; produção já chama internal.curriculum_create_assessments_scoped_v1. Patch limitado a duas âncoras exactas; preserva ambos corpos e preflight rejeita qualquer outro hash. Não substituir a produção pelo corpo de homologação.
- Ensaio aditivo: 2 pedidos distintos criaram 2 turmas diferentes no mesmo curso/classe/turno, repetição da primeira chave devolveu exactamente os mesmos IDs (rollback). Nenhum dado persistido. Seis hashes dos writers de matrícula confirmados novamente na produção por leitura.
- Rectificação de classe: as três escolas QA têm zero cursos com mais de uma classe publicada; requer fixture multiclasse válida com calendário reconciliado. Não bypass de triggers, não usar matrículas de produção. Históricos com notas/frequência continuam explicitamente bloqueados até contrato de reconciliação; esta frente ainda não garante passagem de históricos.
- Gates restantes: fixture rectificação e efeitos financeiros, reconciliação de evidência académica, concorrência real de duas conexões, portal autenticado DP/DG/Secretaria, CI final e rollout homologado. Não merge antes destes gates; não aplicar SQL em produção neste estado.
