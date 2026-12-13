# Handoff — consolidação académica KLASSE

Data: 2026-12-13. Branch: integration/academic-autonomy-consolidated.
Estado: **candidato de integração; NO-GO para produção**. Nenhuma migração remota aplicada, deploy ou merge na main.

## 1. Linhagem e âmbito
- main de referência: ce9eddf603ce0b07ad3a55de1e4181159eaaea96 (#674).
- #675: 16301c217eb4fa8d8d719111dfd7a4c35791a8d6. Merge 833c4921f (10 conflitos).
- #647: afc4286cec6665bf4fc9029b70320717d0a5b3a2. Merge 2697d4188 (5 conflitos).
- Histórias originais preservadas; sem force push, cherry-pick duplicado ou encerramento das PRs. #641/#646/#637 contempladas pela integração #647. #550 KLASSE ID e #610 director de turma permanecem independentes.
- Detalhes dos incrementos 01–11 em PROFESSOR_SCHOOL_OPERATIONAL_AUTONOMY.md. Esta nota prevalece sobre decisões anteriores conflitantes.

## 2. Decisões de reconciliação
- Um dashboard académico partilhado com OperacoesPainelHub para acompanhamento, planos e reaberturas, respeitando competências. GradeProgressCard para conclusão de notas; não montar DailyExecutionCard adicional. Mantidos atalhos/acções da main.
- API de aulas usa school_daily_execution_v1, escola e ano exactos, aliases school/escola_id compatíveis (conflitos recusados), no-store, sem fallback à leitura truncada. SQL mantém RLS e escopo; planos só projectados para director pedagógico com lessons.review. Sem Realtime adicional. Teste de API agora valida autorização, argumentos RPC, bloqueio de escolas divergentes; teste UI verifica ambos consumidores do hub e ausência de card duplicado.
- Fila offline preserva CAS de horários, recuperação de rascunhos, reserva de tentativas e recibos de frequência. Horários legados sem actor não são reproduzidos. Logout explícito elimina dados locais (decisão de privacidade da main), com aviso de trabalho não sincronizado; encerramento de navegador não elimina rascunhos. Não prometer recuperação após logout.
- Gestão de notas: preservar leitor pedagógico restrito e filtros válidos da #647 para outros perfis. Não alargar leitura de notas/alunos para suportar filtros que o contrato pedagógico instalado não conhece; filtros independentes de docente/ano/classe no leitor pedagógico ficam pendentes. Confirmar leitura efectiva de turmas e disciplinas com JWT. Não usar service role como fallback.
- Documentos oficiais: preservar actor, ano, turma e verificação de competência da main; integrar claim/finish/cancel da #647 para processamento de lote. Não reabrir lote terminal por evento antigo; não conceder download/edição fora de escopo. Compatibilidade dos guards de documentos confiáveis e do novo claim/cancel necessita validação conjunta real.
- Manter política de deploy da main; não impor binding/health novo sem validação explícita de Cloudflare. Regressões adicionais permanecem.
- Ficheiros de migração da #647 preservados byte a byte, inclusive whitespace original, para manter hashes de CI.

## 3. Evidência local
- 128/128 testes focados após resolver os 15 conflitos (primeira execução 126/128; duas falhas reconciliadas).
- PG17 descartável: run_school_daily_execution, run_school_grade_progress, run_school_reopening_review, run_school_reopening_atomic, run_professor_attendance_atomic, run_professor_lesson_plan_lifecycle: todos exit 0. Os fixtures simulam autoridade/RLS; não provam JWT ou catálogo real.
- Chrome: 14 verificações de frequência offline, incluindo recuperação, CAS, mudança de conta, lease e limpeza explícita após logout.
- Chrome do plano documental: startup timeout nesta execução; não contar como PASS da consolidação.
- Typecheck integral: iniciado, sem conclusão comprovada; dependências locais partilhadas e potencialmente desactualizadas. CI GitHub, teste visual e e2e autenticado ainda não aprovados.
- Não existe evidência de execução combinada das duas migrações #647 com todos os candidatos #675 num catálogo remoto.

## 4. Instalação — sequência condicionada, não executar como script automático
1. Inventariar ledger, funções, triggers activos, ACL, dependências de vistas, políticas, roles, owner e hashes em homologação e produção. Comparar com os preflights exactos, incluindo search_path. Bloquear qualquer drift. Nunca executar histórico, editar checksums ou remover guards para passar.
2. #647: supabase/migrations/20280129063700_pautas_lote_cancel_fence.sql (SHA256 40e4fa537488c7f0aef1b78e6ebc2ddca47f08e90f0e29165539bd77082e638d); verificar coexistência com pedagogical_document_contract e policies de artefactos. supabase/migrations/20280204064100_professor_grade_save_transaction.sql (SHA256 0356f3293e35b6dcd6b2581cd00740fa7ae8550272aac7da0c89d51ca6d15a35); validar dependências, nulabilidade, preflight, views e grants. Se instaladas, verificar ledger e corpo, sem reaplicar. Se não aplicáveis, preparar forward-only incremental contra catálogo actual, preservando semântica.
3. Pré-requisitos #675: verificar contratos institucionais/privacidade/escopo da #667, elegibilidade curricular e todos os escritores. Candidatos em supabase/ops/candidates: professor_attendance_atomic_retry.sql -> professor_attendance_period_serialization.sql; professor_lesson_plan_lifecycle_guard.sql -> professor_lesson_plan_private_read.sql; school_daily_execution_read.sql e school_grade_progress_read.sql (assinaturas consolidadas com professor opcional); school_reopening_review_read.sql -> school_reopening_review_atomic.sql. Respeitar dependências reais; aplicar apenas após validação em homologação.
4. Verificar versões instaladas antes de deploy do frontend/API: a nova API depende das RPCs instaladas. Validar compatibilidade do frontend anterior durante a janela; o novo trigger de aprovação recusa chamadas antigas sem revisão. Coordenar janela/rollout, não activar de forma parcial. Sem jobs paralelos. Plano de rollback forward-only dos contratos aprovados, com evidência e sem apagar notas/recibos/auditoria.
5. CI completo, JWT real, homologação funcional e segurança; só depois GO explícito e promoção coordenada main/Cloudflare.

## 5. Catálogo lido em homologação nesta sessão (somente leitura)
notas.valor ainda NOT NULL. RPCs novas school_daily_execution_v1, school_grade_progress_v1, school_reopening_review_v1, approve_reviewed_reopening_v1, klasse_professor_grade_save_v1 e pautas_lote_cancel_v1 não apareceram na consulta de pg_proc.
concluir_pauta_trimestral: ad7b3c46843a1bd7cbebfbdf39a3ee4c.
upsert_frequencias_batch: 639705eb7274d5cf5698a41f7b58a3d6.
validar_transicao_excecao_pauta: a59cbd056bfd6374015c2dbc2b4eff98.
Hashes observados com search_path da sessão:
- internal.mv_admin_dashboard_counts 0499a4d83f66bb985f28f7ed669f81c8
- internal.mv_professor_pendencias e75d3663624071774defad35c7eb320e
- internal.mv_risco_pedagogico_aluno 96e48531ed548d9825c4021e4c8c1ceb
- public.vw_admin_dashboard_counts 0b8caca35b1f73cc5b50cb148479c031
- public.vw_professor_pendencias f801cfd5d413d21e5d264d407576877d
- public.vw_risco_pedagogico_aluno 099358ea56d91fbb0e4397dc2ec438b1
Cinco valores diferem das constantes da migração #641; o deparse depende de search_path. Repetir com search_path=pg_catalog antes de concluir drift; não alterar hashes. Produção não reconsultada nesta sessão.

## 6. Gates e testes de aceitação
- JWT real DG, DP com/sem cada competência, secretaria, professor titular/substituto, aluno, outra escola, outro polo, sessão revogada, autoaprovação. Não assumir que UI esconde => acesso seguro. Leitura nominal sem fuga de dados, planos privados e documentos oficiais protegidos.
- Notas: gravar 0/null conforme contrato, idempotência, conflito de revisão, lançamentos concorrentes, conclusão do modelo correcto, reabertura com versão integral, aprovação concorrente com escritor #647 real e fecho oficial. Inspeccionar todos os caminhos alternativos (RPCs, REST, triggers, concessão administrativa directa). Guard de aprovação lista relações específicas; não afirmar cobertura de manutenção/DDL/replicação ou alterações de sessão. Testar UPDATE/INSERT concorrentes, ordem de locks e prazo.
- Frequências: elegibilidade curricular, disciplina opcional, transferência, aula sem ocorrência vs falta, substituto vs previsto, período encerrado, exactidão nominal e total; histórico sem snapshot não reconstruir. Validar escritores alternativos e fechamento, perfis offline, login/logout, recuperação após interrupção de internet e navegador.
- Plano: professor envia; escola consulta documento completo, devolve com motivo, reenvio, revisão CAS, aprovação, impressão A4 e rodapé em cada página; teste de revisão histórica permanece pendente. Reabertura: revisão integral e paginação, no blind approval, sem alteração de notas na aprovação.
- Documentos: gerar, cancelar, retomar legitimamente, concorrência worker, download autorizado/negado, preservação artefacto existente, nenhum worker paralelo nem bypass de actor. SQL #647 e guard institucional devem passar juntos.
- Perfil docente: exact UUID, homónimo, substituições, competência independente, contagens indisponíveis sem zero falso, desempenho. Co-docências e histórico de atribuições não cobertos integralmente. Revisão de performance EXPLAIN e custo dos locks/fingerprints com escolas representativas, sem expor dados.
- Typecheck/build com dependências do lockfile, CI integral do HEAD, testes Playwright/JWT, browser mobile/desktop e validação visual. Não declarar GO com testes sintéticos isolados.

## 7. Próxima acção
Rever catálogo, fechar incompatibilidades dos escritores/documentos e autorização, validar CI no HEAD publicado. Nenhuma promoção autorizada por esta integração. Manter PRs originais abertas até prova de paridade.

## 8. Validação da autonomia docente com guard curricular instalado
- PG17 descartável UTF-8, oito suites de preparação e CAS partilhado aprovados. O fixture teacher_assignment_autonomy_catalog_fixture.sql reproduz os cinco corpos base capturados no catálogo de produção, o contexto privado e o guard curricular exacto (MD5 0fb63e716f5716137a60f305a486a69e), três triggers activos e ACL privada. Preflight original do candidato preservado; sem replay remoto.
- teacher_assignment_autonomy_assertions.sql: PASS listagem acima de três candidatos, ausência de competência/preferência de turno, exclusão de suspenso, recusa de escola/polo externos, primeira publicação com rascunho preservado, substituição com versão oficial anterior arquivada, contexto privado inacessível e esvaziado, recusa de escrita directa sem contexto. Sessão e dados sintéticos: não equivale a JWT alojado.
- Suite incorporada ao workflow School setup resolution (incremental PG17). 149/149 testes dirigidos da integração passaram antes das pequenas correcções de tipagem. Typecheck anterior detectou três erros de código corrigidos e dependências locais ausentes (mathlive, tiptap, katex); CI completo ainda não confirmado.
- Limite: este teste combina a cadeia de atribuição, currículo e horários, não toda a base alojada nem todas as outras migrações da integração. NO-GO produção até CI e homologação real.

## 9. PR #676 — regressões do CI
- HEAD df9451101: 45/55 workflows aprovados; dez falhas agrupadas em cinco causas. Impressão: regras globais de ocultação de elementos irmãos e do body transferidas para globals.css, exclusivamente @media print e classe de impressão activa; regras locais e documento seleccionado preservados. Tokens de acção usam text-klasse-gold-900 existente.
- Seis asserções reconciliadas com os contratos efectivos: aprovação transaccional por revisão; revogação com expiração e actor distinto; persistência local de frequência com guard de falha/escrita em curso; autoridade efectiva e CAS de horário; título partilhado. 40/40 testes dirigidos, 8/8 testes de tema aprovados.
- Fixture visual de frequência fornece a identidade e a versão oficiais exigidas pelo leitor, sem alterar guard ou selector de teste. Validação de browser remota ainda pendente.
- Compatibilidade histórica: a migração Novembro 2026 alterava o OUT numero_processo_login para numero_login apesar da assinatura de Março. Catálogo de produção confirma numero_processo_login. A preparação descartável já existente normaliza apenas os dois identificadores, sob SHA-256 exacto, preservando cast e predicados; manifest regista os hashes. Staging completo aprovado, nenhum ficheiro de migração alterado. Reconstrução completa e build dependem do novo CI; nenhuma execução remota de SQL ou replay em produção.

## 10. Segunda reconciliação de CI da PR #676
- Auditoria transitiva: isolado o CSS do documento A4 na área print prevista pelo inventário existente; sem alterações nas regras do auditor. Token de cor do botão de revisão de frequência reconciliado. 17/17 testes de tema passaram.
- Teste visual: verifica o grupo de presença e o botão de opções com identidade exacta após fechar o formulário, incluindo ausência de refetch do roster; não depende de texto agregado com o estado Por marcar. Browser remoto ainda por confirmar.
- Full schema: o SQL histórico de sincronização declara dependências de Dezembro 2027, apesar do nome Novembro 2026. Staging descartável reordena os bytes exactos, com SHA-256 e manifest, após publicação e carga docente e antes da integridade de pares. Não muda a SQL original, os guards, nem o ledger publicado. Staging PASS, execução completa pendente.
- Regressões dirigidas 23/23. Nenhum replay em produção, nenhuma ampliação de ACL/RLS.

## 11. Integração da PR #657 — boletim de acompanhamento
- Integração por merge da branch fix/paid-student-bulletin-live-grades-20261211; três conflitos reconciliados exclusivamente nos dois workflows full-schema e testes do guard fiscal. Preservados os gates anteriores e o gate exacto da #657; a #676 continua sujeita aos full-schema, sem nova excepção de replay.
- Migração adicionada 20280205000000_aluno_boletim_acompanhamento.sql, SHA-256 b710b898b5bc4e202b61fe6d2591d8d6f8702813e8be7266c326fb0a485014eb. Os dois hashes da #647 permanecem exactos. Nenhuma migração histórica alterada.
- Testes locais: guard fiscal 49/49; boletim, pagamento, isolamento e navegação 21/21; suite PG17 descartável de RLS, publicação/histórico, performance e acompanhamento PASS. Nenhum SQL remoto executado. A fixture não demonstra a instalação conjunta das três migrações no catálogo alojado nem JWT real.
- A publicação oficial mantém o gate de publicação; o acompanhamento pago é leitura dedicada de notas numéricas com sessão activa, titularidade, pagamento e âmbito exacto. Não confundir com classificação oficial.
- #675 e #647 estão no histórico da #676; #646/#641/#637 foram reconciliadas pela #647. Manter PRs de origem sem novas alterações até verificar paridade final. #610 direcção de turma permanece independente (75 commits próprios, 848 atrás da integração na comparação de hoje); #550 identidade permanece independente. Sem merge na main ou deploy.

## 12. Reconciliação do replay curricular e validação visual
- HEAD 93532b492: dois full-schema falharam em 42P13 ao remover defaults do overload de seis argumentos de curriculo_publish. Produção e homologação consultadas em leitura: overload de cinco argumentos com 1 default (MD5 do corpo 8626817cf61dca6e0f4d0841305d811f), de seis com 0 defaults (861c0cc51bb9be0cfc82aa4b43905557), ambos SECURITY INVOKER e ACL sem anon.
- Staging descartável reposiciona os bytes exactos de 20261130181918_curriculum_publication_integrity.sql (SHA256 8c1491d712d3202113eeebb351924c86ccb17f599b715276157ed0eb04d13c4b) após a correcção de overload de Maio de 2027 e os predecessores de Dezembro; manifest regista a ordem. A migração original não é editada. A validação final exige as assinaturas, hashes e ACL instalados das duas interfaces. Staging em cópia de todos os ficheiros versionados PASS; replay integral depende do CI, Docker local indisponível.
- Portal Visual Fixtures falhou antes do browser por HTTP 403 do repositório Microsoft em apt update. Até três tentativas limitadas da mesma instalação, sem omitir dependências nem ignorar falhas. Nova execução visual dependente de CI.
- Guard fiscal 49/49 PASS. Nenhuma escrita em Supabase, alteração de migração histórica ou promoção de produção.

## 13. Inicialização de MVs e selector de notas no modal
- HEAD a7f1ee554: os dois full-schema ultrapassaram 42P13 e falharam em 55000: a MV original internal.mv_secretaria_matriculas_status foi criada WITH NO DATA e o rebuild de KPIs de Dezembro consulta-a antes do primeiro refresh. Staging descartável valida definição e hash do consumidor, acrescenta só o primeiro REFRESH não concorrente imediatamente antes do consumidor e regista o manifest. Preparação completa PASS; PG17 isolado reproduziu 55000 com a definição original e criou o consumidor após o refresh. A consulta de diagnóstico posterior ao CREATE teve erro de quoting no comando local; não é falha do refresh. Sem alteração dos ficheiros de migração ou execução remota.
- Portal Visual Fixtures: Playwright instalado e 405 capturas sem overflow no CI anterior. Modal falhou no locator getByLabel("Nota 16"). Chromium local com o componente real BoletimGradeGrid e os mesmos dados sintéticos confirmou "Prova trimestral16" no DOM, selector antigo inexistente, nota 15 no segundo trimestre, ausência de avaliações/nota nos estados locked e empty. Não é perda da nota. Teste passa a validar o valor textual dentro da linha específica, alternância dos trimestres, ausência de notas 16/15/17 e de linhas nos estados protegidos. Nenhuma mudança no componente ou autorização. Harness completo local tem dependências ausentes (mathlive/tiptap/katex); execução visual integral continua condicionada ao CI.
- Guard fiscal 49/49, testes dirigidos boletim/editorial/pagamento 17/17, sintaxe JS e diff check PASS. NO-GO produção até CI integral e homologação de contratos com JWT real.

## 14. Decisão do proprietário: sem replay histórico na #676
- A autorização explícita substitui exclusivamente os dois jobs full-schema da PR #676 (mesmo repositório, branch integration/academic-autonomy-consolidated, base main) por verificação exacta de âmbito incremental: 3 migrações forward-only e 11 candidatos SQL, todos byte-pinned. Outros PRs e execução manual mantêm a política anterior. Nenhuma alteração às migrações.
- Os ajustes de reconstrução histórica efectuados nesta integração foram retirados: ambos os scripts de replay regressaram ao conteúdo da main de referência. O erro idempotency_keys de uma reconstrução vazia não será contornado nem perseguido nesta frente.
- Os jobs incrementais existentes de Connect provisioning, Super Admin diagnostics (ACL e JWT REST), Professor write guards (PG17, JWT HTTP e concorrência), Workspace Student Dossier (cancelamento de pautas), Academic Grade RLS P0 (boletim), KLASSE Portal Consolidation e School setup resolution continuam activos, sem skip de testes. O gate de âmbito recusa alterações aos contratos Connect/Super Admin, aos seus workflows incrementais, aos scripts de replay, a SQL fora do conjunto aprovado e a alterações de bytes. Guard fiscal continua obrigatório.
- Isto não equivale à aprovação de uma reconstrução histórica nem prova compatibilidade conjunta no catálogo alojado. Homologação real incremental e validação de autoridade/isolamento continuam obrigatórias antes de GO. Não executar migrations up/reset/push contra hosted.
