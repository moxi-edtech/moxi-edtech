# Director Pedagógico — backlog pós-produção (2026-12-13)

Branch: fix/pedagogical-dashboard-backlog (a partir de main).
Referência: PR #667. Não alterar produção a partir desta auditoria.

## P0 — composição canónica, não cópia visual
- A Direcção actual usa EscolaAdminDashboardContent em mode=operacoes; o Director Pedagógico usa DirectorAcademicDashboard -> PedagogicalDashboardPresentation.
- Ambos reutilizam EstadoVitalBanner e OperacoesPainelHub, mas o hub altera títulos, grid, skeleton e cartão conforme a presença de afterCounters. O Pedagógico recebe academicOnly sem afterCounters.
- Extrair a composição de apresentação da Direcção em secções partilhadas e ordenadas, separando a variante visual do conteúdo financeiro. Preservar os componentes, modais, rótulos, breakpoints e espaçamentos pedagógicos exactos da Direcção.
- Unificar indicadores académicos, acompanhamento diário, atalhos, pendências, navegação e demais superfícies pedagógicas. Não enviar dados financeiros ou administrativos ao cliente pedagógico nem apenas ocultá-los. Usar autoridade institucional verificada e leitores canónicos com escola/polo/ano.
- Inventariar todos os botões/modais/links da Direcção: pedagógico autorizado, restrito ao Director-Geral, ou misto (projectar apenas dados/acções pedagógicas). Não duplicar writers ou regras de negócio.

## P0 — autorização e observabilidade
Logs de produção, janelas UTC 12/12 03:00–13/12 03:00 e 13/12 03:00–17:17 (13/12):
- get_teacher_compliance_status: 19 + 2 HTTP 403; 19 + 2 ACADEMIC_FORBIDDEN no PostgreSQL (possível correspondência, não somar). A função instalada verifica período, tenant, staff e cada teacher ID. O helper internal.klasse_grade_staff já inclui diretor_pedagogico: não adicionar o cargo cegamente. API secretaria/professores combina IDs de teachers e professores legados; conferir domínio dos IDs, escola do período, membership e polo. A API ignora o erro RPC e devolve OK por omissão (falso positivo). Distinguir indisponível de OK e reconciliar consumidor com leitor seguro.
- get_users_by_role: 24 permission denied hoje. Consumidores: dispatchAdminNotificacao, dispatchFinanceiroNotificacao, dispatchProfessorNotificacao, dispatchSecretariaNotificacao, trigger de eventos. Catálogo actual: EXECUTE authenticated e service_role, anon sem EXECUTE; SECURITY DEFINER owner postgres com BYPASSRLS, corpo filtra p_escola_id/p_roles sem validar actor/tenant. Risco de leitura transversal: fechar via contrato canónico e autorização explícita ou executor interno restrito após mapear os consumidores. Não conceder permissões genéricas para resolver os erros.
- idempotency_keys: 2 permission denied ontem (DELETE scope professor_notas); investigar separadamente, sem abrir escrita directa.
- current_tenant_escola_id: 1 permission denied ontem; grant actual authenticated=true, service_role=true. Investigar contexto do executor.
- Logs agregados não atribuem os eventos ao utilizador pedagógico. Correlacionar com request IDs, logs Cloudflare e sessão JWT real; distinguir recusas esperadas de regressões.

## P1 — backlog funcional
Auditar estado efectivo de reconciliação histórica, finalistas, declarações, pendências pós-virada, documentos oficiais e fechos. Reutilizar arquivo académico e escritores aprovados. Sem replay histórico; preservar resultados encerrados e isolamento de dados.

## Gate
- Comparação desktop/mobile da Direcção e Pedagógico (mesmos componentes, ordem e variantes para domínios autorizados).
- Percorrer todos os cartões, modais e deep links com JWT real do Director Pedagógico; testar permissões de leitura/escrita, escola/polo/ano, sessão revogada e acessos negativos a finanças, dados pessoais restritos e outros tenants.
- Verificar que não há chamadas financeiras do Pedagógico, que erros não viram zeros/OK, e que os outros perfis não sofrem regressões.
- CI integral e homologação antes de autorizar merge/deploy. Nenhum SQL aplicado ou código funcional alterado nesta auditoria.
