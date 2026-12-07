# Recuperação de senha KLASSE — publicação coordenada

## Contrato

- O pedido público existente continua a utilizar resetPasswordForEmail e respostas neutras.
- O template de produção em supabase/templates/recovery.html usa auth.klasse.ao/reset-password com TokenHash no fragmento. Não activar antes de publicar e validar ambos os serviços.
- O Auth redirecciona para o formulário existente em app.klasse.ao. A confirmação explícita envia o token exclusivamente por POST ao servidor, que chama verifyOtp com type recovery. Não persistir o token nem capturar corpos de pedidos de recuperação em observabilidade.
- O Super Admin conserva o mailer Resend existente e usa hashed_token; o fallback Supabase utiliza o template configurado no respectivo projecto.
- A API de rotação existente realiza a alteração normal no servidor e tenta revogação global. A rotação obrigatória mantém a autoridade existente de PostgreSQL. Não confundir alteração de senha confirmada com revogação não confirmada.
- Não alterar outros templates, Formação, redirects globais ou RLS. Não há migração nova.

## Configuração operacional (não automatizada pela PR)

1. Confirmar domínio e remetente existentes do Resend: proposta KLASSE <suporte@klasse.ao> (mesmo valor padrão de mailer.ts). Verificar SPF, DKIM, DMARC e desligar click tracking para links de autenticação.
2. Em Authentication > SMTP Settings configurar/validar SMTP próprio, host smtp.resend.com, porta 465, utilizador resend, chave de envio restrita ao domínio (introduzir apenas no gestor de segredos/painel). Não colocar chave no Git ou logs.
3. Homologar primeiro com projecto e domínio de teste próprios: utilizar cópia do template com URL da aplicação de homologação, nunca o domínio de produção com tokens de teste. Confirmar configuração de cookies desse domínio.
4. Publicar Auth e App coordenadamente, confirmar rota Auth pública com redirect 307 e página App pronta. Só então alterar Authentication > Email Templates > Reset password em produção com o HTML versionado e assunto "KLASSE · Redefinir senha". Guardar configuração anterior para rollback; não usar o template de produção em desenvolvimento.
5. Testar recebimento SMTP e ausência de reescrita do fragmento em Gmail, Outlook e iOS; expiração, reutilização, link de convite legado, conta com senha temporária, pedido Super Admin e pedido público, conta não existente, sessões anteriores, MFA, cookies de outro utilizador, erros de revogação, ausência de credenciais nos logs Vercel/Supabase e no histórico final do browser. Confirmar que o JWT antigo é recusado no middleware, Data API e Storage; canais Realtime já abertos e URLs assinadas têm limitações próprias.
6. Reverter o template anterior antes de remover a nova rota em caso de rollback; preservar links já emitidos durante o período de expiração.

Referências: https://supabase.com/docs/guides/auth/auth-email-templates e https://supabase.com/docs/guides/auth/auth-smtp .
