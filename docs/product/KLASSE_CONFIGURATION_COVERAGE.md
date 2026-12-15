# KLASSE — cobertura de configuração (100% do inventário)

Passada completa de 2026-12-15 sobre `main 6e903ef`: cobrir tudo o que
precisa de configuração, automatizar o automatizável e reduzir fricção, sem
defaults silenciosos nem decisões inventadas pela máquina.

Princípio: um diagnóstico canónico, um mecanismo de gravação, várias formas
contextuais de resolução — resolver no lugar, tudo para o Assist.

## Método (auditável)

Varredura sequencial, com economia de quota após o bloqueio por limite:

1. Enumeração de rotas `page.tsx` em `apps/web/src/app/escola/**`:
   **269 páginas** (236 em `(portal)`, 13 aluno, 13 professor, 2 identity,
   onboarding, direcção, suspensa). Destas, as de configuração são os
   módulos abaixo; as restantes são operação diária (alunos, notas,
   relatórios, impressão), classificadas por área na secção final.
2. Manifesto canónico `CONFIG_MODULES`
   (`apps/web/src/lib/config/configModules.ts`): **15 módulos**, fonte única
   do hub, menu lateral e grelha de estado.
3. Diagnóstico canónico: **41 finding codes**
   (`KNOWN_SETUP_FINDING_CODES`), **11 tipos de resolução** (prices,
   financial-start, teachers, timetables, banking, evaluation,
   assessment-realization, council-minutes, calendar, curriculum, academic).
4. Leitura das páginas de configuração admin (hub, financeiro, identidade,
   comunicação, estrutura, turmas, calendário, avaliação, mensalidades,
   fluxos, exceções, avançado, assinatura, segurança, sistema, sandbox,
   avaliação-frequência), gestão de acessos, documentos oficiais, cobranças,
   fiscal, janelas de rematrícula, slots de horário e onboarding campo a
   campo (5 passos). Operações espelha admin em `configuracoes/**`
   (15 rotas) — mesma configuração, outro portal autorizado.
5. Registo executável em `lib/config/configurationCoverage.ts` +
   teste de guarda `tests/unit/configuration-coverage.spec.ts`: módulo,
   finding code ou rota `configuracoes/**` novo sem classificação faz o
   teste falhar.

## Classes de automatização

| Classe | Significado | Regra |
|---|---|---|
| A | Automático derivado | O sistema já sabe (dado autoritativo); visível e reversível antes de gravar |
| B | Um clique com preview | Sugestão calculável com consequência; preview de impacto + confirmação explícita |
| C | Decisão humana | Preço, data, banca, pessoas, política; nunca inventar, reduzir fricção no lugar |
| D | Dependência backend/produto | Contrato/SQL/RLS/autorização/decisão em falta, registada com dono |

Contagens: módulos **15 (A2 B3 C9 D1)** · rotas extra **17 (A5 B3 C6 D3)** ·
finding codes **41 (B8 C30 D3)**. A maior parte da configuração é decisão da
escola (C) — o ganho está em A/B à volta dela e em resolver C no lugar.

## Módulos de configuração (manifesto canónico)

| Módulo | Área | Classe | Obrigatório | Assist | Fricção / automatização |
|---|---|---|---|---|---|
| Estado da escola (`sistema`) | estado | A | contexto | fila/host | Deteção/revalidação canónicas; permissão em taxas opcionais ≠ pendência (#707) |
| Calendário académico | académico | C | sim | calendar (workspace) | Datas são decisão; perfil oficial MED sugere/valida períodos |
| Avaliação e notas | académico | C | sim | evaluation, assessment-realization | Pesos = 100 com validação imediata (A); modelo recomendado visível |
| Turmas e currículo | académico | B | sim | curriculum, academic | Gerar turmas do currículo com preview; capacidade é sugestão visível/editável (70 proposto, 1–80, nunca default presumido — contrato da #711, preservado na #708) |
| Oferta formativa (`estrutura`) | académico | B | sim | ambiente classes | Preset cursos/classes/disciplinas com diff; duplicado admin/secretaria/operações/onboarding |
| Horários | académico | B | sim | timetables (workspace) | Slots + rascunho com conflitos (B); publicar é C |
| Regras financeiras | financeiro | C | contexto | ambiente finance | Multa/juros/descontos são política; **preview antes→depois + confirmação ao aumentar encargos/restringir acesso (esta passada)** |
| Taxas e propinas | financeiro | C | sim | prices (modal) + preview populacional | Herança visível, bulk e vencimento comum com impacto são B |
| Identidade da escola | conta | C | contexto | banking (IBAN) | Nome/NIF/logo/IBAN pré-preenchidos do registado (A) |
| Assinatura KLASSE | conta | C | contexto | — | Limites do plano derivados na identidade (A) |
| Comunicação | comunicação | C | não | — | WhatsApp/SMS dependem de plano/sessão; estado derivado (A) |
| Matrículas e notas (`fluxos`) | operação | C | contexto | ambiente secretaria | Ano efectivo derivado do calendário (A); janelas/prazos/documentos são decisão |
| Exceções | académico | C | não | — | Derrogações de pauta são decisão pedagógica |
| Avançado | avançado | D | não | — | **Guardava commit vazio e anunciava sucesso; agora honesto sem gravação fingida (esta passada)** |
| Testar fluxo (`sandbox`) | operação | A | não | — | **Fabricava estatísticas/conflitos e «aplicava» sem gravar; agora só dados reais ou indisponível (esta passada)** |

## Rotas de configuração fora do manifesto

| Rota | Classe | Nota |
|---|---|---|
| Hub `configuracoes` | A | Hub configura, Estado diagnostica, Assist resolve no lugar (decisão David 2026-12-15, codificada na #713; PendencyOverview adoptado no Estado pós-#707) |
| `avaliacao-frequencia` | A | Stub órfão → **redirect para Avaliação e notas (esta passada)** |
| `seguranca` | D | Stub «em breve» → **redirect para Avançado (esta passada)**; políticas reais são backend |
| `financeiro/configuracoes/precos` | A | Redirect compatível; cliente morto removido na #708 |
| `financeiro/tabelas-mensalidade` | C | Preçário canónico com herança/bulk/preview |
| `financeiro/cobrancas` | B | Gerar a partir de preços/vencimento definidos; mostrar vencimento antes de gerar por fechar |
| `financeiro/fiscal` | D | Sem estado fiscal autoritativo para Ativação da Escola (etapa fixa) |
| `horarios/slots` (+ operações) | B | Tempos reutilizáveis; rascunho com conflitos |
| `gestao-acessos` (admin/operações) | C | Papéis são decisão; destinatários Assist derivados por papel (A) |
| `documentos-oficiais` | B | Emissão em lote de dados registados |
| `rematricula/janelas` | C | Janela é decisão; taxa com âmbito/confirmação (#707) |
| `onboarding` + alias | C | Ver campo a campo abaixo; atomicidade D (David) |
| `direccao` | D | Transição/perfil oficial; autoridade KLASSE ID é frente ChatGPT/David |
| `aluno/perfil`, `professor/perfil` | C/D | Fora da fence do snapshot; Assist lá exige contrato novo (D) |

## Onboarding campo a campo (5 passos)

| Passo | Campos | Classe | Fricção / automatização |
|---|---|---|---|
| 1 Sessão | nome de exibição, IBAN, ano lectivo, regime avaliativo, início/fim, turnos, períodos (início/término/travar notas) | C | Nome/IBAN pré-preenchidos (A); datas/turnos pré-seleccionados visíveis e editáveis — confirmar que nunca gravam sem o utilizador ver o passo (revisão visual pendente) |
| 2 Regras | frequência (modelo, % mínima), modelo de avaliação e componentes/pesos | C | Modelo recomendado assinalado (B); pesos validados = 100 (A) |
| 3 Matriz | oferta formativa (preset), padrão de nomes, disciplinas por classe, optativas/grupos de escolha por turma | B/C | Preset gera matriz com diff (B); escolhas por turma são decisão (C) |
| 4 Financeiro | matrícula, mensalidade por âmbito, vencimento comum vs por classe/curso | C | Sem default na UI, impacto antes de substituir (#708); dias distintos/atomicidade dependem do contrato backend (D, David) |
| 5 Gerar | resumo por âmbito, gerar estrutura | B | Resumo antes→depois e confirmação; geração reutiliza escritores existentes |

## Finding codes (41) por classe

- **B (8) — sugestão/preview a partir do já configurado:**
  `HORARIOS_SLOTS_MISSING`, `TEACHER_ASSIGNMENTS_MISSING`,
  `FINANCE_ZERO_PRICE_REVIEW`, `FINANCE_PRICING_MISSING`,
  `NO_CURRICULO_DRAFT`, `ACADEMIC_OFFER_CURRICULUM_MISSING`, `NO_TURMAS`,
  `TURMAS_MISSING_DISCIPLINAS`.
- **C (30) — decisão da escola resolvida no lugar** pelo resolvedor/workspace
  canónico: horários publicados, professores e consistência, espelho de
  atribuições, arranque financeiro, IBAN, realização de avaliações, modelo
  de avaliação, ano lectivo e períodos, pesos, perfil MED/oferta oficial,
  currículo publicado, turmas inválidas, onboarding por terminar, cursos,
  regras de cobrança, administrador, alunos, salas.
- **D (3) — fora da escola:** `SCHOOL_STATUS_BLOCKED`,
  `PORTAL_ALUNO_DISABLED`, `PORTAL_PROFESSOR_BLOCKED`.

## Áreas verificadas fora de `configuracoes/**`

- **Banca/métodos:** IBAN na identidade + resolvedor banking (modal);
  métodos de pagamento vivem no financeiro operacional — decisão C,
  validação A.
- **Geração de cobranças:** carteira de cobranças (B); vencimento visível
  antes de gerar continua por fechar.
- **Descontos/multas:** política financeira acima; agregados familiares com
  sugestão de irmãos e confirmação explícita já existentes (B bem feito —
  telefone nunca activa desconto sozinho).
- **Utilizadores/papéis:** gestão de acessos (admin/operações), funcionários,
  professores, utilizadores globais da secretaria — C com encaminhamento A.
- **Notificações:** sino `notificacoes` por utilizador + tabela legada
  `notifications` por papel com escritores activos — migração D
  (ChatGPT/dados); avisos/comunicação por portal são operação, não config.
- **Documentos/POP:** documentos oficiais em lote (B); POPs corrigidos na
  #708 para superfícies canónicas.
- **Integrações:** comunicação WhatsApp/SMS (C, depende de plano/sessão),
  assinatura KLASSE (C), importações/migração (B com reconciliação).
- **Perfil/fiscal:** identidade (C) e fiscal (D acima).
- **Aluno/professor:** 26 páginas fora da fence; sem Assist operacional até
  contrato/autorização novos (D).
- **Operação diária** (restantes ~200 páginas: alunos, matrículas, notas,
  provas, relatórios, fechos, impressão): não é configuração; pendências
  dessas áreas entram pelo diagnóstico canónico e resolvem no lugar.

## Automatizações desta passada

1. **Sandbox honesto (A):** removidas estatísticas/conflitos fabricados,
   progresso aleatório e «aplicar» que não gravava; só resultado real da
   API de preview ou «indisponível», com caminho para resolver no Estado.
2. **Avançado honesto (A/D):** removido commit vazio com sucesso anunciado;
   explica que é gerido pela plataforma e aponta para acessos/Estado.
3. **Stubs órfãos (A):** `avaliacao-frequencia` e `seguranca`
   redireccionam para as superfícies canónicas, preservando query.
4. **Política financeira com preview (B):** antes→depois de cada alteração
   e confirmação explícita ao subir multa/juros, cortar benefício ou
   restringir acesso; gravação pelo escritor existente.
5. **Registo + guarda (A):** classificação executável cruzada com manifesto,
   codes e rotas; cobertura protegida por teste.

## Dependências D (dono)

- **David (backend):** atomicidade/default servidor do onboarding,
  contrato transacional preços+vencimento, idempotência/tenant/concorrência;
  estado fiscal autoritativo; capacidade de turma visível no preview.
- **ChatGPT/David:** autoridade KLASSE ID, segurança, contrato
  aluno/professor, migração `notifications` legada, destinos fallback na
  disposição canónica, transporte de métricas, homologação HTTP/visual.
- **Produto (decidido 2026-12-15, codificado na #713):** Hub configura,
  Estado diagnostica, Assist resolve contextualizadamente; faixas/limites
  são sugestões editáveis salvo restrições legais/integridade; advisory
  não bloqueia, obrigatório só com fundamento em dados, segurança ou
  regras académicas. Resta: ressuscitar matriz/simulador só com
  necessidade real das escolas.

## Limites honestos dos 100%

100% = todo o inventário enumerável acima (269 páginas, 15 módulos, 41
codes, onboarding campo a campo) está classificado e protegido por teste.
Não é homologação visual/HTTP com sessão real, não prova cada campo de
cada formulário operacional, e não fecha as dependências D. Campos dentro
de componentes partilhados (currículo, avaliação unificada, identidade
admin) foram classificados pela superfície e contrato, não linha a linha.


## Reconciliação com a main pós-#707 (2026-12-15)

Main `530f95b` (#707 integrada) merged nesta branch sem conflitos;
matriz, registo executável e teste-guarda preservados. Decisões de
produto acima deixam de ser D: estão codificadas na #713
(`SURFACE_ROLES`, `LIMIT_CLASSIFICATIONS`, classificação
advisory/obrigatório) e o contrato atómico financeiro + capacidade
explícita vivem na #711, consumidos pela #708. PR em draft, sem
homologação visual/HTTP com sessão real.
