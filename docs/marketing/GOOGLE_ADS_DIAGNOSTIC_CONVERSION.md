# Google Ads — confirmação comercial (diagnóstico)

## Estado e fluxo
Base main 92d7d5d8511557d2b772dc77bc4512af7664cf95. O diagnóstico envia POST /api/leads, que usa o escritor existente em marketing_leads. Só depois de o Supabase confirmar o insert é emitido um recibo HMAC de 10 minutos, HttpOnly/Secure/SameSite=Lax, sem PII. O cliente navega para /obrigado/diagnostico; acesso directo sem prova válida volta ao diagnóstico. O fluxo de ebooks /obrigado fica intacto. Sem segredo configurado, mantém o encaminhamento WhatsApp existente. A nova confirmação oferece CTA WhatsApp, sem afirmar que uma mensagem foi enviada ou que uma reunião foi agendada.

O formulário anterior enviava email vazio enquanto a API o exigia. Foi adicionado o campo obrigatório e feedback de erro; o guard local evita dois submits concorrentes na mesma instância. Não é idempotência persistente: retries após perda de resposta, duas abas e múltiplas submissões legítimas continuam sujeitos ao contrato anterior. Não há alteração de RLS, schema, serviços, crons ou autoridade. Os parâmetros de campanhas presentes na URL do diagnóstico são limitados por allowlist e gravados em metadata_json.utm. Não há persistência de atribuição entre páginas/domínios nem prova de sincronização CRM para todos os leads; tratar como trabalho posterior. Não enviar dados de contacto para o Google.

## Rollout (ainda não executado)
1. CI e homologação real com um lead sintético autorizado, testar URL sem recibo, submissão válida, erro, refresh, mobile e CTA.
2. Configurar KLASSE_LEAD_CONFIRMATION_SECRET no runtime da landing (segredo aleatório >= 32 caracteres, nunca no cliente); verificar Secure cookie sobre HTTPS e resposta sem cache.
3. Configurar a Google tag correspondente à conta do utilizador, respeitando consentimento aplicável. Os IDs não foram disponibilizados, nenhuma tag foi instalada e nenhum dado saiu para o Google.
4. No Google Ads: website, submissão de formulário, URL exacta https://klasse.ao/obrigado/diagnostico, contagem Uma (por clique no anúncio), após rollout. A contagem por URL não é deduplicação por lead; a página pode ser recarregada durante a validade do recibo. Não configurar simultaneamente outra acção principal para o mesmo evento.
5. Validar com Tag Assistant e conversão de teste antes de activar campanha. A URL proposta não é actualmente verificada em produção.
6. Para optimização por cliente qualificado ou venda: auditar ligação marketing_leads → CRM, persistência de atribuição desde a entrada e exportação idempotente de conversões offline. Não implementado nesta PR.

## Evidência
Três testes isolados executados com Node 24.24.0 (3/3): emissão/expiração/adulteração do recibo, allowlist de atribuição, API com Supabase simulado (400, 500, 201 com recibo e fallback sem segredo). A execução local usou imports com extensão .ts para resolução nativa Node; os ficheiros do repo seguem o padrão de imports do app. Não foram executados build integral, CI, navegador real ou testes com Google Ads. Sem novas consultas ao Supabase no caminho de confirmação; HMAC local no runtime; sem dependências ou custos de infra adicionais.
