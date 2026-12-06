# Auditoria de integridade — Encerramento e virada do ano lectivo

Data: 2026-12-06. Estado: auditoria estática inicial, sem homologação nem alteração funcional.
Branch: audit/academic-year-rollover-integrity. Base: main na criação.
Objectivo: consolidar o existente e dar autonomia às escolas, sem criar outro motor de encerramento.

## 1. Inventário e evidência

| Capacidade | Fonte no repositório | Situação |
|---|---|---|
| Estratégia original | docs/PLAN_EVOLUTION_VIRADA_ANO_LETIVO_K12_SSOT.md:11-38,58-75,93-144,182-193; docs/BACKLOG_EXECUCAO_VIRADA_ANO_LETIVO_K12.md | Existe; backlog histórico diverge do plano actualizado, reconciliar evidência e não reimplementar tarefas por checkbox. |
| Sessão canónica | Plano anterior:31-38; migration 20260510000005 (referida no plano) | session_id para turmas/matrículas, ano_letivo compatibilidade; verificar FKs, nulos e coerência real. |
| Diagnóstico | apps/web/src/lib/operacoes-academicas/cutover-health.ts:186-555; rotas virada/health e dry-run | Helper existente, diagnóstico agregado; ampliar contrato, não criar outro. |
| Wizard | apps/web/src/components/secretaria/virada-ano/ViradaWizard.tsx:70-82,109-162,180-265,351-448 | Wizard, persistência de progresso, acções correctivas, modo retroactivo e etapas de promoção já existem. |
| Execução | apps/web/src/app/api/secretaria/operacoes-academicas/virada/cutover/route.ts:13-113; supabase/migrations/20260510000014_rpc_cutover_ano_letivo_v3.sql:175-422 | Standard e retroactive_pending; verificar corpo efectivo de ambos, v1/v2 e callers. |
| Evolução SQL | supabase/migrations/20260805101000_fix_standard_rollover_class_mapping.sql:10-29; 20270803130000_complete_k12_rollover.sql:3-26; 20271029235931_cutover_activate_year_order.sql:8-17 (mesma pasta) | Patches de classe, papéis e ordem de activação existentes; não tomar migration inicial por definição instalada. |
| Remediação | apps/web/src/app/api/secretaria/operacoes-academicas/virada/remediate/route.ts:11-14,40-155,178-209 | fix_academic_session_ids, remediate_cutover_gaps, curriculo_publish_atomic_v2. |
| Progressão/rematrícula | docs/CONTRATO_ESTADOS_MATRICULA_REMATRICULA.md:9-43,278-311,322-373; apps/web/src/lib/academico/raa-progression-server.ts (localizado por busca) | RAA, reservas, confirmação portal/balcão/lote, linhagem e paridade financeira já especificadas. Não criar resolvedor concorrente. |
| Histórico/fecho | docs/academico/historico-imutavel.md; apps/web/src/lib/secretaria/fechamentoAcademicoOrchestrator.ts; apps/web/src/app/api/secretaria/fechamento-academico/route.ts; migrations 20261204110000_historico_snapshot_lock_and_reopen_policy.sql, 20271109010000_raa_historico_documental_ratificado.sql, 20271112010000_balcao_historic_full_staff_permissions.sql | Localizados por busca; aprofundar writers de snapshot, evidência, ratificação, reabertura e fecho. |
| Documentos/jobs | apps/web/src/inngest/functions/pautas-lote.ts; supabase/migrations/20261128062000_create_pautas_oficiais.sql, 20261128067000_create_pautas_lote_jobs.sql, 20261201123001_pautas_lote_start_job_rpc.sql | Localizados por busca; reutilizar fonte de pautas e jobs, conferir publicação vs geração, versão académica e autorização efectiva do worker. |
| Calendário destino | apps/web/src/app/api/secretaria/operacoes-academicas/virada/dry-run/route.ts:35-174; cutover/route.ts:42-66 | MED preflight e reviewCanonicalCutoverTarget existentes. |

Paths da rota cutover/remediate/dry-run acima relativos ao mesmo directório virada. As fontes marcadas como localizadas por busca não foram integralmente lidas. Documentação histórica não prova instalação actual.

## 2. Achados iniciais (confirmados no código lido; impacto runtime a homologar)

- AY-01 P0 — contexto divergente: cutover-health.ts:197-205,306-338 usa ano activo; cutover/route.ts:13-18,68-89 recebe origem/destino mas chama health sem ambos; dry-run/route.ts:19,35-44,110-154 não recebe par explícito e aceita qualquer destino pronto. Wizard:157-160 prefere previous_year antes de active_year como fallback. Risco: relatório, simulação e execução relativos a anos diferentes. Exigir par inequívoco e validar estado/tenant no servidor e na transacção; permitir diagnóstico de histórico sem mudar ano activo.
- AY-02 P0 — histórico legítimo tratado como erro: cutover-health.ts:425-442 bloqueia qualquer turma, matrícula ou mensalidade cujo ano seja anterior ao activo; :454-482 compara mensalidades de toda a escola com janela do ano activo. A presença legítima de histórico e dívida antiga não é corrupção. Validar competência contra sessão de origem e vínculo real, não apagar/arquivar/mover factos apenas para silenciar gate. Verificar também semântica ano_referencia (ano civil) vs ano_letivo.
- AY-03 P0 — remediação com escopo implícito e preview inconsistente: remediate/route.ts:11-14 default dryRun=false; :45-67 e :123-129 publicam no ano activo; :180-184 executa fix_academic_session_ids mesmo quando dryRun=true. Auditar RPCs antes de alterar; exigir alvo explícito e preview sem escrita, aplicar apenas mudanças verificadas, autorização e evidência.
- AY-04 P0 — sucesso parcial: cutover/route.ts:85-113 executa sync_reclassificacoes_virada após RPC de virada, regista erro mas retorna ok:true. Não afirmar atomicidade global. Definir se sincronização é invariante obrigatória (mesma transacção quando viável) ou etapa durável, idempotente, retomável e visível como pendente, sem falsa conclusão.
- AY-05 P0 — modo retroactivo: cutover/route.ts:68-84 não aplica health BLOCKED ao modo retroactivo; wizard:351-356 permite avançar com pendências. Auditar cutover_ano_letivo_retroativo e autorização instalada; separar pendências académicas acompanháveis de invariantes técnicas jamais dispensáveis. O novo ano pode operar enquanto casos antigos são regularizados, mas isto não equivale a declarar resultados/histórico anteriores fechados.
- AY-06 P0 — paridade RAA e estados: migration base 20260510000014:259-287,312-384 usa lista textual de estados e mapeamento classe +1/curso/turno/letra; patch 20260805101000:13-24 troca resolvedor numérico mas preserva +1. Contrato mais recente exige retenção, conclusão, inscrição condicional, recurso, reservas e linhagem. Health:402-405 inclui reprovado_por_indisciplina, ausente na lista da migration base. Não declarar regressão instalada sem reconstruir patches e catálogo PG17. Verificar se lote e cutover respeitam decisão RAA canónica e não escolhem automaticamente turma ambígua.
- AY-07 P1 — paginação/escala: health:314-422,455-475 faz leituras de conjuntos e contagens no cliente sem paginação explícita nesses trechos; verificar limites PostgREST/arrays e falsos OK/BLOCKED. dry-run:79-84,120-127 trata limites como erro, preservando fail closed mas pode impedir escolas grandes. Preferir agregações SQL tenant+sessão, resultados paginados e teste acima de 1000 registos.
- AY-08 P1 — UX frágil: Wizard:77-82 contém labels fixos 2025/2026; :184-262 infere acção e severidade por substrings de mensagens; :384-385 apresenta pendências como acompanháveis no modo retroactivo sem distinção suficiente. Reaproveitar wizard com labels dinâmicos, códigos estáveis e links de resolução por contexto. Não expor erro interno/SQL à escola.
- AY-09 P1 — política inconsistente entre validação e decisão: dry-run:149-153 trata lotes de notas aprovados por aplicar como aviso; determinar se afectam resultados publicados da origem e nesse caso bloquear o fecho daquela coorte até resolução. Currículos origem (health) vs destino (RPC) precisam checks separados.
- AY-10 P1 — conflict_strategy é aceite no body de cutover/route.ts:13-18 mas não encaminhado à RPC :85-89. Auditar consumidores e eliminar promessa de estratégia não executada ou integrar contrato existente; não criar terceiro mecanismo.

## 3. Contrato de consolidação proposto (não implementado)

Separar quatro dimensões: encerramento académico, preparação/activação operacional do novo ano, confirmação individual de rematrícula, regularização financeira. Preservar conclusão de ciclo, retenção, recurso, transferências e desistências segundo RAA; não confundir dívida com resultado académico. Respeitar política financeira existente na confirmação de rematrícula e distinguir saldo vencido, futuro e comprovativo por validar.

Reutilizar health/wizard/painel de operações académicas. Evoluir diagnóstico para lista estruturada e paginada: code, domain, severity, blocks_stage, escola_id (resolvido pelo servidor), source_session_id, target_session_id, entity_type/id, count, responsável/permissão, action_ref autorizada, evidence_version, checked_at. Estados: bloqueante técnico, bloqueante académico para a coorte, bloqueante de activação, pendência financeira individual, aviso, resolvido. Uma falha técnica jamais equivale a zero pendências. Não persistir uma segunda verdade; se necessário reutilizar journal/operacoes/audit_logs existentes após inventário. Recalcular após correcção e imediatamente antes da operação; agrupar sem dupla contagem; não usar percentagem como autorização.

| Mensagem escolar ilustrativa | Acção existente a aproveitar | Gate |
|---|---|---|
| 12 alunos com classificações por concluir | abrir turma/disciplina/notas com filtros | fecho académico da coorte |
| 3 pautas finais por publicar | fila de pautas oficiais e job existente | fecho aplicável |
| 2 alunos com estágio/PAP por concluir | percurso académico/Balcão e avaliação profissional existente | conclusão aplicável |
| 5 históricos por consolidar | fecho/snapshot/ratificação existente | encerramento da origem |
| 1 turma sem currículo do próximo ano | configuração/publicação curricular destino | activação aplicável |
| 9 alunos com dívida vencida | regularização financeira existente | confirmação individual conforme política, nunca resultado académico |
| 4 turmas sem professor atribuído | atribuição docente | aviso de preparação; rever regra operacional |
| Não foi possível validar os dados | repetir diagnóstico; suporte contextual se persistir | bloqueio técnico |

Números fictícios; não representam escola real. Preservar contexto ao abrir/fechar modal ou navegar. Mostrar primeiro o que impede a etapa actual, permitir resolver por turma/aluno, indicar responsável e pendências não resolvíveis pelo papel actual. Separar correções técnicas (sem exigir escola interpretar session_id) das pedagógicas/financeiras. Não introduzir notificações SMS nem sistema de tickets novo; avaliar notificações existentes, deduplicação por escola/sessão/código e visibilidade no dashboard.

## 4. Auditoria aprofundada e gates

P0: reconstruir definições efectivas das RPCs no catálogo PG17 (incluindo grants, SECURITY DEFINER, search_path, triggers, RLS e índices); listar escritores de ano activo, notas/importações, frequência, avaliações, currículos, estágio/PAP, histórico, documentos, matrículas, bolsas, mensalidades/pagamentos e workers. Confrontar main e schema instalado somente em leitura, sem dados pessoais. Verificar lock por escola/sessão e participação de escritores concorrentes; locks de ano isolados não provam protecção transversal. Mapear jobs atrasados, caches, invalidação, idempotência e recuperação. Verificar retenção histórica, versões curriculares e fontes de documentos e regras de reabertura; não sobrescrever evidência antiga. Reconciliar backlog anterior em vez de criar implementação paralela.

P1: contrato de prontidão por par de sessões e etapa; reutilizar fontes existentes, eliminar divergências de health/dry-run/execute/remediate, validar permissões e UX, medidas de escala e reconciliação por domínio. Verificar efeitos dos fluxos de admissão/importação, preçário, rematrícula e notificações.

Homologação incremental em ambiente isolado, sem replay histórico:
- Três anos consecutivos, dois tenants, passado fechado, corrente em operação, futuro em preparação. Verificar histórico e dívidas legítimos sem bloqueio falso.
- Aprovação, retenção mesma classe, recurso, inscrição condicional, conclusão de ciclo/curso, mudança de curso, PAP/estágio, transferência, desistência, turma destino ambígua, histórico importado.
- Simulação sem efeitos; remediate dryRun sem escrita; origem/destino trocados, tenant alheio, actor sem permissão, ano não seleccionado, modo retroactivo com corrupção.
- Corrida de fecho com publicação/importação de notas, reabertura, rematrícula, pagamento/bolsa, worker de pauta atrasado e duas viradas simultâneas; falha entre execução e sincronização; retry sem duplicação.
- Pagamento de dívida antiga após virada, recibo original intacto, bolsa com vigência e preçário novo, competência atravessando ano civil, emissão de documento histórico após versão curricular nova.
- Mais de 1000 matrículas/itens, contagens completas, latência, isolamento RLS/API/RPC/Storage/worker, retomar wizard sem contexto obsoleto.
- Comparar contagens e valores por escola/sessão antes/depois; nenhuma matrícula de origem reescrita como destino, nenhum pagamento/recibo duplicado, um único ano activo por escola, documentos oficiais preservados.

Gate de aceite: nenhum P0 aberto; paridade diagnóstica/executiva comprovada; testes de concorrência, segurança, três ciclos e recuperação aprovados; pendências accionáveis para escolas; relatório de evidência. Não bloquear deploy global apenas porque uma escola tem pendência operacional legítima; bloquear a operação afectada.

## 5. Limites desta entrega

Auditoria estática inicial via GitHub, leituras selectivas na branch e pesquisa na default branch. Sem acesso verificado ao catálogo instalado, sem execução de CI, testes HTTP ou SQL, sem diagnóstico de dados reais. Não confirmar vulnerabilidade explorável nem declarar conclusão do ano segura. Sem mudança de código funcional, migração, flags, merge ou deploy. Próxima etapa: inventário integral dos escritores e catálogo efectivo, aprofundar AY-01 a AY-06 antes de qualquer patch.
