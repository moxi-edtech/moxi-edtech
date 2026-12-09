# KLASSE — e-mails de autenticação e recuperação

Estado: **candidato em revisão**. Não aplicar templates hospedados nem promover o deploy sem os gates abaixo.

## Evidência de 7 de Dezembro de 2026
- Cloudflare: zona activa; SPF de send.klasse.ao, DKIM resend._domainkey e DMARC publicados (p=none).
- Gmail: mensagem institucional recebida; SPF, DKIM e DMARC PASS. O conteúdo antigo aponta para Supabase e contém referência localhost. Causa exacta do alerta de phishing ainda não confirmada.
- Resend: domínio verificado, tracking de abertura e clique desactivados.
- O login central continua em auth.klasse.ao; a página existente de recuperação está em app.klasse.ao/reset-password. Não criar um segundo fluxo nem mudar os domínios DNS.
- O conector Supabase não expõe a configuração hosted Auth; o CLI observado está autenticado noutra organização. Não usar esse acesso nem credenciais encontradas em arquivos.

## Aplicação coordenada (homologação antes de produção)
1. Guardar um snapshot dos campos Auth URL e templates do ambiente, sem copiar chaves SMTP ou tokens para logs. Confirmar Site URL e allowlist exacta dos consumidores activos; remover localhost apenas do projecto de produção após inventário. Preservar o config.toml local.
2. Usar a página e API da branch no ambiente de homologação com o projecto Supabase isolado. Na cópia de recovery do ficheiro klasse-auth-draft.json, substituir o domínio de produção exclusivamente pelo hostname confirmado de homologação. Não usar o template de produção no projecto de teste.
3. Aplicar os 13 templates no Dashboard Authentication > Email Templates (ou Management API com credencial autorizada e escopo Auth). Confirmar os tipos disponibilizados pela versão do Auth e os respectivos campos. Manter confirmação/convite/magic link/alteração de e-mail nos links de compatibilidade até validar os seus consumidores, inclusive Formação. Os templates de notificação não alteram a política de envio: confirmar individualmente quais estão activos.
4. Recovery: clicar no link com browser limpo, abrir sem JS (GET não consome token), simular prefetch e crawler, verificar que fragmento não é transmitido em URL HTTP nem logs. Submeter a senha por POST; comprovar token único, expirado, inválido, duplicado, concorrente, cross-origin, password fora da política, recarregamento após limpeza do fragmento e identidade diferente já logada.
5. Testar conta normal, conta em rotação obrigatória e MFA. O novo fluxo bloqueia MFA verificada sem AAL2; **não activar para produção enquanto não houver caminho homologado de segundo factor/recuperação de MFA**. Preservar Super Admin, secretarias, professores e alunos. Verificar todos os JWTs anteriores e sessões no PostgREST, Storage, middleware e Realtime; confirmar o efeito de signOut global e não inferir revogação efectiva de um HTTP 200. Validar funcionamento do fallback para links antigos e prazo de expiração.
6. Solicitar mensagens reais para caixas sintéticas autorizadas de Gmail, Outlook e Yahoo, pelo mesmo fluxo SMTP (não apenas Resend API). Confirmar caixa de entrada, sem alerta, SPF/DKIM/DMARC alinhados, domínio do link, expiração e uso único. Não enviar a endereços inventados ou contas de clientes.
7. Só depois de CI, homologação autenticada e prova de entrega, coordenar deploy da aplicação Web e alteração hosted Auth. Manter auth central e Formação sem deploy desnecessário. Não aumentar DMARC para quarantine/reject sem validar demais remetentes e definir recepção segura de relatórios agregados.

## Rollback
Repor primeiro os templates e URL settings anteriores verificados, mantendo o suporte temporário aos links legados, e reverter o deploy Web se necessário. Não alterar SMTP, DNS ou políticas RLS incidentalmente. Não armazenar conteúdo de mensagens com tokens nos relatórios de CI.
