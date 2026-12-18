# Identity Core — revisão de consolidação K12 (2026-12-14)

Candidato, sem instalação hosted. Autoridade efectiva dos domínios continua legada até cutover explícito. Nenhum grant novo de negócio nesta tranche.

## Modelo e fronteiras

- Auth/profiles = identidade; escola_users.id = vínculo estável; membership_state = lifecycle; assignments = papel, geografia, vigência; roles e role_capabilities = matriz global versionada; delegations = poder de administração separado. Não há papéis compostos, grants derivados da área ou duplicação de identidades.
- Dois eixos independentes: escopo funcional (school/teaching/class_direction) e geografia (organization/polo). Null polo só é válido para organization; unclassified continua isolado para compatibilidade e nunca passa a escola inteira. Docência e direcção de turma usam relações académicas canónicas.
- Atribuir e revogar usa change_authority_scoped, executor restrito, locks, idempotência e evento na mesma transacção. O batch antigo é exclusivamente unclassified; o novo batch classificado usa o mesmo escritor, com contexto obrigatório e sem fallback. Mesmo papel pode existir em polos distintos. API PATCH existente mantém flag desligada e contrato anterior.
- Delegação nunca implica capacidade de negócio. Não habilitar writer público de criação/renovação de delegações: bootstrap controlado, histórico de renovação, revogação e actor de plataforma ainda exigem contrato e homologação. Suspensão integral exige autoridade sobre todos os grants.
- Minhas áreas é projecção de navegação, não autorização. Actualmente um workspace_area por papel; normalização da composição de módulos é posterior, sem segundo catálogo de grants nem alteração do AppShell nesta tranche.

## Catálogo revisto (SQL é a SSOT, alterações por PR)

| Capacidade | Domínio responsável | Papéis candidatos |
|---|---|---|
| academic.summary | Académico | DG, DP |
| curriculum.read | Académico | DG, DP |
| curriculum.manage | Académico | DP |
| grades.read | Académico | DP, docente, director de turma (escopo efectivo) |
| finance.summary | Financeiro | DG |
| finance.read | Financeiro | Financeiro |
| payments.receive | Financeiro | Financeiro |
| payments.validate | Financeiro | Nenhum: segregação transaccional |
| enrollments.read | Matrículas | Secretaria |
| enrollments.create | Matrículas | Secretaria |
| identity.directory_read | Identidades | DG (read_only explícito) |
| identity.academic_directory_read | Identidades | DP (read_only explícito) |

O teste identity_catalog_contract exige a matriz exacta (12 capacidades, 6 papéis, 15 pares). Não se renomeiam capacidades já utilizadas para nomes de UI. Novos códigos precisam de dono de domínio, razão, mapa de leitores/escritores, teste positivo/negativo, escopo e política de revogação. As capacidades ainda não inventariadas (p.ex. lançamento de notas, horários, provas, documentos, gestão de pessoal) são gaps, não permissões implícitas. Nenhum wildcard ou OR com legado.

## Gates de fecho

1. Provar candidatos classificados com PostgreSQL descartável e JWT GoTrue/PostgREST real; concorrência, expiração, auto-elevação, dois tenants, dois polos e rollback.
2. Reconciliar provisionamento/bootstrap de vínculo e de delegações (incluindo escolas sem polo configurado e renovação de delegações). Não converter automaticamente null em escola inteira, nem criar grants por coincidência de email.
3. Inventariar e aprovar matriz por domínio e operação, incluindo writers alternativos, RLS, Storage, Realtime e consumidores de role legado. Avaliar EXPLAIN com dados representativos antes de aplicar índices adicionais ou alterar estratégia de locks.
4. Preparar instalação incremental forward-only e cutover de cada domínio. Candidatos em ops não são migrations do ledger. Sem replay histórico, sem activação global, sem elevar permissões da UI.
