# #662 — Gates de domínio na autoridade canónica

Aprovação c6620000-0000-4000-8000-000000000001 registada no commit a94c22838.
Base de código b4279bc8dda7685f96d319799cb4dd062be65208. Nenhum SQL remoto aplicado.

## Contrato implementado

O candidato `supabase/ops/candidates/pedagogical_domain_capability_gates.sql` é
idêntico ao diff aprovado; SHA256:
`d4ae88a6c6bbff4467bfe65c226d7ba94b9b4c3ee5b11e98ad89a5e422fae0a8`.
Permanece fora do ledger, sem habilitar qualquer gate ou modificar memberships.

Os doze campos novos na tabela privada de rollout são boolean NOT NULL DEFAULT false.
A função existente continua a resolver identidade, sessão viva, rotação, vínculo
K12 activo, escola activa e suspensão. Owner, assinatura, ACL e políticas RLS são
preservados. Os novos campos só afectam o papel exacto diretor_pedagogico da escola.

| Gate (prefixo pedagogical_, sufixo _enabled) | Competências adicionais |
|---|---|
| students | students.read |
| attendance | attendance.read |
| lessons | lessons.review |
| academic_close | academic.close |
| reports | reports.academic |
| calendar_read | calendar.read |
| calendar_manage | calendar.manage |
| preferences | academic.settings.manage |
| teacher_workload | teachers.workload.manage |
| teacher_regimes | teachers.regime.manage |
| academic_documents | documents.academic.read, documents.academic.issue |
| exam_authoring | exams.author, exams.distribute, exams.print |

Todos dependem do gate de atribuições existente. Gestão de calendário depende da
leitura; fecho exige leitura de notas e frequência; autoria exige o gate de provas.
Com os gates novos desligados, os snapshots anteriores são preservados. Com todos
os gates activos na fixture, o DP tem 35 competências distintas: 20 anteriores + 15.

O catálogo TypeScript reconhece o vocabulário; os presets não foram ampliados e
continuam sem poder de autorização. O parser aceita somente os conjuntos válidos,
rejeita competências desconhecidas/duplicadas e recusa competências financeiras,
administrativas, RH ou emissão genérica de documentos para DP. Os grupos de
documentos e autoria de provas são indivisíveis, conforme a resposta SQL aprovada.

`hasPedagogicalCapabilities` verifica uma lista não vazia de competências no mesmo
snapshot fresco, vinculado ao actor esperado e à escola. A versão singular delega
para ela. Nenhum guard lê capacidades de metadata, presets ou campos do pedido.

## Testes executados

```sh
bash supabase/ops/tests/run_pedagogical_domain_capabilities.sh
NODE_PATH=/Users/gundja/moxi-edtech/node_modules node --test apps/web/tests/unit/pedagogical-canonical-backend.spec.cjs
```

- PG17 descartável: função predecessora exacta, helpers e contenção já existentes;
  defaults e snapshots anteriores iguais em dois tenants, papéis legados e multi-vínculo.
- Cada gate isolado concede somente o seu conjunto e dependências; quatro constraints
  rejeitam combinações incompletas; todos os gates juntos permanecem exclusivamente académicos.
- Negação com sessão revogada/antiga, rotação pendente, suspensão, identidade arquivada
  ou guest, escola suspensa/Formação, vínculo removido e outra escola sem membership.
- Clients authenticated não podem alterar gates. Owner/ACL/assinatura e todas as policies
  permanecem iguais. Predecessor ausente, ACL com escrita cliente e replay são recusados.
- 19 snapshots gerados pelo SQL real da fixture foram aceites sem alterar competências
  pelo parser TS real; bateria repetida após a tentativa de replay recusada.
- 13/13 testes de execução Node e 80/80 regressões dirigidas passaram.
- ESLint dos três ficheiros de aplicação: zero erros e zero avisos.
- SQL comparado byte a byte com a aprovação; bash -n e git diff --check verificados.

A fixture usa schema e armazenamento de sessão reduzidos. auth.uid é simulado;
não é teste de GoTrue, JWT assinado ou sessões reais. A autoridade não recebe
polo/ano/objecto: esses limites continuam responsabilidade dos leitores e dos
escritores canónicos. Não se declara que os novos writers foram homologados.

O typecheck integral continua a falhar apenas nos seis imports locais de Provas
já registados em DP662-TYPES (mathlive, @tiptap/react, @tiptap/starter-kit,
@tiptap/pm/state, @tiptap/pm/view e katex). Nenhum erro reportado nos ficheiros alterados.

## Estado remoto e promoção

Consulta de catálogo de produção, somente leitura, confirmou:

- md5(btrim(prosrc)) da autoridade: 0d02524144fef548de6987d36c6181c8, igual ao predecessor.
- Tabela de rollout com 11 colunas existentes; authenticated sem escrita.
- Zero das quinze policies do candidato de contenção instaladas remotamente.

Assim, o preflight do novo candidato recusa instalação no estado remoto actual.
A aprovação não inclui promover SQL, activar gates, alterar dados reais, merge ou deploy.
DP662-AUTHORITY fica resolvido para preparação local; DP662-HOSTED/TYPES/SCAN permanecem.

## Continuação

1. Reconciliar leitores mínimos e escritores por domínio, conservando RLS, objecto,
   polo/ano, locks, transacção e auditoria dentro de cada operação canónica.
2. Homologar sessões/JWT reais, APIs/RPCs e regressão legada antes de activar os gates.
3. Promover apenas deltas homologados, em ordem, sem replay histórico; não activar
   um gate enquanto a cadeia completa desse domínio estiver pendente.

Metas mantidas: leituras p95 <=500ms; dashboards <200ms via derivados. Não medidas
neste teste sintético. Resultado de aceitação global: WARN, can_merge=false.
