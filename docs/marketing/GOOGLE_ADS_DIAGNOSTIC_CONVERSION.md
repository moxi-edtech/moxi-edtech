# Google Ads — pedidos comerciais KLASSE
## Percursos
- Conversão principal: /demonstracao → POST /api/leads → /obrigado/demonstracao. Diagnóstico é secundário: /diagnostico → /obrigado/diagnostico. E-books e adesão conservados.
- Ambas as submissões passam pelo contrato incremental classe landing commercial lead; CRM e marketing são gravados numa transacção com ligação explícita, sem criar escolaridade fictícia ou aceitação comercial. Origem, campanha allowlist e dados de contacto ficam no KLASSE. Caso afiliado activo, preserva o código.
- Um UUID por tentativa de formulário (sessionStorage para retries/refresh), índice único parcial e lock transaccional: reenvio devolve os mesmos IDs. Intent/contacto divergente recusa o mesmo UUID. Submissões genuinamente distintas não são colapsadas por nome de escola. Dados legados sem UUID continuam aceites mas não têm idempotência do cliente.
- Confirmação só após escritor devolver ambos IDs válidos. Recibo HMAC de 10 minutos, específico do intent, seguro e sem dados de contacto; transaction_id HMAC estável por lead/intent é enviado só após consentimento e configuração. URL directa ou recibo de outro intent não converte. Refresh pode emitir o mesmo transaction_id, que Google Ads deduplica na mesma acção. Sem tag por omissão. Não configurar simultaneamente URL e evento como duas conversões para o mesmo pedido.
- CTA da landing e links comerciais preservam UTM/click IDs explícitos na URL ao navegar para os formulários. Sem armazenamento de atribuição entre domínios/visitas ou rastreio invasivo; campanha deve usar principalmente /demonstracao.
## Rollout (não executado)
1. Validar SQL incremental apenas em homologação com rollback, sem replay. Aplicar candidato em produção apenas mediante autorização própria; deploy landing não aplica SQL.
2. QA de desktop/mobile, erros, retries, refresh e CRM. Configurar KLASSE_LEAD_CONFIRMATION_SECRET aleatório >=32 chars no runtime da landing, não no cliente.
3. A workflow de produção lê as variáveis públicas do ambiente protegido `cloudflare-production`: `KLASSE_GOOGLE_ADS_ID`, `KLASSE_GOOGLE_ADS_DEMO_LABEL`, `KLASSE_GOOGLE_ADS_DIAGNOSIS_LABEL` (mapeadas para NEXT_PUBLIC_*). O e-mail oficial do Google de 27/12 confirmou `AW-18660033183` e `1QLWCOeoidYdEJ-F5sFF` para a acção Submit lead forms (demonstração primária). O diagnóstico fica sem label até configurar a acção secundária distinta. Configurar Count One na conta; nunca reutilizar a label da demonstração. Sem ID e pelo menos uma label válida, nenhuma tag externa é carregada. Não foram configuradas variáveis de produção. Consentimento começa negado e permite revogar; ad_personalization sempre negado. Sem dados pessoais ou enhanced conversions transmitidos.
4. Confirmar em Tag Assistant e CRM os testes reais antes de autorizar campanha. Nenhum custo novo, serviço, cron ou Worker, nenhum envio real autorizado por esta PR. Conversões qualificadas offline não fazem parte deste corte.
Referências oficiais: https://support.google.com/google-ads/answer/6386790 e https://developers.google.com/tag-platform/security/guides/consent.

## Evidência 27/12
- CI do head 7e6dd8f6: três workflows aprovados. 11/11 testes e typecheck locais repetidos.
- HTTP_QA_OK: Next dev local com RPC fictícia. As duas páginas de confirmação rejeitam URL directa; falha upstream 502 sem recibo; dois pedidos fictícios persistidos no mock, reenvio conserva transaction_id, intents separados e UTM limitada. Sem tráfego Google/CRM real. Navegador local Chromium ausente; validação visual e Tag Assistant pendentes.

## Atribuição e qualificação — 28/12
- `www.klasse.ao` passa a ser redireccionado em `apps/landing/middleware.ts`. O `redirects()` do vinext 1.4.7 descarta a query string em destinos externos, e com ela o `gclid`/UTM. Os redirects de `admissoes`, `ativar-acesso` e `influencers` para `app.klasse.ao` têm a mesma limitação e não foram alterados.
- `gad_campaignid` e `gad_source` entram na allowlist. A campanha segue entre páginas do site só pelo URL, sem armazenamento.
- `/demonstracao` é o único formulário de pedidos. O formulário da página inicial gravava em `onboarding_leads`, tabela inexistente em produção, e foi retirado com a respectiva API.
- Perfil do pedido (tipo de escola, faixa de alunos, província, função) em `marketing_leads.metadata_json.perfil`, sem alteração de esquema nem da RPC. A ficha do CRM mostra origem, perfil e contactos repetidos.

## Campos próprios no CRM — 28/12 (SQL aplicado em homologação e produção)
- `supabase/ops/candidates/crm_lead_qualification_v1.sql` acrescenta a `crm_leads` província, função, faixa, canal e campanha, grava-os no escritor `klasse_landing_commercial_lead_v1`, preenche os pedidos já recebidos e dá filtros à lista da equipa. Idempotente.
- **Ordem obrigatória:** aplicar o SQL antes do deploy do apps/web; sem as colunas, a lista do CRM não carrega. A versão actual do apps/web continua a funcionar depois do SQL.
- Contrato: `supabase/ops/tests/crm_lead_qualification_contract.sql` (reverte no fim). Validado em PostgreSQL 16 descartável com tabelas reduzidas.
- **Homologação (28/12):** aplicado em `hjmcxqchhqrjxdwrootk`, depois de `landing_commercial_leads_v1.sql`, que lá faltava. Aprovados com os gatilhos e RLS reais, em transacção anulada: gravação, repetição, valores inválidos, preenchimento de pedidos antigos, arquivados, filtros, âmbito por responsável e recusa a suporte/anónimos. Por testar: ecrã do CRM com sessão iniciada.

## Formulários de leads do Google Ads — webhook (não activado)
- Endereço: `https://klasse.ao/api/google-lead`. Usa o escritor canónico `klasse_landing_commercial_lead_v1` com intent `demonstracao`; sem SQL novo. No CRM aparece com canal Google Ads e o ID da campanha.
- **Activação:** criar `KLASSE_GOOGLE_LEAD_KEY` (aleatória, 24 caracteres ou mais) como segredo no Worker da landing e colocar o mesmo valor em "Chave" no formulário do Google Ads. Sem segredo, responde 503 e nada é gravado. Nunca pôr a chave no repositório nem em logs.
- **Perguntas obrigatórias no formulário:** nome, telefone e e-mail; o CRM recusa pedidos sem eles (422, o Google não repete e o pedido fica só no Google Ads). Pedir também o nome da empresa (ou a pergunta "Nome da escola"); sem ele grava "Escola por confirmar".
- Repetições do mesmo `lead_id` não duplicam. "Enviar dados de teste" valida endereço e chave e responde 200, sem criar contacto.
- Referência: https://developers.google.com/google-ads/webhook/docs/implementation
