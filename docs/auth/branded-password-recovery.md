# Recuperação de senha KLASSE — compatibilidade de links institucionais

A main já contém o fluxo canónico em `app.klasse.ao/reset-password` e os templates em `supabase/templates/klasse-auth-draft.json`. A PR mantém somente a rota de compatibilidade em `auth.klasse.ao/reset-password` para links institucionais antigos: redirect fixo 307, sem cache e sem referrer, sem sessão ou token processado no servidor Auth.

O token permanece no fragmento e é consumido exclusivamente na submissão explícita à API de rotação existente, com sessão isolada, MFA e revogação global. Não há segundo emissor, segundo endpoint de verificação ou template alternativo. Os novos e-mails continuam a utilizar o emissor Supabase Auth com SMTP institucional.

A homologação de MFA, entrega real, expiração, sessão anterior e compatibilidade de links deve seguir `docs/AUTH_EMAIL_DELIVERABILITY.md`. Não alterar os templates hospedados, SMTP ou DNS incidentalmente. Nenhuma migração.
