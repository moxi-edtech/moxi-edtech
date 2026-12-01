# Portal do professor — integridade de rotas e HTTP 404 (2026-11-30)

Branch: fix/professor-route-integrity-404. Base: adb8e1acb01ab989868678616c159456d6387b11.

## Implementação
- Contrato explícito de 11 páginas estáticas e dois percursos dinâmicos; 307 de URLs legados após os controlos existentes de sessão, produto e papel, preservando query e cookies. Sem escola, falha fechada. Rotas desconhecidas nunca são mascaradas pela dashboard.
- Provas ganha resolução legada no middleware; Intervenções ganha página contextual; detalhe de actividade adapta atividadeId para id.
- Layout e sidebar do professor preferem o contexto explícito da URL. Breadcrumbs e next_action de actividades/intervenções conservam a escola. Nenhuma alteração aos drawers ou à autorização de API.
- Três classes de 404: página inexistente, endpoint inexistente e recurso não encontrado/não visível. Catch-all devolve HTTP 404; todos os 19 pontos explícitos encontrados nas 12 APIs professor são instrumentados. Logs server-side com template e correlação; nunca URL real, query, body ou ID de aluno. O servidor persiste na tabela audit_logs existente usando a proveniência server_operation. Só o Super Admin autorizado lê o painel (24h, máximo 50 eventos). Não há novo endpoint de escrita no browser nem nova migração. Registos de rotas desconhecidas só são persistidos se o utilizador e vínculo à escola forem verificados; 404 anónimos, fora do namespace professor, respostas produzidas fora destes handlers e 404 históricos não são cobertos.
- API mantém o status e o corpo original; falha de telemetria não altera o resultado. Escrita assíncrona com next/server after. O limite de tráfego já existente para API mantém-se; páginas professor inexistentes usam o limite público existente. Sem deduplicação distribuída adicional; validar volume/retencão antes de escalar.
- Confirmado por SELECT de catálogo no Supabase de produção: audit_logs.command_center_source, trigger guard_command_center_audit_source e índices audit_logs_cc_source_time/portal_bucket existem. Nenhum dado real alterado e nenhuma migração aplicada.

## Testes
- Contratos unitários de navegação, paridade, contexto, classificação, cobertura dos pontos explícitos 404 e autorização da leitura.
- Smoke real autenticado em Chromium desktop 1440×900 e mobile 390×844: 13 rotas, entrada directa legada/contextual e reload, preservação de query, requests /undefined, página/endpoint/recurso 404. Script exige storage state e IDs de fixtures de staging; não executa na produção. Não é evidência de homologação enquanto não executado.
- Executar (fora do repositório, instalar Playwright 1.57.0 como nas fixtures existentes): PLAYWRIGHT_MODULE=/tmp/klasse-visual/node_modules/playwright/index.mjs KLASSE_ROUTE_TEST_BASE_URL=https://<staging> KLASSE_ROUTE_TEST_STORAGE_STATE=/secure/path/state.json KLASSE_ROUTE_TEST_SCHOOL=<slug> KLASSE_ROUTE_TEST_ACTIVITY_ID=<fixture> KLASSE_ROUTE_TEST_TURMA_ID=<fixture> node apps/web/scripts/visual/professor-route-smoke.mjs
- Pendente: CI completo, build Next real, smoke autenticado, teste de isolamento com segunda escola e sessão expirada, teste de persistência/painel com fixture; verificar também APIs que usam escola da sessão versus escola explícita. Não integrar/promover sem evidência. Não foi identificado o 404 original nos logs Vercel.

## CI — 2026-12-01
- Execução inicial (63a4e4b): 10/15 checks aprovados; cinco falhas com a mesma causa TS2769 no mapa de escolas do leitor HTTP 404.
- Correcção em 86d58a6: tuplas [string, string] explícitas. Nenhum workflow/check registado para esse SHA na consulta seguinte.
- Nova revisão: acrescenta cobertura de classificação mutuamente exclusiva, tipos inválidos e templates adulterados; actualiza handoff para disparar novamente os workflows aplicáveis. O resultado do novo CI deve ser consultado no HEAD da PR #520, não nos jobs do SHA antigo.
- Mantém-se Draft; homologação autenticada, isolamento e persistência ainda pendentes.
