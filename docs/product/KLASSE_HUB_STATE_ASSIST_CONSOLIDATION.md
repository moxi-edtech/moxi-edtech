# Hub, Estado da escola e Assist — consolidação

Um diagnóstico canónico, um mecanismo de gravação, várias formas contextuais
de resolução. Hub, Estado e Assist apresentam o mesmo snapshot com as mesmas
contagens (`derivePendencyPresentation` sobre `schoolStatusFindings`).

## Antes → depois

| Superfície | Antes | Depois |
|---|---|---|
| Hub | Dois painéis divergentes (pronta/por concluir) contando só obrigatórias; cartões sem estado | Um painel canónico agrupado; cartões com estado real por módulo |
| Entrada para resolver | Hub → Estado → pendência → resolvedor (3 passos) | Hub → fila do Assist no lugar (1 passo), com prévia do que vai ser resolvido |
| Sugestões/permissão | Invisíveis no hub; risco de contar permissão como pendência | Grupos separados: obrigatório, sugestões, acompanhamento, visibilidade, por verificar |
| Módulos sem diagnóstico | Pareciam iguais aos prontos | «Configurar», nunca «Pronta» sem diagnóstico |
| Carregamento do hub | Fetch duplicado (refresh + effect) | Um único carregamento do snapshot |

## Apresentação das pendências

Grupos por significado para a escola, ordem estável do diagnóstico canónico:
obrigatório que bloqueia, sugestões do Assist, acompanhamento académico,
limitações de visibilidade (permissão nunca é pendência) e por verificar
(indisponível nunca é «pronta»). «Escola pronta a funcionar» só com
obrigatório verificado e zero pendências.

## Previews

Prévia da fila no hub (o que vai ser resolvido, com detalhe factual) antes de
abrir; previews antes→depois e confirmações dentro dos resolvedores e da
política financeira mantêm-se nos contratos existentes. Confirmação explícita
só onde há substituição, encargo ou restrição
(`previewNeedsConfirmation`); confirmação pós-reverificação no host do Assist.

## Percursos validados (evidência executável)

| Percurso | Evidência |
|---|---|
| Entrar pelo hub e resolver em sequência | `contextualQueueCodes` + host existente; contagens iguais ao Estado (teste) |
| Entrar pelo Estado | Superfície existente intocada; mesmo `schoolStatusFindings` |
| Sugestão ambiente / notificação `?assist=` | Host existente, sem alteração |
| Adiar / encaminhar / cancelar | Host e resolvedores existentes, sem alteração |
| Ano em consulta | Painel só-leitura, sem acção primária (teste de headline) |
| Sem permissão (taxas) | Grupo visibilidade, não bloqueia pronta (teste) |
| Indisponível | Nunca pronta (teste) |
| Cartões do hub | Estado por módulo derivado do snapshot (teste) |
| Mobile/teclado | Alvos ≥44px, foco visível, `aria-live`, details nativos |

Limites: sem homologação visual/HTTP com sessão real; Estado
(`SistemaStatusContent`, em revisão na #707) ainda não consome
`PendencyOverview` — adopção após integração da #707 para zero sobreposição.
Dependências restantes: atomicidade do onboarding e estado fiscal (David),
contrato aluno/professor e `notifications` legada (ChatGPT/David).

## Decisões de produto codificadas (David, 2026-12-15)

> Hub para configurar; Estado para diagnosticar; Assist para resolver
> contextualizadamente. Faixas e limites: sugestões editáveis, salvo
> restrições legais ou de integridade. Bloquear apenas quando continuar
> compromete dados, segurança ou regras académicas obrigatórias.

### 1. Papéis

`SURFACE_ROLES` em `hubStateConsolidation.ts` é a fonte única: Hub
«Configura a escola, módulo a módulo», Estado «Vê o que falta e porquê»
(sem edição duplicada; resolver delega no Assist no lugar), Assist
«Resolve cada pendência aqui mesmo, sem sair do contexto». Cabeçalho do
hub, painel de pendências, ligação para o Estado e acção primária
(«Resolver agora com o Assist») consomem estes papéis; nenhuma superfície
promete o papel da outra nem conta diferente para o mesmo snapshot.

### 2. Advisory vs. obrigatório

| Classe | Bloqueia pronta/percursos | Pode adiar | Exemplos |
|---|---|---|---|
| Bloqueante (dados) | Sim | Não | Propinas/vencimento, IBAN, início de cobranças |
| Bloqueante (segurança) | Sim | Não | Administrador em falta, portais, estado por verificar pela KLASSE |
| Bloqueante (regras académicas) | Sim | Não | Ano lectivo, períodos, pesos ≠ 100%, currículos, avaliação, horários |
| Bloqueante por confirmar | Sim (autoridade canónica mantém-se) | Não | Código obrigatório sem fundamento registado — nunca reclassificado em silêncio |
| Sugestão (advisory) | Não | Sim | Salas, alunos por matricular, atribuições por completar |
| Acompanhamento académico | Não | Sim | Avaliações por confirmar |
| Visibilidade (permissão) | Não | — | Taxas opcionais sem permissão |
| Por verificar (indisponível) | Impede dizer «pronta» | — | Snapshot não confirmado |

`MANDATORY_BLOCKING_CRITERIA` nomeia o fundamento e a razão em linguagem
simples de cada código obrigatório conhecido; o painel mostra-os. Código
obrigatório novo/desconhecido entra como `bloqueante-por-confirmar` e em
`unclassifiedMandatory` para backend/produto fundamentar ou reclassificar
— a apresentação não contradiz o diagnóstico canónico. Se o servidor
disser «não operacional» com zero obrigatórias (`operationalConflict`),
não se inventa razão nem se declara pronta: dependência registada para o
backend (David) — `operational_ok` tem de reflectir só os três critérios.
A fila do Assist (`contextualQueueCodes`) já só inclui obrigatórias;
sugestões aparecem no painel como opcionais adiáveis e módulos só com
sugestões dizem «sugestão opcional», nunca «pendente».

### 3. Faixas e limites

`LIMIT_CLASSIFICATIONS` classifica uma vez; sugestão editável nunca é
default silencioso (`resolveEditableSuggestion`: sem escolha explícita
não há valor; escolher outro valor nunca bloqueia) e restrição
legal/integridade não é editável e mostra a razão em linguagem simples.

| Limite/faixa | Classe | Editável | Superfície / dono |
|---|---|---|---|
| Capacidade proposta das turmas | Sugestão editável | Sim | Turmas/onboarding; adopção pós-#712, até lá David/backend |
| Dia de vencimento | Sugestão editável | Sim (dia válido) | Propinas/Assist; adopção pós-#708, David/backend |
| Multa, juros, descontos | Sugestão editável (política) | Sim, com preview | Regras financeiras; adopção pós-#712 |
| Propina a 0 Kz | Sugestão editável | Sim, com confirmação | Propinas/Assist; resolvedor existente |
| Pesos somam 100% | Restrição de integridade | Total não; pesos sim | Avaliação/calendário; garantia servidor David |
| Prazos do calendário oficial | Restrição legal | Não | Calendário; perfil oficial, David/ChatGPT |
| Ano lectivo em consulta | Restrição de integridade | Não | Hub/Estado/Assist (razão visível no painel) |
| Taxas por permissão | Restrição de integridade | Não | Hub/Estado; adopção no Estado pós-#707 |
| Alvos de toque ≥44px/foco | Restrição de integridade | Não | Todas; Design System |

Orçamento visual de faixas: só o grupo obrigatório usa faixa de alerta;
sugestões/acompanhamento/visibilidade/por verificar usam faixa neutra e
todas as obrigatórias são listadas na prévia, sem tecto escondido.

### Percursos revalidados

Testes focados 12/12 local: papéis distintos, contagens hub=Estado,
advisory não bloqueia pronta nem módulo, bloqueante só nos três
critérios, obrigatório sem fundamento assinalado sem reclassificação,
conflito `operational_ok` registado sem «pronta» fingida, sugestão
editável sem default silencioso e alterável sem bloqueio, restrições não
editáveis com razão, permissão=visibilidade, indisponível≠pronta,
preview/confirmação só com consequência. Sem homologação visual/HTTP com
sessão real.

## Reconciliação com a main pós-#707 (2026-12-15)

Main `530f95b` (#707 integrada) merged nesta branch sem conflitos (zero
sobreposição de ficheiros). Com a #707 integrada, o Estado
(`SistemaStatusContent`) adopta o `PendencyOverview`: mesmo
`derivePendencyPresentation`, mesmo snapshot, mesmas contagens e headline
que o hub — incluindo sugestões/visibilidade de taxas opcionais, que o
hub agora lê dos mesmos factos (`operationalFeeConfiguration`) que o
Estado. O Estado mantém o detalhe diagnóstico por pendência e delega a
resolução no Assist no lugar (acção primária e resolvedores existentes);
não vira segundo hub de edição. Ligação cruzada por papel: hub →
«Ver estado da escola» (diagnosticar), Estado → «Configurar no hub».
Testes focados 13/13 local (igualdade hub=Estado com taxas incluídas).
Sem homologação visual/HTTP com sessão real; PR em draft.
Checks do head reconciliado verificados sequencialmente; falha de
`full-unit-suite` em diagnóstico (build/typecheck verdes, testes focados
13/13 também contra os contratos da main pós-#707).
