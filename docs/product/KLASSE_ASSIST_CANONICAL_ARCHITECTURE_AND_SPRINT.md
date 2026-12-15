# KLASSE Assist — arquitectura canónica e sprint de implementação

**Data:** 14/12/2026  
**Branch:** `refactor/canonical-operational-assistance` (base main)  
**Estado:** proposta de produto e auditoria estática; implementação, homologação e promoção pendentes.  
**Nome de trabalho:** KLASSE Assist. Não implica nova marca, chatbot ou serviço de IA.

## 1. Problema e objectivo

- A Direção perde o contexto de navegação em algumas rotas partilhadas do Financeiro, incluindo a sidebar. Reutilizar um módulo não deve implicar mudar de portal.
- O Zinga reporta pendências de turmas sem propinas mesmo depois de configurar o preçário mensal. Matrícula, rematrícula, vencimento, emolumentos e início financeiro devem ser diagnosticados separadamente. O estado efectivo dos preços e das funções instaladas ainda precisa de confirmação read-only; não assumir que a causa observada no código é a causa exclusiva em produção.
- O Radar actual deve evoluir de uma lista de problemas para assistência operacional accionável: o que falta, quem é afectado, qual operação fica limitada, como resolver.
- O mesmo resolvedor deve poder abrir a partir do Radar, estado da escola, dashboard, sugestões espontâneas, ajuda inline, popovers e erros de operações. Uma solução por problema, não uma implementação por superfície.
- Autonomia da escola, sem dependência do suporte. IA generativa dispensável na V1; diagnóstico determinístico, baseado nos contratos reais de domínio.

## 2. Auditoria da main e inventário de reutilização

Referência da busca de código: d5e6770eddb4b596ebc0f94c187b70c45f65bb9f. Leituras adicionais da main realizadas na mesma sessão; revalidar o HEAD e as PRs concorrentes antes de implementar.

| Componente | Papel | Decisão |
|---|---|---|
| `klasse_private.school_operational_readiness_core` | Diagnóstico de configuração institucional | Preservar e reconciliar |
| `school_setup_metrics_core`, `get_school_setup_overview`, `get_setup_state`, `get_school_operational_readiness` | Núcleo e adaptadores SQL | Reutilizar; não duplicar scans |
| `apps/web/src/lib/api/loadSchoolSetup.ts` | Leitura consolidada do setup | Reutilizar |
| `apps/web/src/lib/setupStateContract.ts` | Contrato, mensagens, gravidade, agrupamento, owner e projecção | Expandir |
| `apps/web/src/lib/setupStateClient.ts` | Cache 10 s, in-flight, aliases, auth epoch, navegação de blockers | Reconciliar e reutilizar |
| `apps/web/src/lib/setupContextualResolution.ts` | Mapeamento código → resolvedor | Fonte única do mapeamento |
| `apps/web/src/app/escola/[id]/(portal)/admin/configuracoes/_components/ContextualResolution.tsx` | Dispatch de resolvedores, lazy loading | Extrair para composição partilhada, sem duplicar |
| `SistemaStatusContent.tsx` / `SistemaStatusModal.tsx` na mesma pasta | Estado da escola e host actual | Passar a consumir host/contrato comum |
| `apps/web/src/components/financeiro/PendingPriceResolution.tsx` | Resolução de preços | Expandir o existente |
| `apps/web/src/lib/financeiro/pending-price-resolution.ts` / `PriceRuleFields` / `saveFinanceiroPriceRule` | Agrupamento, formulário, mutação e escritor cliente | Reutilizar |
| `apps/web/src/components/feedback/FeedbackSystem.tsx` | Toast accionável, OperationalAlert, RadarOperacional | Reutilizar, não adicionar outro stack |
| `apps/web/src/components/layout/klasse/AppShell.tsx` | Shell, contexto, sessão e overlays existentes | Ponto de composição transversal nos portais compatíveis |
| `PortalActionBanner` e filas de domínio existentes | Alertas e operações | Adaptar sem misturar fila transaccional com setup |
| `apps/web/src/lib/assistant/derive-widget-context.ts` | Classificação de rota | Expandir para contextos exactos |
| `AiChatWidget`, `assistant-suggestions.ts`, `action-registry.ts`, `actions-v2.ts`, `permission-registry.ts` | Assistência conversacional e acções existentes | Reconciliar referências; não criar segundo assistente visível |
| `apps/web/src/lib/navigation.ts`, `directionNavigation.ts`, `sidebarNav.ts` | Rotas canónicas e apresentação da Direção | Consolidar sem alargar autorização |

Documentação relacionada: [consolidação de setup](SCHOOL_SETUP_CONSOLIDATION_20261207.md), [SSOT financeiro](FINANCEIRO_TAXAS_PROPINAS_SSOT_20261207.md), [performance de setup](../performance/school-setup-sprint3.md), [standardização UI](KLASSE_UI_STANDARDIZATION_20261121.md).

### Resolvedores já disponíveis

O componente ContextualResolution já possui 11 tipos: prices, financial-start, teachers, timetables, banking, evaluation, assessment-realization, council-minutes, calendar, curriculum e academic. Usa imports dinâmicos para componentes existentes. Avaliar a disponibilidade e autorização efectiva de cada tipo em cada portal; presença no código não prova funcionamento HTTP. Preservar close guards, formulários não guardados, conflitos de versão e confirmação de operações.

## 3. Findings e riscos

### P0 — diagnóstico financeiro divergente

- `resolveTabelaPreco` usa `financeiro_resolver_preco_v1` e restringe o ano do contrato; sem fallback para outro ano. A prontidão usa o mesmo resolvedor por oferta.
- `findClassesSemPreco` lê classes e tabelas, usa `choosePrice` e classifica matrícula/propina como <=0; não trata confirmação de gratuitidade, vencimento e rematrícula com a mesma semântica. Converte null em zero. A leitura por classes não é necessariamente a mesma cobertura das ofertas de turmas do ano.
- `/api/financeiro/missing-pricing` chama `get_classes_sem_preco` com order/limit e usa fallback TypeScript em caso de erro. A definição histórica de 20260308000005 consulta regra específica curso+classe e devolve nomes/tipo, não id; há alterações posteriores. Confirmar assinatura, ordenação, guardas e definição instalada, não inferir estado hosted pela migração histórica.
- `/api/financeiro` usa directamente `findClassesSemPreco`. `MissingPricingAlert` tem texto genérico, esconde falhas como lista vazia e não é a projecção do diagnóstico canónico. Contagens limitadas não podem ser anunciadas como totais.
- `priceResolutionReason` espelha classificação SQL em TypeScript; pesquisa encontrou testes, mas não confirmou necessidade de runtime. Remover se obsoleto ou restringir a validação de apresentação, não manter como autoridade de diagnóstico.
- A migração `20280128000300_school_setup_resolution_snapshot.sql` já projecta preços, dia de vencimento, gratuidade e início financeiro. O contrato actual `SetupPriceTarget` só distingue preco/gratuidade; ampliar a projecção, não criar tabela de pendências.
- Resolver propina, matrícula, confirmação/rematrícula e emolumentos separadamente. Uma taxa opcional não é blocker universal. Distinguir não aplicável, ausente, valor inválido, zero intencional confirmado e valor válido conforme regras de domínio. Não interpretar automaticamente zero como gratuidade ou null como zero. Emolumentos dependem do catálogo de serviços e da operação seleccionada. Não inventar preços nem datas.
- A política de gratuidade de matrícula/rematrícula exige verificação dos escritores e contratos actuais; não reutilizar automaticamente a flag de propina zero para outras taxas.
- Manter precedência e escopo exactos do resolvedor existente, incluindo regra partilhada e controle de versão. O resolvedor deve mostrar todas as ofertas efectivamente afectadas antes de alterar uma regra comum.

### P0 — fuga de navegação

- `MissingPricingAlert.tsx` usa `buildPortalHref(escolaId, "/financeiro/configuracoes/precos")`, sem contexto da Direção.
- `actions-v2.ts` contém destinos financeiros fixos, por exemplo `finance:open_radar`.
- `buildContextualPortalHref` já adapta caminhos em contexto /operacoes; `directionNavigation.ts` preserva apresentação com actor e escola verificados. Reconciliar ambos, inclusive links legados, destino canónico existente, deep links, redirects, acções rápidas, sidebar, breadcrumbs e retorno. Não confundir shell visual com autorização.
- Conservar escola, sessão/ano lectivo e somente filtros relevantes. Não transportar IDs ou queries de outra entidade/escola. Testar também acesso directo de Financeiro e Direção Pedagógica para não lhes atribuir sidebar/permissões de DG.

### P1 — identidade, ano e cache

- O cliente actual `fetchSetupState(escola)` não envia ano explicitamente e usa chaves centradas na escola, embora a API aceite ano.
- Reutilizar uma única cache autoritativa de cliente, com chaves actor + tenant + ano/sessão + escopo/capacidades relevantes; invalidar em troca de conta, revogação, área e mutações. Descartar resultados de gerações antigas, inclusive resposta que chega depois da invalidação.
- Rever autorização efectiva KLASSE ID (perfis compostos e delegações) e guardas SQL/HTTP antes de expandir consumidores. UI/cache nunca autorizam mutações. Não entregar payload financeiro completo a professor/aluno/DP sem capacidade; usar projecções permitidas.
- Não usar service role para contornar RLS; verificar EXECUTE, SECURITY DEFINER, search_path e isolamento. Estado indisponível/forbidden não é estado resolvido. Manter handoff público token-bound e CRM autorizados por contratos próprios.

### P1 — Fragmentação de assistência

O assistente, os registries V1/V2, Radar, Setup e banners têm funções sobrepostas de apresentação. Reconciliar a referência a um resolvedor sem fundir indevidamente catálogos de navegação e operações conversacionais. Eliminar código apenas após inventário de consumidores e testes. Não criar um terceiro catálogo independente de resolvedores.

## 4. Arquitectura alvo

```text
Fontes e escritores de domínio (PostgreSQL/RLS/RPC)
  └─ diagnóstico canónico por domínio
       └─ prontidão/overview + projecções autorizadas de operações
            └─ setupStateContract / cache existente, escopo actor-escola-ano
                 └─ composição transversal no AppShell/host existente
                      ├─ Radar / Estado da escola / Dashboard
                      ├─ sugestão discreta / inline / popover
                      ├─ painel voluntário de pendências
                      └─ erro de operação com código accionável
                           └─ contextualResolution / ContextualResolution
                                └─ formulário e escritor existentes
                                     └─ revalidar → confirmar resolução
```

Um contrato por domínio, uma projecção de pendência e um resolvedor por problema. Múltiplos pontos de entrada. Prontidão institucional não é dívida, fila de pagamentos, prazo individual ou conclusão de actividade académica: projectar eventos de domínio já existentes sem fazer do overview um monólito que consulta tudo em cada navegação.

Contrato lógico proposto, a adaptar ao contrato existente (não é nova tabela nem segundo registry): code estável + identidade do escopo/oferta + escola e sessão verificadas + estado + gravidade + operação afectada + actor responsável + mensagem accionável + referência ao resolvedor existente e parâmetros mínimos. Separar diagnóstico factual de texto de apresentação. Identidade de deduplicação deve distinguir ofertas quando necessário; não confundir duas pendências com o mesmo code. Dependências podem agrupar/suprimir sugestões derivadas na UI sem apagar o diagnóstico.

Política de apresentação: relevância pelo contexto exacto, uma sugestão visível por vez, cooldown/adiamento por actor/escola/ano/pendência, não mostrar durante pagamento/lançamento/edição/overlay activo, não roubar foco, não apresentar acção não autorizada. Adiar não altera o estado operacional. Preferências de apresentação inicialmente locais e não sensíveis; não persistir dados de aluno nem criar nova tabela sem necessidade demonstrada.

Host único de resolução: resolver a partir de qualquer superfície usando o mesmo componente, sem drawers aninhados. Se já existe overlay, reutilizar o host ou abrir depois de fechar com protecção de alterações não guardadas. Carregar snapshot detalhado só quando necessário; validar actor/tenant/ano e versão no servidor antes de abrir/escrever. Após guardar, invalidar as leituras afectadas e confirmar o estado; falha de revalidação mantém pendência como não confirmada.

## 5. UX: Ambient Assistance, não chatbot genérico

Referências de linguagem visual: Linear, Stripe, Notion, Vercel (não copiar marcas nem layouts). Nativo do KLASSE, discreto, rápido e sofisticado.

| Superfície | Uso |
|---|---|
| Ambient Assist | Sugestão breve espontânea após navegação estável, sem roubar foco |
| Contextual Popover | Próximo ao controlo relevante, acessível por teclado |
| Inline Assist | Explicar pré-requisito de uma operação |
| Painel de assistência | Consulta voluntária e lista agrupada |
| Resolver Drawer / host | Trabalho efectivo, reutilizando formulários |
| Erro operacional | Código de domínio e CTA contextual se autorizado |
| Radar e dashboard | Visão consolidada, sem diagnóstico duplicado |
| Guided tour (futuro) | Formação e descoberta voluntária |

Exemplo ilustrativo, não representa dados verificados do Zinga:

> **Uma configuração por concluir**  
> As propinas estão definidas. Falta configurar a taxa de rematrícula para permitir a confirmação de matrícula quando esta taxa é obrigatória.  
> Financeiro · 2026/2027  
> Mais tarde | Resolver agora

Mensagens curtas em português de Angola, explicam o impacto real e nunca prometem que toda a escola está bloqueada. Não apresentar percentagens artificiais de prontidão; usar critérios verificáveis, separar checklist académico, prontidão operacional e actividades em curso.

Design tokens: Sora, Geist Mono quando aplicável; texto base text-sm; verde #1F6B3B para marca/títulos; dourado #E3B23C para acções/activo; slate-950 #020617 na sidebar; rounded-xl e badges rounded-full; sombra suave; iconografia Lucide 20px sidebar/16px botões, texto nos botões desktop. Usar os componentes e tokens semânticos já existentes, validar contraste AA e temas. Sem mascotes, gradientes de IA, badges decorativos, chat obrigatório, pop-ups intrusivos, animações exageradas ou padrões étnicos em UI. Movimento de 150–250 ms como proposta, respeitar reduced motion; foco, Escape, retorno de foco, touch e leitores de ecrã. Mobile professor/aluno prioritário, sem sobrepor operações críticas ou ocupar todo o ecrã sem necessidade.

## 6. Dependências e infra

Inventário do package.json auditado: Radix Dialog ^1.1.15, Framer Motion 12.38.0, Vaul ^1.1.2, TanStack React Query 5.90.21, Lucide React ^0.562.0, SWR ^2.4.1, Sonner ^2.0.7 (devDependencies), React Hot Toast ^2.6.0 (devDependencies). Revalidar versões no HEAD de implementação.

- V1: usar FeedbackSystem (toast com action, OperationalAlert, Radar), ModalShell/host existente, Vaul onde já adoptado, Framer Motion apenas se útil, Lucide e design system. Não instalar nova biblioteca de toast.
- Avaliar `@radix-ui/react-popover` como única dependência nova candidata se os primitives existentes não satisfizerem ancoragem/acessibilidade. Não instalar por antecipação. [Radix Popover](https://www.radix-ui.com/primitives/docs/components/popover).
- Floating UI directo somente se requisito concreto não for resolvido com Radix: [Floating UI](https://floating-ui.com/). Não instalar ambos como soluções paralelas.
- Driver.js apenas em fase futura de formação voluntária: [Driver.js](https://driverjs.com/).
- React Query já instalado: considerar migração da cache existente somente com benefício mensurado e remoção da cache redundante; não introduzir segunda cache. SWR não deve ser uma terceira implementação.
- Não adoptar plataformas externas pagas de digital adoption (Intercom, Pendo, WalkMe, Appcues) nesta fase.
- Sem IA/LLM, banco vectorial, Redis, workers adicionais, polling, Realtime, WebSockets ou novas subscrições. Aproveitar Supabase/PostgreSQL e Cloudflare actuais. Sem chamadas IA no caminho proactivo; widget conversacional existente pode continuar separado sob as suas próprias flags e autorização.
- Licenciamento incremental alvo: zero. Permanência no plano Supabase actual de US$25/mês e nos limites Cloudflare é meta, não garantia. Custo real depende de carga e deve ser medido. Nenhum upgrade sem decisão explícita.
- Meta de tráfego: não emitir pedido de prontidão por cada página/componente, deduplicar leituras simultâneas, actualizar por eventos/mutações relevantes; resumo e snapshot detalhado separados quando suportado pelo contrato existente. Medir baseline/after de chamadas, payload, p50/p95, EXPLAIN (ANALYZE, BUFFERS) em dados sintéticos representativos, bundle e impacto em rotas frias/quentes. 100 escolas x 20 funcionários x 5 leituras/dia = 10.000/dia (300.000 em 30 dias) apenas cenário de capacidade, não previsão nem benchmark.

## 7. Sprint — execução incremental

Sprint único de consolidação com entregas pequenas e gates; não abrir implementação paralela para cada superfície. Estimativas de calendário ficam por definir após auditoria runtime; não são promessas.

| ID | Prioridade | Trabalho | Dependências / critérios de aceitação |
|---|---|---|---|
| S0 | P0 | Reconciliar main e PRs abertas; inventariar consumidores, SQL hosted, grants, versões e preços do Zinga (read-only) | Matriz consumidor → contrato → escritor → autorização; causa do alerta confirmada ou explicitamente não reproduzida; baseline |
| S1 | P0 | Corrigir navegação Direção/Financeiro | S0; CTA de preço, destinos assistant, menus, links e redirects canónicos; shell, ano e retorno preservados; sem alterar acesso de DP/Financeiro |
| S2 | P0 | Reconciliar diagnóstico de preços | S0; mesmo resolvedor por oferta/ano; endpoints antigos como adaptadores quando necessários; eliminar classificação divergente; indisponível explícito |
| S3 | P1 | Separar propinas, vencimento, matrícula, rematrícula, emolumentos e início financeiro | S2; confirmar regras dos escritores; ausência vs zero intencional vs não aplicável; não criar dívidas; snapshot e contagens consistentes |
| S4 | P1 | Consolidar contrato, cache e escopo KLASSE ID | S0/S2; actor/tenant/ano/capacidade; revalidação e descarte de respostas antigas; autorização server-side e projecções mínimas |
| S5 | P1 | Extrair host de resolução transversal e reconciliar registries | S3/S4; reutilizar ContextualResolution e os 11 tipos; sem formulários/escritores duplicados; close guards; lazy loading |
| S6 | P1 | Assistência contextual no AppShell, usando FeedbackSystem | S1/S4/S5; sugestão discreta, inline/erro, painel e Radar a partir da mesma referência; evitar dois assistentes visíveis e notificações repetidas |
| S7 | P2 | Migrar entradas restantes e retirar caminhos obsoletos | S6; inventário de consumidores comprovado, sem quebra de contratos legados; não migrar portais sem capacidades homologadas |
| S8 | P0 gate | Homologação integral, CI e promoção coordenada | Todos os itens de V1; testes positivos/negativos; segurança, performance e visual; migração incremental se necessária, sem replay |

### Ordem e limites do MVP

Primeiro corrigir o defeito que afecta o Zinga e a navegação. MVP em Direção/Financeiro/Secretaria conforme capacidades reais; validar DP estritamente académico. Professor, aluno, Super Admin e parceiro entram de forma incremental com projecções próprias, sem ampliar acesso. Currículo, professores, horários e calendário devem reutilizar resolvedores existentes; não expandir todos os domínios por obrigação do sprint. Guided tours, IA conversacional nova, configuração remota de campanhas e analytics externos ficam fora de escopo.

### Matriz de testes obrigatória

- Preço anual: regra específica, classe, curso e geral; precedência, duplicidade, oferta sem regra, preço apenas mensal, matrícula ausente, rematrícula ausente, emolumento opcional, zero confirmado/não confirmado, vencimento inválido; ano anterior não pode satisfazer o actual; cobertura sem falsos positivos e sem contagem truncada.
- Verificar escritor financeiro canónico com versão concorrente, idempotência e regra partilhada; revalidação pós-save; nenhuma geração retroactiva, alteração de pagamentos históricos ou preço inventado.
- Navegação real com JWT: Direcção-Geral, Financeiro, Secretaria, DP, professor, aluno e perfis compostos quando aplicáveis; escola A/B, sessão revogada, delegação revogada, troca de conta e ano durante fetch. Testar deeplink, back/forward, reload, troca de área e slug/UUID.
- Acesso negado a dados/resolvedores/escritores sem capacidade, incluindo chamadas directas a API/RPC. Testar handoff token-bound/CRM se adaptadores afectados. Não usar dados reais de alunos.
- Visual Storybook/harness ou Playwright existente: desktop/mobile, tema claro/escuro, foco/teclado/reduced motion, um overlay, sem perda de formulário, sem sugestão durante operações críticas; adiar e reabrir; erro HTTP não desaparece como sucesso.
- Performance: baseline/after de SQL, rede e bundle; não introduzir consultas duplicadas, polling, assinaturas ou N+1 por turma/aluno. Limites quantitativos finais definidos a partir do baseline, não de estimativas fictícias.
- Teste de equivalência entre Radar, Estado da escola, dashboard e sugestão, com o mesmo código/escopo/contagem e o mesmo resolvedor. Confirmar que correção elimina pendência apenas após revalidação do servidor.
- CI direccionado durante desenvolvimento, validação integral obrigatória antes de merge; sem modificar migrações históricas nem executar replay. Reconciliar com main, validar migração incremental em homologação, JWT HTTP reais e deploy Cloudflare coordenado. Nenhuma alteração em produção nesta etapa documental.

## 8. Definition of Done

- A Direção mantém a apresentação em todas as rotas partilhadas homologadas.
- O Radar distingue taxas e impacto operacional; dados configurados não produzem pendência falsa.
- Uma fonte efectiva por diagnóstico e um resolvedor por problema; consumidores antigos compatíveis ou removidos após prova de ausência de uso.
- Cada CTA usa a mesma referência e formulário/escritor; nenhum novo caminho privilegiado.
- Sugestões relevantes, acessíveis, sem interrupção, sem IA ou serviço novo.
- Estados de erro, desconhecido, não aplicável, pendente e resolvido distinguíveis.
- Testes de isolamento, revogação, concorrência, cache, regressão, navegação e visual aprovados; métricas e CI registados.
- Promoção coordenada, sem replay nem upgrade de plano implícito.

## 9. Decisões e questões pendentes

Decisões de desenho propostas: nome KLASSE Assist, Ambient Assistance, V1 sem IA, nenhuma nova infra, preferência por dependências existentes e Radix Popover como candidato condicionado. Validar com produto antes de introduzir dependência ou alterar semântica de taxas. Não assumir que Maya existe no repositório: pesquisa anterior não identificou implementação com esse nome.

A auditoria foi estática. Falta confirmar estado actual hosted do Zinga, definições e grants SQL, PRs concorrentes, regras de gratuitidade de matrícula/rematrícula, comportamento visual e medições de carga. Nenhum teste executado nesta intervenção documental, nenhuma alteração de código, migração, merge ou deploy autorizada por este documento.

## Inline Resolution — complemento de UX

Campos simples devem aparecer dentro da própria pendência, com rótulo instrutivo ("Insira o valor…"), moeda/unidade, validação e acção Guardar apenas quando existe edição. Nunca guardar automaticamente ao digitar. O Radar é uma superfície, não um escritor. Primeira entrega: valor global do serviço de rematrícula activo; catálogo e Radar partilham a operação de preço no endpoint existente, com actualização de um único campo e comparação do valor anterior, escola, código e estado activo. Não activa serviços nem cria cobranças. Para taxas próprias de matrícula/rematrícula, apresentar escolha explícita de âmbito; não inferir regra global a partir de contagens, não inventar confirmação de gratuidade de matrícula. Campo por oferta/regra será extraído do editor canónico após homologar impacto de herança, controlo de versão e ausência de efeitos retroactivos. Sem nova biblioteca ou API exclusiva do Radar.

## Contextual Resolution — política de apresentação adaptativa

Decisão de produto: resolução contextual é o mecanismo; Inline Resolution é somente uma modalidade, não uma regra universal. A decisão está centralizada em setupContextualResolution.ts, reutilizando o mapeamento existente de códigos para os onze resolvedores. O contrato de taxas continua a projectar os factos do PostgreSQL. Não criar um segundo motor de diagnóstico ou autorização.

| Modalidade | Critério | Primeira aplicação |
|---|---|---|
| Inline | Campo inequívoco, âmbito conhecido, alteração explícita e simples de compreender | Serviço global de rematrícula activo; risco médio por atingir o catálogo da escola |
| Popover | Pequena escolha ancorada, contexto suficiente, sem dependências complexas | Reservado; não instalar bibliotecas nem promover fluxos sem candidato e validação de foco/mobile |
| Modal / Drawer | Formulário delimitado, revisão e validações do domínio | Preços (inclui regras partilhadas), dados bancários |
| Workspace | Operações com múltiplas entidades, etapas, dependências ou impacto elevado | Currículo, horários, professores, início financeiro, calendário, avaliação, actas, setup académico |

O host utiliza a mesma implementação de ModalShell, com dimensão de workspace de altura completa para resolvedores complexos. Não é uma nova página, nem outro modal aninhado. O Estado da Escola embutido preserva a apresentação inline do workspace já existente. Para matrícula/rematrícula por regra específica ou serviço inexistente, reutilizar o destino contextual do editor/catálogo existente; nenhum campo global inferido de contagens.

A política é UX: risk e confirmation não concedem capacidade nem garantem uma confirmação de domínio que o escritor ainda não implemente. Escritores/guards reais são a autoridade; confirmação explícita e escopo devem ser homologados por operação. O campo inline é permitido apenas no contexto anual compatível; cancela callbacks obsoletos ao desmontar e utiliza identificador acessível único. Não introduzir IA, polling, novos serviços ou tabelas. Popover, assistência proactiva e expansão para os restantes portais permanecem incrementais.

## S6/S7 — assistência ambient e distribuição inicial

Piloto conservador na Direção: listas de professores e turmas e visão geral académica. Contextos exactos, nunca por prefixo. A sugestão lê o mesmo setupStateClient depois de 2,4 s sem interacção, com janela de leitura de 5 minutos por contexto e de apresentação de 30 minutos por actor/escola/ano, limites de memória e supressão da mesma pendência na sessão do shell. Sem polling nem novos endpoints. Só findings pendentes do readiness real, com snapshot suficiente, pertencentes à escola e relevantes à página. Reutiliza FeedbackSystem e o host; não escreve nem abre modal automaticamente. A superfície não rouba foco, respeita movimento reduzido, permite adiar e desaparece ao interagir fora dela, navegar, invalidar estado, trocar identidade ou ano, ou abrir os overlays institucionais. Notificações normais têm precedência.

Radar e Estado da Escola permanecem consumidores; o alerta de preços no Financeiro partilhado abre o host quando disponível, preservando a navegação e respeitando consulta histórica. Sem segunda sugestão ambient nesses ecrãs. Janelas de rematrícula ficam fora da activação espontânea: o setup geral não comprova a elegibilidade financeira no ano de destino; a resolução inline do serviço global continua no Radar. Não inferir essa pendência de propinas. Pagamentos, notas, formulários de edição e perfis ainda não homologados permanecem excluídos. Assistência voluntária global e expansão para outros fluxos dependem de evidência autorizada e testes de experiência. Validar viewport mobile, foco, operações em curso, throttling e custo real antes de promoção.

## S7.1 — Operational Coverage Audit

Inventário estático e matriz de cinco dimensões em [KLASSE_ASSIST_OPERATIONAL_COVERAGE_AUDIT.md](KLASSE_ASSIST_OPERATIONAL_COVERAGE_AUDIT.md). Cobertura explícita dos 36 códigos do contrato de configuração auditado e famílias transaccionais/filas observadas. Não constitui homologação nem activação dos restantes portais. Reutilizar leitores/escritores e Q; fechar lacunas por risco antes de promover.
