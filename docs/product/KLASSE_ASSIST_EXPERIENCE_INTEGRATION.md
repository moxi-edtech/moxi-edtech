# KLASSE Assist — camada de experiência

Branch: `feat/assist-experience`, sobre `refactor/canonical-operational-assistance` (PR #694).

Princípio: **resolver no lugar**. Nada nesta camada leva a pessoa para outra
tela; a resolução acontece no contexto onde a pendência aparece.

## O que esta camada é

Apresentação apenas. Consome os contratos que o PR #694 já expõe —
`setupStateContract`, `setupContextualResolution`, o snapshot autorizado de
`setupStateClient`, `pendingPricePreview`/`priceResolutionEvidence` e os
escritores existentes — e reporta intenção por callbacks.

Não cria diagnóstico, autorização, persistência, orquestração, endpoints,
RPCs, tabelas nem cache. Se um número aparece no ecrã, veio do snapshot
autorizado; se um passo conta como resolvido, foi a revalidação do host que
o confirmou.

## Componentes

`apps/web/src/components/assist/AssistExperience.tsx`

| Componente | Uso |
|---|---|
| `AssistLoading` | Estado de verificação/carregamento, anunciado sem roubar foco |
| `AssistErrorState` | Erro em linguagem da escola, com forma de continuar |
| `AssistEvidence` | Evidência factual em «Ver detalhes» |
| `AssistImpactPreview` | Âmbito, antes → depois e classes/cursos ainda pendentes, antes de guardar |
| `AssistConfirmation` | Confirmação depois da revalidação, com o que resta |
| `AssistQueueHeader` | Progresso da fila («3 de 7»), anterior/seguinte/adiar |
| `AssistPopover` | Escolha curta ancorada ao controlo; Escape e retorno de foco |
| `AssistSuggestion` | Sugestão espontânea discreta; nunca rouba foco |

`apps/web/src/lib/assist-experience.ts` tem a lógica pura de apresentação:
ordem da fila, etiquetas de progresso/restantes, valores em Kz e tradução de
erros técnicos para frases accionáveis.

Modalidades por complexidade continuam a ser decididas pela política
existente em `setupContextualResolution.ts`: inline para a taxa geral de
rematrícula, modal para preços e dados bancários, workspace para os
resolvedores com várias entidades/etapas. O popover está disponível para
escolhas curtas ancoradas (primeiro uso: explicar «regra partilhada» no
resolvedor de preços); nenhum resolvedor está mapeado para popover por
agora, porque nenhum candidato foi homologado para essa modalidade.

## Integrado

- **Host de resolução**: título e detalhe conversacionais do finding, fila
  com progresso e navegação por botões e `Alt+←`/`Alt+→` (fora de campos de
  edição), confirmação após revalidação antes de mostrar a próxima
  pendência, estados de carregamento/erro partilhados.
- **Estado da escola**: abrir uma pendência abre a fila a partir dela,
  mantendo a ordem do contrato para as restantes. O host revalida cada
  código antes de o mostrar.
- **Preços**: preview de impacto e «Ver detalhes» pelos componentes
  partilhados, popover explicativo da regra partilhada, erros traduzidos,
  alvos de toque de 44px e foco visível.
- **Rematrícula inline**: valor actual, preview antes → depois, confirmação
  de guardado a aguardar revalidação, `aria-invalid`/`aria-describedby`.
- **Alerta de preços**: evidência por classe/curso em «Ver detalhes».
- **Sugestões espontâneas**: apresentação discreta partilhada, com título e
  detalhe do finding, «Mais tarde» e acção no lugar.
- **Linguagem**: cópia conversacional para os códigos de resolvedor que
  ainda caíam no texto do servidor; «classes, cursos e turmas» nas mensagens
  operacionais. Nomes internos de métricas não são apresentados.

Acessibilidade e mobile: foco visível com anel dourado, retorno de foco no
popover e no host (já existente), Escape, `aria-live` em confirmação/erro,
`role="progressbar"` na fila, alvos mínimos de 44px nos controlos novos,
`prefers-reduced-motion` respeitado nas transições novas e painel do
popover limitado à largura do ecrã.

## Necessidades de integração (não fingidas)

1. **Impacto fora dos preços.** `AssistImpactPreview` está pronto, mas só o
   resolvedor de preços e a taxa inline têm, no snapshot, âmbito e
   antes/depois. Professores, horários, currículo, calendário e restantes
   precisam que o snapshot autorizado projecte classes/cursos/turmas
   afectados e valores anteriores — sem isso, não mostrar impacto estimado.
2. **Evidência por resolvedor.** «Ver detalhes» está ligado em preços.
   Outros resolvedores precisam de itens factuais vindos do contrato
   (fonte, ano lectivo, regra própria/herdada, zero confirmado vs. em
   falta), não de texto inventado na apresentação.
3. **Confirmação antes/depois generalizada.** A confirmação após
   revalidação é geral; a prova com valores antes/depois só existe onde há
   evidência comparável (hoje, preços). Generalizar exige snapshots
   comparáveis por domínio.
4. **Adiar que sobrevive ao refresh.** O adiamento ambient continua em
   memória, como no PR #694. Persistir preferência de apresentação por
   actor/escola/pendência é uma decisão de persistência fora desta camada.
5. **Medição.** Eventos de mostrado/adiado/aberto/resolvido/abandonado e
   tempo até resolver não foram criados; sem eles, inline vs. popover vs.
   workspace continua a ser escolha de desenho, não evidência.
6. **Atribuir a outra pessoa.** Passar a pendência ao Financeiro/Secretaria
   sem sair do lugar precisa de modelo de tarefa/notificação que não existe
   no contrato actual.

## Como testar

- Unitário: `npx tsx --test tests/unit/assist-experience.spec.ts` em
  `apps/web` (padrão `node:test` já usado no repo).
- Manual, com homologação: abrir o Estado da escola com várias pendências,
  resolver a primeira e confirmar a confirmação + «Ver a próxima»; adiar com
  «Ver depois» e com `Alt+→`; editar preço de regra partilhada e conferir
  preview, popover e «Ver detalhes»; taxa de rematrícula inline com valor
  inválido, válido e guardado; sugestão espontânea sem perda de foco;
  teclado apenas (Tab/Escape) e ecrã estreito.

Sem homologação visual/HTTP real nesta entrega: a validação foi leitura de
código do PR #694, testes unitários da lógica de apresentação e CI do PR.

## Fecho sobre a branch consolidada (`feat/assist-experience-closure`)

- **Impacto e «Ver detalhes» em todos os resolvedores**: adaptador puro
  `lib/assist-resolution-evidence.ts` deriva âmbito, entidades pendentes e
  evidência factual do snapshot autorizado (professores, horários,
  currículo, calendário, início financeiro, avaliações, académico,
  bancário sem identificadores, avaliação). O host mostra detalhe,
  preview e evidência antes do resolvedor; preços mantêm o preview
  populacional próprio. Sem estimativas: onde o snapshot não tem
  entidades, mostra-se só o que a pendência garante.
- **Prova antes/depois generalizada**: o host retém o snapshot anterior
  para todos os tipos e compara entidades limpas e contagens na mesma
  sessão/ano (`assistResolutionProof`); preços mantêm a prova verificada
  própria.
- **Popover como resolução**: a taxa geral de rematrícula
  (`rematricula-catalogo`, caso inequívoco já delimitado por
  `feeResolutionPolicy`) passa de inline para popover ancorado, com o
  mesmo escritor, guarda de fecho com valor por guardar, foco no campo,
  Escape com retorno de foco e alinhamento automático em ecrã estreito.
- **Adiar sobrevive ao refresh**: preferência local versionada e com
  escopo actor/escola/ano/pendência (`lib/assist-deferral-storage.ts`),
  expiração até 8h, poda e validação estrita; sem conteúdo da pendência.
  Não atravessa dispositivos — isso exigiria tabela nova com RLS.
- **Métricas**: eventos mostrado/adiado/aberto/resolvido/abandonado (e
  restantes) agregados por modalidade/tipo/origem com buckets de tempo
  até resolver, sem identificadores, persistidos localmente. Envio em
  rede continua gated pela revisão de privacidade do precedente Balcão.
- **Atribuir sem sair do lugar**: «Passar para Financeiro/Secretaria/
  Direção» no host, rota com a mesma fence de `setup/state`, pendência
  revalidada no snapshot autorizado, destinatários derivados no servidor
  por papel sobre `eventos`/`notificacoes` (auditoria imutável, dedupe
  24h). Requer a migração `20280208000100` (novo valor do enum).
  Bloqueios reais restantes: `get_users_by_role` instalado ainda não tem
  o endurecimento de âmbito que está em candidate; notificações de
  pendências já resolvidas não são arquivadas automaticamente; o clique
  na notificação abre o Estado da escola (intercepção para abrir o host
  no contexto actual fica como evolução, no padrão de recebimentos).
- **Copy**: reposta a linguagem conversacional de
  `ASSESSMENT_REALIZATION_PENDING`, preservando detalhe factual do
  servidor quando existe, com a asserção do teste ajustada.

Sem homologação visual/HTTP nesta entrega: validação foi testes
unitários focados e CI do PR draft.

## S7 — distribuição, integração e métricas (`feat/assist-experience-closure`)

Responsabilidade desta frente: camada de experiência. Contratos de domínio,
autorização efectiva, atomicidade das notificações, segurança e integração
das PRs são da frente ChatGPT. Sem alterações a migrações SQL, RLS ou
workflows; sem replay, polling, Realtime ou dependências novas; sem novo
host, registry, fila ou escritor.

### Distribuição contextual pelos portais autorizados

A fence do snapshot (`PAPEL_GROUP_ESCOLA_ADMIN_SETUP`: admin, staff_admin,
admin_escola, secretaria, admin_financeiro) continua a ser decidida no
servidor. A apresentação passou a estar activa nos portais que essa fence
serve — Direcção-Geral (`operacoes`), Direcção Pedagógica (`admin`),
Secretaria e Financeiro — em vez de só `operacoes`, o que revive as
entradas já existentes `SistemaStatusContent` (admin) e
`MissingPricingAlert` (financeiro). Portal do aluno e do professor não
recebem assistência operacional: não estão na fence e distribuir para lá
exigiria contrato/autorização novos (dependência ChatGPT, abaixo).
`directorPresentation` continua excluída: é apresentação pedagógica
delimitada, sem sincronização de `ano_letivo_id` na URL.

Superfícies ambientes (`deriveOperationalAssistContext`, segmentos exactos;
aluno/professor/print/detalhe/desconhecidas → sem sugestão):

| Superfícies | Contexto | Kinds |
|---|---|---|
| professores (operacoes/admin/secretaria/topo) | teachers | teachers |
| turmas/classes, configuracoes/turmas+estrutura | classes | curriculum, academic |
| academico, operacoes-academicas, calendario, configuracoes/calendario | academic | evaluation, calendar, curriculum |
| financeiro, radar, fecho-diario, configuracoes/financeiro+mensalidades+identidade | finance | prices, financial-start, banking |
| secretaria, operacoes/alunos+admissoes+matriculas+rematricula | secretaria | teachers, academic |
| horarios | timetables | timetables |
| avaliacoes, notas, provas, calendario-avaliacoes, configuracoes/avaliacao | evaluation | evaluation, assessment-realization |
| dashboards dos portais autorizados | dashboard | todos excepto assessment-realization/council-minutes |

`configuracoes` e `configuracoes/sistema` não têm sugestão ambiente: já são
a superfície de pendências (host/fila), e um toast duplicaria a lista.

### Mapa pendência → resolvedor → fila → modalidade

`KNOWN_SETUP_FINDING_CODES` (41 códigos) é a lista canónica dos códigos já
existentes; teste garante que nenhum cai em disposição `unverified` e que
contextual ⇔ resolvedor mapeado. Código desconhecido continua a degradar
para «Pendência por verificar» com encaminhamento, nunca desaparece.
Issues de perfil oficial (`OFFERING_*`, `OFFICIAL_PROFILE_*`) são do
calendário MED e mapeiam para o resolvedor `calendar`, como
`ACADEMIC_MED_PROFILE_MISSING`. A fila continua a ser a existente
(`contextualQueueCodes`: só pendências obrigatórias canónicas com resolvedor
autorizado, ordem do servidor). Disposições workspace/dependency têm agora
fallback de destino no Estado da escola quando não há link operacional.

Modalidades por complexidade (política em `setupContextualResolution`):
modal para preços e dados bancários (risco/âmbito), workspace para
resolvedores multi-entidade/etapas, popover para a taxa geral de
rematrícula (único caso inequívoco delimitado por `feeResolutionPolicy`),
ambiente para sugestão discreta. Inline não tem caso real hoje: o formulário
inline existente é reutilizado dentro do popover; reactivar inline exige
caso de campo único, reversível e sem âmbito populacional — não se mapeia
risco para cumprir quota.

### Preservação de contexto

Escola/actor/ano viajam no scope do host; `open` exige ano da URL igual ao
da sessão, o diálogo fixa o ano e revalida actor/snapshot/ano, e o ambiente
recusa snapshot de outra escola. Fechar devolve o foco ao elemento de
origem sem desmontar a página (scroll/estado intactos). O clique na
notificação de encaminhamento abre o host no lugar via `?assist=<code>`:
a metadata já gravada (`modal_id`, `agrupamento_chave`, `action_url`) é
validada estritamente e cruzada (`assistNotificationLink.ts`); o code é só
um pedido e o snapshot autorizado decide. O parâmetro é retirado da URL
preservando ano/polo/filtros e o foco regressa ao sino. Fora do portal/escola/
ano, cai no `action_url` do servidor com o parâmetro, aterrando no Estado
da escola se não houver host activo.

### Métricas (definições)

Agregação local sem identificadores (dimensões fechadas
evento×apresentação×kind×source + buckets de duração); envio em rede
continua gated pela revisão de privacidade.

- Eficácia: `verified/opened` e `verified/shown`.
- Falso alerta: aberto e a revalidação confirma a pendência inexistente sem
  acção de resolução do utilizador nesta sessão; taxa `false_alert/opened`.
- Abandono: `abandoned` (fechar com pendência por resolver) +
  `repeated_deferral` (adiar pela 2.ª vez ou mais); um adiamento isolado é
  adiamento, não abandono.
- Recorrência: `recurred` (volta após verificada na sessão) e
  `recurred_after_deferral` (volta e é aberta após adiamento expirado).
- Tempo até resolver: buckets `<10s`, `10-60s`, `1-5m`, `5-30m`, `>30m`
  por apresentação×kind. Taxas sem denominador são `null`, nunca 0/0.

### Consumidores legados e redundâncias

Consumidores do host/contratos: `AppShell` (montagem), `SistemaStatusContent`
(estado/fila), `MissingPricingAlert` (financeiro),
`EscolaAdminDashboardContent` (taxa/popover), `FeedbackSystem` (sugestão
ambiente), `ContextualResolution` (resolvedores), notificações
(`dispatchAssistNotificacao`, sino/lista). Superfícies vizinhas com função
distinta, manter: `PortalActionBanner`/`ApprovalInbox` (aprovações),
`AcademicContextBanner` (contexto de ano), `MaintenanceBanner`,
`OperationalFeedSection`/`useOperacoesPendencias` (actividade/resumo, não
resolução), banners de aluno/professor (portais fora da fence).
Redundâncias identificadas, aguardar consolidação (não removidas nesta
branch por risco de regressão sem homologação): `MissingPricingAlert`
(diagnóstico próprio e «Mais tarde» não persistente, a coexistir com
`FinanceiroAlerts` — lista da tabela legada `notifications`, sistema
paralelo ao sino — e com o feed operacional na mesma página);
`SistemaStatusContent` duplica leitura/apresentação com
`admin/configuracoes/page.tsx` e, embedded/sem host, substitui a lista
pelo resolvedor local sem revalidação do host; `getOperationalBlockerLink`
é mapa legado code→link paralelo às disposições; painéis de pendências
sobrepostos a `useAcademicActionSummary`; empilhamento de faixas sem
orçamento visual comum. Candidatos a remoção após confirmação branch-wide:
re-export `admin/configuracoes/_components/ContextualResolution.tsx`,
`NeedsAcademicSetupBanner`, `SistemaStatusModal`. Removidas nesta frente:
nenhuma — só classificadas, com a entrada morta do host fora de
`operacoes` corrigida pela distribuição.

### Dependências para a frente ChatGPT

1. Autorização/contrato para aluno/professor, se a distribuição for para lá
   chegar (hoje fora da fence do snapshot).
2. `get_users_by_role` com endurecimento de âmbito (candidate) e arquivo
   automático de notificações de pendências já resolvidas.
3. Transporte de métricas em rede após revisão de privacidade; adiar entre
   dispositivos exigiria tabela com RLS.
4. Classificação advisory vs obrigatória de `ASSESSMENT_REALIZATION_PENDING`
   e atribuições docentes (ambiente só itera obrigatórias).
5. Projecção populacional de impacto para regra de preço nova e entidades
   bancário/avaliação/académico no snapshot, se se quiser impacto além do
   âmbito actual.

### Evidência de cobertura (S7)

| Requisito | Código | Teste |
|---|---|---|
| Distribuição por portal autorizado | `derive-widget-context.ts`, `AppShell.tsx` | `assist-s7-distribution.spec.ts` |
| Mapeamento sem órfãos | `KNOWN_SETUP_FINDING_CODES`, disposições | idem (cobertura total) |
| Contexto/notificação | `assistNotificationLink.ts`, host deep-link | `assist-s7-legacy.spec.ts` |
| Métricas/modalidades/a11y | `operational-assist-session.ts`, host, `AssistExperience.tsx` | `assist-s7-metrics.spec.ts` |
| Regressões existentes | — | closure/experience/session/contextual specs |

Sem homologação visual/HTTP nesta entrega: validação é testes unitários
focados e CI do PR draft.

## Consolidation with #694
Integrated S7 head cd32e09030f5a41a92e30df2b893c5a0b12b75be with engineering head 4f1a07907b5cb3f4e36f53e13607dee497958beb. Preserve canonical transactional assignment route and dispatcher from #694; enum migration identical. Installed hardened recipient resolver verified in both environments. The presentation maps only exact assignment codes supported by SQL; it sends snapshot's actual year UUID and distinguishes zero new notifications from delivery confirmation. No added permissions, no historical replay. UI and aggregate metrics remain local; effective composite/DP/Financeiro-only authorization, prospective rule impact, historic import adoption, HTTP/browser/performance and legacy retirement remain explicit gates. CI must validate the combined head.

## Fecho definitivo — redundâncias legadas (frente B)

Verificação na head consolidada `b5907c9` (consumidores por `search_code` na
branch default confirmados ficheiro a ficheiro nessa head, mais grep nos
snapshots S7/fecho; sem clone). Remover componente não remove dados: nenhuma
alteração a SQL, RLS, autorização, escritores ou workflows.

| Redundância | Paridade (evidência) | Decisão |
|---|---|---|
| `SistemaStatusModal` | Sem consumidor de código (só docs/inventário de tema); único chamador do modo `embedded` de `SistemaStatusContent`. A superfície canónica é `admin/configuracoes/sistema` + host/fila. | **Removido**; `embedded`/`closeGuardRef` retirados de `SistemaStatusContent` (o resolvedor local fica só como fallback sem host, na página do Estado). |
| Re-export `admin/configuracoes/_components/ContextualResolution.tsx` | Único importador era `SistemaStatusContent`; implementação partilhada em `components/escola/settings/ContextualResolution`. | **Removido**; import directo da implementação partilhada. |
| `NeedsAcademicSetupBanner` | Sem consumidor de código (só docs antigos); levava para outra tela. Coberto pelo cartão do hub de configurações, Estado da escola e sugestão ambiente. | **Removido**. |
| `MissingPricingAlert` + sugestão ambiente de preços | Painel tem evidência por classe/curso, estado indisponível e leitura de ano não activo que o ambiente (cooldown, um candidato, só ano activo) não garante — sem paridade para apagar o painel. Mas os dois podiam empilhar a mesma pendência e o «Mais tarde» do painel não persistia. | **Mantido, deduplicado**: com painel visível e accionável, o ambiente não sugere `FINANCE_PRICING_MISSING`/`FINANCE_ZERO_PRICE_REVIEW`; «Mais tarde» usa o adiamento persistente existente (actor/escola/ano/pendência), partilhado com ambiente/host. Sem painel, o ambiente continua rede de segurança. |
| `FinanceiroAlerts` (tabela legada `notifications`) | Sem paridade com o sino (`notificacoes`, por utilizador): `notifications` é por papel e tem escritores activos (ex.: rejeição de candidatura, matrículas em massa, importação). Apagar a apresentação perderia alertas reais e a acção «marcar como lida». | **Mantido. Bloqueio ChatGPT/dados**: migrar escritores para `notificacoes` (ou ponte) e só depois retirar leitura/escrita do cliente; tabela e RLS fora desta frente. |
| `SistemaStatusContent` vs. `admin/configuracoes/page.tsx` | O hub não é só resumo: é entrada do wizard de configuração académica, próximo passo e `SettingsHub`; o Estado é a lista/fila de pendências. O cartão-resumo do hub duplica áreas/etapas, mas removê-lo tira a entrada «Ver pendências» e o contexto do wizard sem homologação. | **Mantidos. Bloqueio**: decisão de produto/homologação visual sobre fundir cartão do hub com Estado; sem expansão nem redesenho nesta frente. |
| `getOperationalBlockerLink`/`getOperationalBlockerAction` | Já delega nas disposições (`workspace`/`dependency`/`information`); o resto é destino de fallback para códigos contextuais sem host (onboarding público, workspace de currículo, Estado em leitura) e acções `auto` usadas pelo wizard. As disposições contextuais não têm `path`. | **Mantido. Bloqueio**: paridade exige acrescentar destinos de fallback à disposição canónica e migrar os três consumidores + wizard, com testes de destino por código — mudança de contrato de apresentação a validar com homologação, não remoção cirúrgica. |
| Painéis sobrepostos a `useAcademicActionSummary` | Aprovações (reaberturas/planos/documentos/provas/fechos) são domínio distinto das pendências de configuração; `useOperacoesPendencias` já consome as contagens partilhadas quando disponíveis e só faz fetch próprio como fallback. `OperationalFeedSection` é actividade, não resolução. | **Mantidos** — função distinta, sem duplicação de diagnóstico comprovada. |
| Empilhamento de faixas (`AcademicContextBanner`, `MaintenanceBanner`, `PortalActionBanner`, painel de preços, `FinanceiroAlerts`, feed) | Cada faixa tem fonte e acção próprias; só a duplicação preços painel+ambiente era a mesma pendência (tratada acima). Orçamento visual comum é decisão de design system. | **Mantido. Bloqueio**: homologação visual/design para orçamento de faixas; nenhuma faixa removida sem paridade. |
| `ConfigHealthBanner` | Consumidor activo no super-admin (`SchoolsTableClient`), fora dos portais da escola. | **Mantido** — não é redundância do Assist. |

Testes: `tests/unit/assist-final-legacy.spec.ts` (ausência dos ficheiros
removidos, nenhum import pendurado nas superfícies tocadas, superfícies
canónicas ligadas: host/fila no Estado, painel de preços com adiamento
persistente e marcador anti-duplicação, ambiente a respeitar o painel).
Sem homologação visual/HTTP nesta frente.

## Fecho definitivo — preview, homologação e validação (frentes A/C)

Branch `feat/assist-final-closure` sobre a head consolidada `b5907c9` da
PR #694. Sem SQL, RLS, autorização, escritores, workflows, polling,
Realtime, replay ou dependências novas.

### Preview populacional no preçário geral

`PropinasPrecosClient` mostra, dentro do modal de criação e antes de
guardar, o âmbito populacional de cada regra nova (regra padrão e classes
sem regra própria, incluindo massa, uma linha factual por classe),
reutilizando `fetchFinanceiroNewRuleImpact` e o contrato existente
`get_school_new_price_rule_impact` sem alterações, e os componentes
`AssistLoading`/`AssistErrorState`/`AssistImpactPreview`. Apenas
`covered_classes`/`active_enrollments` do contrato são apresentados —
populações de âmbitos diferentes nunca são somadas e zero só aparece com
resposta completa. Estado indisponível degrada com «Verificar novamente» e
nunca bloqueia guardar (a criação `create_only` é revalidada pelo escritor
existente). Se já existir regra no âmbito exacto, não há preview: a
mensagem aponta para a lista de regras padrão. Lógica pura em
`lib/financeiro/new-price-rule-preview.ts`, testes em
`tests/unit/new-price-rule-preview.spec.ts` (12).

### Homologação de percursos e validação

Matriz percurso → evidência executável (suites focadas sobre a head +
auditoria de código; nenhum percurso com sessão real declarado homologado —
HTTP autenticado/visual é frente ChatGPT/David): popover taxa de
rematrícula, modal preços/bancário, workspace multi-entidade, ambiente
discreto, fila com adiamento, encaminhamento Financeiro/Secretaria/Direção,
clique na notificação `?assist=<code>` a abrir o host no lugar, navegação
entre portais/contextos, confirmação após revalidação com antes/depois e
preservação de contexto/refresh. Desvios corrigidos nesta frente (só
apresentação/testes): popover a fechar formulário sujo com guarda antiga,
rótulo da fila a revelar o adiamento, retry do deep-link de notificação,
adiamento a gravar no escopo canónico do snapshot (sobrevive a refresh com
rota slug), alvos <44px e foco visível nos resolvedores/banner/sino/Dialog,
labels bancários e `aria-describedby` da taxa, copy sem «ofertas», Dialog
«Fechar», reduced-motion e métrica de abertura ambiente. Testes novos em
`tests/unit/assist-final-homologation.spec.ts` (7); suites focadas do
Assist: baseline 87/87 → 94/94 após correções (frente C), mais 12/12 do
preview (frente A) e 6/6 de legados (frente B), corridos localmente sobre
árvores montadas da head. Typecheck completo e CI ficam para o PR draft.

### Dependências restantes para a consolidação final (ChatGPT/David)

Autoridade efectiva KLASSE ID, segurança, HTTP autenticado ponta-a-ponta de
todos os percursos (gravações, encaminhamento com notificação real,
refresh com adiamento), homologação visual 320/390/768/1280 e
teclado/leitor de ecrã reais, performance, migração dos escritores da
tabela legada `notifications`, destinos de fallback na disposição canónica
para retirar `getOperationalBlockerLink`, decisão sobre cartão do hub vs.
Estado da escola e orçamento visual de faixas, transporte de métricas após
revisão de privacidade e integração final das PRs.

## Consolidated final closure
Integrated #704 head bda3428d0255dd5d9ed918c3108cfe1b1005ea67 over #694 b5907c9ef40b9f8be0f3365613e10cc3a313f28f. Corrected the common failure of three parent workflows: reading lastReadiness.current during React render. Rendered evidence now uses state; no lint suppression. Popover guard updates after commit. Preview requests and displayed results are scoped to actor epoch and setup revision; the general price editor pins actor, school and session on open and each bulk write checks the original epoch. Preview remains informational in general configuration, while contextual Assist requires a verified impact. No migration, RLS, shared workflow or infrastructure changes in this integration. Legacy notifications still have active consumers; preserve them rather than silently discard data. Full Identity Core authority cutover belongs to #690; current Assist preserves existing authority and must be tested against actual permitted/denied roles. Authenticated HTTP, browser and representative performance still require runtime evidence.
