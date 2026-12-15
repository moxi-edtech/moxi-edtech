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
