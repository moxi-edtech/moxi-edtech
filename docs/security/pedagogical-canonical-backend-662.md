# #662 — Autoridade canónica, leitores e escritores

Base de código: 788ebbee5fd944a4881faafc1035c0c647509585. Catálogo de produção
consultado em 11/12/2026, somente leitura. Sem alteração remota de dados, gates,
schema, memberships ou permissões; sem migração no ledger.

## Implementação

- `authority.server.ts`: vincula o snapshot SQL ao actor autenticado esperado;
  mantém o parser fechado, a identidade de KLASSE ID e o vínculo escola-utilizador.
  A excepção global legada exige identidade, sessão viva, rotação concluída,
  RPC de Super Admin e escola K12 activa. Erros não recorrem a profiles ou metadata.
- `escola/disciplinas.ts`: elimina Map/TTL de cinco minutos e atalhos de profile
  ou escola_administradores. Guards genéricos mantêm os papéis canónicos permitidos;
  o DP usa competências explícitas, sem herdar matrícula, RH ou configurar_escola.
  As permissões legadas em arrays continuam alternativas, como no contrato anterior.
- A API existente de professores entra numa projecção académica antes do caminho
  administrativo. O SELECT não pede BI, contactos, data de nascimento, contrato,
  credenciais ou last_login. Usa as mesmas identidades teacher/professor/membership,
  RLS do pedido, escola explícita, ordenação nome/id e lotes até cinquenta.
- Estado curricular e publicação usam `authorizeCurriculumOperation`. Para DP,
  exige competência e o gate SQL já usado pelo escritor. A publicação continua
  exclusivamente em `curriculo_publish_atomic_v2`, preservando o rebuild=false,
  os locks e os resultados existentes. Eventos deixam de atribuir role admin ao DP;
  o papel exacto vai no payload, sem alterar o enum de eventos.
- O instalador de presets usa autorização fresca, mas continua fechado ao DP:
  a função instalada `curriculo_install_orchestrated` ainda exige papéis legados
  e encadeia várias escritas. Não se confunde o gate da publicação com o instalador.
- Overview de horários permite `schedules.read`; geração de proposta permite
  `schedules.manage`. O gerador retorna uma proposta e não persiste horários.
  Alterações/publicação continuam nos escritores existentes do quadro.
- Candidato `pedagogical_class_reader_contract.sql`: reconcilia a RPC existente
  `get_turma_disciplinas_pedagogico(uuid,uuid)`, sem mudar assinatura, owner ou ACL.
  Exige sessão viva, rotação, actor, escola e polo/ano da turma. DP exige classes.read
  e teachers.read; e-mail do professor é NULL na sua projecção. Legado conserva esse
  campo. Joins tenant-bound e ordenação determinística; pré-condição por hash do corpo.

## Evidência de validação

| Verificação | Resultado |
|---|---|
| Novos testes de execução de guards/serviço/API | 8/8 |
| Regressão dirigida institucional, currículo e atribuições | 80/80 |
| PG17: candidato de leitor com helpers reais de polo | Aprovado em fixture reduzida |
| ESLint dos nove ficheiros de aplicação | Zero erros; três avisos legados nas APIs |
| git diff --check e bash -n do runner | Aprovados |
| Typecheck integral | Bloqueado por seis imports de dependências locais de Provas |

Comandos:

```sh
NODE_PATH=/Users/gundja/moxi-edtech/node_modules node --test apps/web/tests/unit/pedagogical-canonical-backend.spec.cjs
bash supabase/ops/tests/run_pedagogical_class_reader.sh
# A partir de apps/web:
node --import tsx --test tests/unit/institutional-access-foundation.spec.ts tests/unit/pedagogical-portal.spec.ts tests/unit/pedagogical-shared-modules.spec.ts tests/unit/turma-modal-assignments.spec.ts tests/unit/curriculum-template-first.spec.ts tests/unit/curriculo-operacao.spec.ts
```

Os testes novos executam os módulos e o GET real com dependências simuladas; verificam
revogação entre pedidos, actor falso, escola divergente, gate off, rotação, ausência
de herança administrativa, projecção mínima antes da query, erro de leitura e zero.
O SQL usa PostgreSQL 17 descartável, helpers de polo extraídos da migration canónica,
schema reduzido e um double explícito da autoridade. Verifica sessão, rotação, gate,
competências, actor, tenant, polo/ano, projecção e compatibilidade legada.
Não é prova de JWT assinado nem execução completa de escritores, auditoria ou worker.

O primeiro typecheck encontrou RPCs instaladas ausentes do tipo Database gerado;
os dois ficheiros afectados foram revertidos e reaplicados com extensão tipada dos
contratos. O segundo typecheck não indicou erros no escopo alterado. Persistem
mathlive, @tiptap/react, @tiptap/starter-kit, @tiptap/pm/state, @tiptap/pm/view e katex
ausentes na instalação local. Não se declara compilação integral aprovada.

## Catálogo confirmado

| Função | md5(pg_get_functiondef) |
|---|---|
| institutional_membership_authority | 5d7cc08098b85254a72b65bf0ece7eff |
| curriculo_self_service_allowed_v1 | f2d91bf67ac864dadc80369e58126540 |
| curriculo_publish_atomic_v2 | 47be41f74454398c5bb7b576e01c7838 |
| curriculo_install_orchestrated | 46691237dd3bc16ce4b85ba6e8593b5c |
| get_turma_disciplinas_pedagogico | 97de26fb65e26e0fd8dd45516d40160a |

O escritor self-service mantém o DP bloqueado em escolas com polo enforced; não se
removeu esse limite de completude curricular. A autoridade instalada tem vinte
competências, com gates por escola/domínio; os presets do catálogo não concedem acesso.

## Continuação e limites

1. Aprovar o diff incremental da autoridade SQL no PENDING_APPROVAL.md, reconciliar
   parser e guards de cada domínio e homologar antes de habilitar qualquer gate.
2. Implementar a projecção de alunos e escritores restantes sobre as novas competências:
   planos, frequência/fecho, calendários, relatórios, preferências, workload/regimes,
   criação/distribuição de provas e documentos académicos; rever a cadeia do instalador.
3. Homologar JWT/API/RPC reais com dois tenants, polo, suspensão, gate off, concorrência,
   auditoria, regressão legada e performance antes da promoção coordenada.

Metas: leituras p95 <=500ms, dashboard <200ms por derivados. Latências não medidas.
O leitor SQL permanece candidato não instalado. O incremento anterior de contenção
também permanece candidato. Não se declara paridade integral nem GO para merge/deploy.
