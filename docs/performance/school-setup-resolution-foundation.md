# School setup — contextual resolution foundation

## Read/write contract

The existing authorized setup/state endpoint calls the existing overview RPC.
The readiness SQL uses the canonical price resolver once per distinct offer.
The same classified relation yields metrics and exact targets; only authorized
school administrators/finance operators (or existing super-admin overview
authority) receive the resolution snapshot. Public/partner handoffs keep the
summary-only contract. The private overloads have no grants to client roles.

The active year and session, rule scope, missing fields, current values and
optimistic concurrency version are carried by the snapshot. PendingPriceResolution
consumes that snapshot; it performs no catalogue GET, no polling and no Realtime.
Offers sharing a price rule are grouped with explicit scope impact. PriceRuleFields
and saveFinanceiroPriceRule are shared with the full pricing module. Existing
POST/PATCH authorization, RLS, optimistic concurrency and audit paths remain in
force. Price configuration does not regenerate or reprice existing bills.
A new zero-price rule still requires the existing explicit business workflow.

The existing short-lived setup cache deduplicates requests, normalizes known
school slug/UUID aliases and invalidates the affected school after a mutation.
Auth changes use the existing AppShell listener; invalidated requests cannot
repopulate cache or deliver results across actor epochs. Closing a price editor
without a write makes no read; success returns to the same hub and revalidates
once. No new dependency, API, polling or Realtime subscription.

## Validation and remaining gates

Local incremental PostgreSQL 17 fixture loads exact predecessor function bodies,
not the historical migration chain. Auth guards are fixture predicates; real
Supabase tenant/session/RLS and effective function source hashes must still be
validated in homologation before any production migration. Unit tests cover
shared scopes, due-only patch, missing price, explicit zero confirmation,
active year, stale response and cache invalidation.

This is the first reusable adapter. Banking still uses the existing protected
identity read because its writer currently submits the entire banking form;
academic, staff, timetable and financial-start resolution remain to be
adapted without duplicating their domain rules. Do not hide an unverified
diagnosis or automatically re-open the onboarding wizard.

## Banking, curriculum and calendar extension

- Missing IBAN: the shared banking form submits only IBAN, without a GET.
  Existing identity writer merges provided keys into the current JSON object
  and compares the original document on update. A stale missing-IBAN action
  cannot replace a newly registered IBAN.
- Curriculum: same readiness snapshot carries affected course/class pairs,
  affected turma count and latest draft version. Existing publication API
  handles one class at a time, additive sync only, with no automatic turma
  generation. Existing drafts can also be reviewed and edited in System using the shared
  DisciplinaModal and scoped paginated discipline reader. The guarded writer
  only updates matrix fields, not shared catalogue fields. Missing baseline
  installation still needs the existing course/class flow and an approved preset.
- Calendar: compare dates and weights only within the same offering scope.
  Return affected periods and use the same deadline field and canonical
  adjustments API as the full calendar. Dates/weights and offering-scoped
  adjustments remain under the existing official authority; don't bypass it.
  Only edited deadlines are included in writes. Deadline conflict on the same
  edited period still requires a future optimistic concurrency contract.
- No new endpoints, libraries, polling or Realtime. SQL change extends the
  unapplied draft migration only. Re-run on a disposable PG17 database.

## Deadline concurrency and offering scope

The existing canonical period writer now requires the original updated_at
(including explicit null), exact period ID, offering scope and reason for any
deadline change. It checks the version under the existing school and period
locks. Only changed periods are sent; the audit is in the same transaction.
Stale requests return HTTP 409 and require a fresh snapshot rather than a retry
with a silently refreshed version. No new endpoint, RPC or data table.

The 2026+ academic model deliberately has three common official periods and
course-scoped event profiles, not independent trimester rows. The installed
unique key and grade readers enforce that model. Scoped period rows in official
years are therefore reported as requiring reconciliation; never create or
rewrite those rows automatically. Existing active pre-2026 scoped periods may
be adjusted if the offering belongs to the school and the selected year is
active; no modification to the period's scope, dates, weights, source or ID.
A per-offer deadline override for 2026+ would require a separate canonical
effective-deadline contract across all grade, publication and period consumers;
it is not implemented by this change.

The PG17 disposable regression covers real concurrent database sessions,
legacy scoped rows, exact version comparison, invalid deadlines, role checks,
rollback, audit, and official source preservation. The earlier test that
allowed duplicate trimester numbers across scopes was corrected to reflect
the installed unique constraint. Real Supabase RLS and HTTP validation remain
required before promotion.

## Effective grade window — consumer consolidation

Read-only catalog inspection on both homologation and production found the
four active grade/assessment triggers, two professional-stage routines, and
the old class closure RPC. The migration checks known function-body hashes
before replacing exact temporal expressions; it retains documentary Curtume
exceptions, historical-grade authorization, RLS, publication fences and
existing ACL. No historical migration is replayed.

The ordinary deadline is the earlier of the configured lock (if present)
and the exclusive end of the official period in Africa/Luanda. No configured
lock falls back to the official end. This preserves the existing grade-entry
upper bound, rather than silently treating a later lock as permission to
extend ordinary entry. Reopening stays on the existing audited mechanism.
The SQL functions are pure and do not query tables per grade; existing
trigger context queries remain. Read projections return the effective cutoff
without a new HTTP read.

Pauta reservation/completion validates the exact school, turma, period and
official source, rejecting future/unconfigured periods; it does not change
the existing rule that complete evidence can be published during or after
the ordinary window. Class closure requires an elapsed effective window,
never updates the school's shared deadline, and stops the closure job before
enrolment finalization if a period close fails. Annual individual
finalization retains its GradeEngine/completeness contract; it has not been
redefined as a calendar-only operation. Early manual class closure would
need an explicit class-period lock, not a global period update.

The scoped deadline override for 2026+ is intentionally not enabled yet:
the independent effective deadline storage, offer identity and publication/
annual-close policy must be agreed and tested with all actual consumers.
Remaining raw reporting/administrative reads (e.g. school-wide dashboard and
copilot reference deadline) need reconciliation before activating overrides.
Local PG17 tests cover the known predecessor bodies, not actual Supabase
RLS or the deployed documentary/RAA variants end-to-end.

## MED profiles before deadline policy (revision)

The annual binding `school_offering_med_year_profiles` is already the
authority for an offering and academic year. The active compatibility
pointer on `school_education_offerings` is not the authority for historical
or future years. The protected setup overview resolves each active course
against its exact annual binding, validates the published year, subsystem
and source version, and returns exact affected courses and typed activity
windows. Missing/ambiguous bindings cannot fall back to another profile.
The decree-health route now uses annual bindings and allows the verified
common trimester source to belong to a different official subsystem.

The earlier proposed deadline cap must not be generalized to examinations,
councils, professional stage instruments, or pauta publication. The draft
migration now keeps the existing ordinary-grade rule but removes newly
proposed additional restrictions on the secondary note/assessment triggers,
professional instruments and publication. The class-closure correction
continues to prevent overwriting the school deadline.

Production read-only audit found 15 active offerings with annual bindings
for 2026/27 (2 preschool, 9 regular/adult, 4 technical-professional). The
regular profile contains typed council and ordinary publication windows;
professional profiles do not contain equally complete typed milestones.
The seeded source references do not include a document URL. Do not infer
a regular final publication date from an extraordinary examination, or
infer a trimester grading deadline from a council event with no term number.
Verify the complete MED document and enrich the existing official profile
items through the official publication workflow before enabling phase-specific
write rules. The annual-binding RLS currently authorizes school leadership
and secretaria, not pupil/teacher readers; their scoped readers require
explicit authorized integration without widening tenant access. No production
data, new tables, RLS policies, network APIs or runtime feature activation
in this revision.

### Instalação contextual de currículo base (integração com #611)

O Sistema passa a chamar a preparação do endpoint de self-service, sob a autoridade institucional da #611 e o respectivo gate. A preparação e personalização partilham o escritor de rascunho; a publicação é aditiva e explícita. O caminho contextual anterior da #612 é retirado nesta branch de integração, mantendo o instalador global para o onboarding existente. Não publicar os candidatos de autoridade isoladamente. Ver documentação de produto para os limites de fontes legadas e os casos de escolha explícita de modelo.

### P0 — início das cobranças importadas

O Sistema apresenta as matrículas com início financeiro por confirmar, agrupadas por oferta e sessão, no mesmo snapshot autorizado. O mês actual de Angola é sugerido; a pré-visualização e confirmação reutilizam o formulário e endpoint de reaplicação de propinas. O parâmetro explícito `start_only` e os UUIDs da classe e curso seleccionam a nova assinatura no candidato `financeiro_start_only_v1.sql`; esquemas antigos falham de forma fechada. A confirmação conserva integralmente o preço (inclusive updated_at) e os títulos anteriores, usa o lock financeiro canónico e limita a geração às matrículas importadas ainda pendentes. Reutiliza `financeiro.gerar_carnet_anual` com fingerprint do corpo instalado. Preços positivos e gratuidades confirmadas com regra exacta ou herdada do curso/escola são tratados. Regras exclusivamente por classe, divergência de precedência, bolsas/descontos, títulos existentes ou vínculos ambíguos permanecem pendentes, sem tentar corrigi-los implicitamente. As fixtures executam os corpos reais do resolvedor e gerador em PG17; auth e algumas dependências são doubles. O candidato não foi aplicado ao ambiente hospedado; homologação HTTP e dos triggers financeiros reais é obrigatória antes da promoção.

### P0 — registo e atribuições docentes

O Sistema e a gestão de professores partilham `TeacherRegistrationForm` e o mesmo endpoint de criação académica. Não são inventadas datas de nascimento; as credenciais temporárias deixam de ser persistidas no localStorage da gestão. O catálogo leve de disciplinas reutiliza a rota existente com autorização docente, isolamento por escola e paginação explícita. O snapshot apresenta os totais das verificações canónicas de consistência e as turmas abertas da sessão activa com disciplinas publicadas sem professor ou com titulares divergentes. A projecção considera ambas as representações de atribuição (incluindo referências históricas ao mesmo catálogo), sem inferir ocupação por nomes. As turmas sem divergência usam o mesmo componente de atribuição, embutido no contexto. Não altera a autoridade de escrita, nem adiciona bloqueios ao portal docente. As faltas e divergências individuais são sugestões accionáveis; os problemas estruturais da verificação canónica mantêm a severidade anterior. A resolução automática antiga baseada em correspondência nominal não é oferecida pelo Sistema. Reconciliação explícita dos espelhos docentes e vínculos divergentes ainda não implementada; não substituir o docente nem excluir históricos para fazer desaparecer a pendência. Homologação HTTP e desempenho do novo agrupamento com volume real ainda pendentes.

### P1 — realização efectiva das avaliações

A agenda existente continua a ser a fonte da data publicada. A confirmação explícita acrescenta apenas o instante registado pelo servidor, actor e motivo categórico de revisão; não altera `estado=publicado`, a data programada, a prova associada nem notas. Não há backfill nem inferência por data ou classificação. Sem hora de fim, só se confirma a partir do dia civil seguinte em Angola. A autorização conserva os perfis de gestão da agenda, acrescentando sessão viva, ano/turma exactos e abertura da turma à confirmação. O trigger protege inclusive DML directo, impede alteração/cancelamento de eventos confirmados até revisão auditada, e normaliza actor/instante. A auditoria existente guarda antes/depois e as operações REALIZACAO_CONFIRMADA/REVOGADA. A API usa compare-and-set de updated_at; o painel contextual consulta apenas avaliações publicadas vencidas por páginas de 50 e reutiliza a acção na agenda. A pendência é operacional, não bloqueia o funcionamento da escola, não altera regras MED nem prazos de lançamento. A linha temporal do RAA distingue confirmação de realização de publicação e de notas. Não existe vínculo unívoco entre eventos da agenda e componentes de nota no esquema actual: não se declara uma avaliação individual classificada por aproximação. A confirmação por professor ainda não foi autorizada (agenda docente permanece leitura); homologação do esquema hospedado e sessões HTTP continua necessária. Testes PG17 incrementais utilizam corpos reais dos três guards/auditoria anteriores e políticas de fixture, não replay histórico.

### Separação entre configuração inicial e acompanhamento académico

A avaliação do onboarding significa exclusivamente o modelo de avaliação, não a agenda ou realização de provas. As actividades académicas do ano não são requisitos de activação. O snapshot opt-in contém `resolution.academic_followups` e o contador de realizações pendentes; o cálculo leve da prontidão não consulta a agenda e os bloqueadores de configuração não incluem estas actividades. A UI apresenta acompanhamento académico numa secção própria, sem misturá-lo com sugestões opcionais ou com a percentagem do onboarding. Compatibilidade com a versão anterior: o código de realização pendente vindo em blockers é classificado como acompanhamento, nunca como configuração. Futuras pendências de classificação, conselhos e pautas devem usar esta mesma fronteira, sem novos requisitos iniciais.

### P0 — horários no Sistema

Os dois bloqueadores de tempos/publicação entram no mesmo montador canónico. A projecção de prontidão usa sessão e ano exactos, turmas activas abertas, disciplinas com carga positiva, existência de tempos lectivos válidos por turno e publicação com linhas da própria turma. Rascunhos existentes permanecem editáveis; publicações vazias/inconsistentes são destacadas para revisão, sem substituição automática. O modo contextual usa a mesma grelha, validação, sugestões de distribuição e escrita atómica, sem abrir o diálogo principal sobre o modal Sistema. O primeiro carregamento ignora o cache de sessão e as turmas já publicadas não são opções de edição. A configuração de tempos usa o wizard existente; o atalho legado de preparação em lote (que podia criar tempos implicitamente e reutilizar rascunhos) deixa de ser chamado pelo Sistema. Os outros consumidores desse endpoint não foram alterados. A assinatura explícita only_unpublished do escritor usa o mesmo lock escolar e autorização canónica, exige sessão viva e ano/turma exactos, e recusa qualquer publicação existente antes de delegar ao escritor instalado. A UI não permite guardar offline neste fluxo; o fecho do Sistema respeita o guard de edição. A saída invalida o snapshot. O ambiente PG17 descartável executa os corpos reais dos escritores e dos guards, mas as dependências de auditoria e autenticação são fixtures; homologação HTTP, conflitos reais e verificação visual ainda necessários. Não modifica horários já publicados nem cria novas tabelas.

### P1 — conselhos de notas e actas

O simulador de risco existente permanece intacto; a sua saída nunca constitui uma acta. Uma única tabela privada guarda versões documentais por escola, sessão, turma e trimestre comum. Cada registo contém data efectiva, participantes/funções, deliberações, autor e instante de registo. Rectificações exigem motivo e identificador esperado da última versão; apenas inserem nova versão. As permissões são verificadas na RPC por sessão viva, tenant, perfil não eliminado e vínculo institucional explícito (inclui admin_financeiro, actualmente utilizado pela Direcção; exclui financeiro e secretaria_financeiro). Sem acesso directo à tabela por papéis da API, sem service_role no caminho HTTP. O escritor bloqueia a turma e confirma sessão/período activos e turma aberta; não altera notas, avaliações, pautas ou fecho. O registo não é uma assinatura digital nem substitui actas assinadas exigidas pela instituição. O painel no Acompanhamento académico consulta a sessão actual por páginas de 100 turmas e apresenta o histórico recente; a RPC permite consulta histórica explícita e devolve apenas contagem de períodos documentados ao RAA. Não há backfill, prazo inventado ou bloqueio do onboarding. Janelas oficiais por modalidade, exigibilidade, composição/quórum, assinatura e exportação formal de acta, entrada histórica no UI e homologação HTTP continuam pendentes. A fixture PG17 verifica as versões, sessão, papéis, isolamento e ausência de efeitos sobre prontidão e notas; a prova concorrente usa duas conexões, sem replay.

### P0 — recuperação docente e consulta de prazos

A recuperação contextual reutiliza o escritor canónico de atribuição (fingerprint do esquema instalado), o lock de atribuição e o lock de horários. Um professor existente com cadastro docente e vínculo institucional professor pode recuperar o espelho académico sem recriar Auth. Uma atribuição de titular único pode recuperar o espelho ausente; a competência que falta numa atribuição existente requer confirmação expressa. Revalidação por escola, sessão, perfil não eliminado, vínculo professor, identidade esperada e turma aberta; auditoria, sem substituição automática, eliminação de históricos ou alteração de outros docentes. A lista devolve até 100 casos de cada consulta, que podem ser resolvidos e recarregados; o agrupamento da prontidão detecta espelhos em falta em SQL set-based. Permanecem casos estruturais que exigem acção específica: cadastro docente ausente (dados profissionais reais), duplicados, titulares divergentes, competências com escola inconsistente. Não se declaram resolvidos por simples atribuição. A fixture usa o escritor real de atribuição e doubles de carga, auth e dependências de sincronização; triggers do esquema hospedado ainda exigem homologação.

O snapshot contextual apresenta também períodos saudáveis, com o prazo efectivo calculado pelo mesmo helper SQL que os guardas temporais. O Sistema permite consultar o calendário a qualquer momento e editar apenas prazos com a autoridade e compare-and-set existentes. A interface mostra o limite efectivo antes/depois e diferencia o prazo configurado das janelas informativas MED por oferta. Nenhum novo prazo oficial foi inventado ou activado. A regra actual continua a limitar a janela ordinária ao fim lectivo; a distinção documental entre fim de aulas/provas e classificação/conselhos durante a pausa impede declarar essa regra como prazo legal definitivo. A extensão após fim lectivo, prazos próprios das ofertas modernas e conciliação documental oficial ainda exigem decisão antes de modificar os guardas. Não foi alterado o onboarding nem a autorização de notas.

### P0 — identidade docente e divergência de titulares

Auditoria somente leitura em 08/12/2026: zero grupos duplicados por (escola_id,profile_id), zero divergências de monodocência e zero pares de titulares não nulos divergentes no universo de matrizes publicadas de sessões activas consultado. O índice único novo impede duplicação por qualquer caminho; o preflight aborta se outro ambiente já contiver duplicados, sem apagar ou reatribuir referências. A fusão de duplicados preexistentes não foi implementada: planos de aula e atribuições complementares possuem ON DELETE CASCADE, e outras referências (horários, disponibilidade, substituições, titularidade, responsáveis de curso) exigem análise individual. Pessoas com profiles diferentes nunca são fundidas por nome/BI.

O resolvedor existente inclui a conciliação explícita de dois titulares conhecidos da mesma escola, ou com o titular declarado da monodocência. A confirmação envia os valores esperados de ambos os vínculos, identificador do espelho, matriz, regime e titular. A transacção reutiliza os locks existentes, revalida o professor activo e a turma, recusa outro vínculo curricular da disciplina, horário publicado discordante ou metadados de planeamento de outro docente. Actualiza apenas os IDs de professor nas duas relações activas, conserva identificadores e chama o escritor canónico, mantendo os guards e a auditoria antes/depois. Não altera automaticamente o titular declarado da turma nem resolve terceiros, identidades inválidas, espelhos ambíguos ou horários que necessitam nova publicação. A fixture testa escolhas expressas, estados desactualizados, unicidade e preservação de horários/metadados; ainda não constitui homologação dos triggers completos de sincronização do ambiente hospedado.

### P0 — prazos por oferta e classificação posterior às aulas

O snapshot contextual inclui uma projecção de prazos por oferta com prova de origem: perfil anual publicado exacto, trimestre comum e seus itens de origem e destino, versão, datas, peso e unicidade. Um perfil ambíguo ou incompatível não recebe prazo por fallback. Estes limites são expressamente identificados como partilhados, não prazos próprios de classificação. O painel apresenta também períodos saudáveis e corrige o erro de referência a periods no componente de questões de perfil. Não cria novos trimestres, nem altera os consumidores de notas.

A revisão documental confirmou o enquadramento geral do Decreto Presidencial 265/20 (https://lex.ao/docs/presidente-da-republica/2020/decreto-presidencial-n-o-265-20-de-15-de-outubro/) e as cópias das orientações 2026/2027 referidas em docs/MED_2026_2027_PROFILE_RECONCILIATION.md. A classificação durante as pausas não equivale a uma autorização de lançamento universal até ao fim administrativo do trimestre. A fonte anual autenticada e as janelas precisas por actividade/âmbito continuam por confirmar; não estender a regra de escrita pela simples existência de um conselho ou pelo fim administrativo do trimestre. A activação de prazos próprios e classificação pós-aulas exige uma revisão oficial versionada e uma autoridade única consumida por notas, avaliação, pautas e fecho, com homologação HTTP. Sem nova autorização temporal nesta entrega.

### Preparação assistida — etapa 01 (currículos)

A resolução curricular apresenta uma acção de preparação de até 20 classes pendentes de cada vez. Uma chamada autenticada à rota existente de self-service usa a RPC de orquestração `curriculo_prepare_missing_batch_v1`, pertencente ao mesmo papel restrito `klasse_curriculum_writer`. O instalador por classe permanece único; a RPC valida escola, sessão viva e ano activo, adquire os locks de curso/ano em ordem estável, exige turma na sessão exacta e não reabre um currículo publicado. As classes inequívocas recuperam matrizes legadas ou o modelo já associado; um erro documental conhecido fica isolado num savepoint e devolve a classe por rever. Um erro inesperado reverte todo o lote. Repetir reutiliza rascunhos, sem publicar, recriar turmas, alterar notas ou matrículas. A UI apresenta resultados por classe, mantém o selector de modelo e permite rever/publicar separadamente. A preparação é uma acção explícita, não um efeito da abertura da aba, nem um worker. Candidato ainda não aplicado ao ambiente hospedado; rollout existente permanece desligado até homologação. Calendário e avaliação, propostas de docentes e horários em lote, herança financeira, confirmação transversal e preparação de ano seguinte são as próximas integrações; não constituem funcionalidades novas desta entrega.

### Preparação assistida — etapa 02 (propostas docentes)

Na resolução de professores, a acção Gerar propostas abre o painel contextual da turma. A RPC de leitura devolve até três candidatos por disciplina efectivamente sem vínculo, com competência explícita, turno registado, perfil activo e vínculo docente da mesma escola. Monodocência respeita o titular declarado; no regime misto a titularidade é uma preferência. A carga actual reutiliza o cálculo canónico por professor e distingue tempos e minutos; é informativa, não um bloqueio. A indicação de disponibilidade confirma o turno e identifica restrições/preferências registadas; não afirma que uma grelha completa é viável. Essa validação temporal pertence ao montador. Não são propostas disciplinas com espelho existente, outra matriz ambígua ou linhas de horário em rascunho/publicadas. Nenhuma escrita ocorre na geração. A confirmação explícita de uma disciplina usa a rota de atribuição existente, com assinatura de proposta que revalida a sessão, turma, candidato e estado sob os locks existentes e delega ao escritor canónico; preserva a notificação existente. Depois de confirmar, recalcula as propostas restantes. Sem tabela de propostas, workers, polling ou novos vínculos de Auth. Limitações: propostas por turma, não uma optimização global da escola; a fixture tem doubles de carga e autenticação, não valida a grelha temporal nem todos os triggers hosted. O CI integral e a homologação HTTP do ambiente hospedado permanecem necessários antes do rollout.

### Preparação assistida — etapa 03 (planeamento conjunto)

O gerador individual foi extraído para `lib/horarios/auto-schedule.ts`, partilhado pelo planeamento escolar. Tanto aulas isoladas como blocos duplos respeitam indisponibilidade rígida, preferências, ocupação real (intervalo semiaberto por dia, inclusive slots com identificadores/turnos diferentes) e a sala identificada. Não se propõem aulas sem professor confirmado. A consulta em lote usa uma RPC de leitura com sessão viva, tenant exacto e autorização pedagógica explícita. Um snapshot transaccional agrega turmas da sessão, currículos publicados, pares docentes, competências, turnos, carga canónica, restrições, salas e versões existentes. Não grava qualquer rascunho, publicação ou vínculo. As versões publicadas e draft existentes são preservadas e reservadas, inclusive recursos identificáveis pelos vínculos académicos e sala da turma quando a grelha tem NULL; divergências reservam os recursos conhecidos conservadoramente. Recursos desconhecidos são quantificados, não se afirma ausência total de conflitos. A preparação faz duas passagens determinísticas por ordem de escassez e escolhe a que preenche mais aulas. O plano docente hipotético posterior considera todas as turmas alvo, candidatos qualificados, titularidade, carga cumulativa e capacidade de encaixar todos os tempos em disponibilidade real sem conflitos com a grelha confirmada e outras sugestões. As atribuições propostas são mostradas separadamente e não alteram a grelha confirmada. O painel mostra tempos, salas, disciplinas, docentes, pendências e limites. Limites explícitos: 150 turmas/500 professores/500 slots, 4000 necessidades/40000 reservas/10000 restrições, 300 tentativas de candidatos; não é prova de óptimo global. Apenas salas já identificadas são reservadas, não escolhe salas novas. Preparação não abrange edição de rascunhos ou publicações existentes; ainda não existe aplicação consolidada das propostas, nem confirmação em lote (etapa 05). A auditoria em produção somente leitura encontrou 526/566 aulas publicadas sem professor na grelha e 400/566 sem sala, antes de recuperação dos vínculos. O teste PG17 usa os cálculos de carga e escritores canónicos reais; o novo workflow signed HTTP exercita GoTrue/PostgREST em ambiente descartável, não a API Next em homologação hospedada. Docker local indisponível. Sem replay histórico nem migração/deploy de produção.
