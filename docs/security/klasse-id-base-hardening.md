# KLASSE ID — endurecimento da base (branch de correcção)

Data: 2026-12-09. Base: PR #550 head `fa2b7eb`. Objectivo: fechar os itens
mecânicos da fundação sem activar autoridade institucional em produção.

## Alterações

- **CI Identity Core:** instala dependências com `pnpm install --frozen-lockfile`
  antes dos testes Node. O teste `super-admin-profile.spec.ts` importa `zod`;
  sem instalação o job falhava com `ERR_MODULE_NOT_FOUND`. Inclui o novo teste
  do origin interno e aumenta o timeout para 15 min.
- **CI HTTP de staff:** limpa stacks Supabase residuais (`supabase stop` e
  remoção de containers `supabase_*`) antes de `supabase start`, evitando o
  conflito na porta 54322 observado no runner.
- **Origem do job interno:** `callAuthAdminJob` deixou de usar `req.url`/`Host`
  como destino do `x-job-token`. `resolveInternalOrigin` prefere
  `INTERNAL_APP_ORIGIN` (ou `NEXT_PUBLIC_APP_URL`) e, na ausência de
  configuração, só aceita loopback, o deployment Vercel actual ou
  `KLASSE_INTERNAL_ORIGINS`. Configuração inválida ou origem não confiável
  falham fechado. Isto impede que um Host forjado receba o token e o payload
  (nome, e-mail, telefone, actorId) dos fluxos de staff.
- **Assign duplicado:** `change_authority` responde
  `IDENTITY_ASSIGNMENT_ALREADY_ACTIVE` (22023) quando o vínculo já tem uma
  atribuição activa para o mesmo role, em vez de expor a violação do índice
  parcial `identity_assignment_unrevoked` (23505). A renovação de grant
  expirado continua a funcionar (é superseded antes do INSERT). Teste SQL
  adicionado.
- **Least privilege:** os wrappers públicos `klasse_identity_preview`,
  `_preview_batch`, `klasse_identity_change` e `klasse_identity_lifecycle`
  passaram a `SECURITY DEFINER` (owner do instalador). O instalador recebe
  `EXECUTE` no writer privado antes do `ALTER OWNER`; `authenticated` deixou de
  ter `EXECUTE` directo em `klasse_identity.decide_batch` e
  `klasse_identity.change_authority`. Assertivas de ACL no contrato SQL.

## Variáveis de ambiente relevantes

- `INTERNAL_APP_ORIGIN` (recomendado): origem fixa do próprio app, ex.
  `https://app.klasse.ao`.
- `NEXT_PUBLIC_APP_URL`: fallback já usado para links de validação.
- `KLASSE_INTERNAL_ORIGINS`: lista separada por vírgulas, apenas se o app for
  servido em mais de uma origem confiável.
- `VERCEL_URL`: aceite automaticamente quando o Host corresponde ao deployment
  actual.

Sem nenhuma destas fontes, uma origem não-loopback é recusada. É intencional:
o job transporta um segredo partilhado.

## Verificação local

```bash
bash supabase/ops/tests/run_identity_core.sh   # PG17 (PostgreSQL@17 local)
node --experimental-strip-types --test \
  apps/web/tests/unit/identity-core.spec.ts \
  apps/web/tests/unit/identity-lifecycle.spec.ts \
  apps/web/tests/unit/identity-admin.spec.ts \
  apps/web/tests/unit/super-admin-profile.spec.ts \
  apps/web/tests/unit/internal-origin.spec.ts
```

## Continua bloqueante para merge/activação

1. **KID-01:** a app K12 continua a depender de
   `klasse_institutional_membership_authority`, que só existe em
   `supabase/ops/candidates/`. Antes de promover a app, a RPC tem de entrar no
   ledger por migração incremental aprovada (com as dependências de staff,
   rollout e sessão), ou os guardas têm de ficar atrás de uma flag de release.
   Instalar SQL antes da app; sem fallback permissivo.
2. **KID-03/06/08/09/10/11:** cutover de domínio, bootstrap auditável de
   delegações/rollout, paridade de escopos, `productContext` explícito e
   allowlist exacta no contrato de apresentação.
3. CI no PR #621: `postgres` (Identity Core) verde. `authenticated-http`
   passou os contratos de staff/Identity Core (incluindo os wrappers públicos)
   e falhou depois no novo writer de perfil do Admin Center: a segunda chamada
   a `klasse_identity_admin_update_profile` (linha 385) excede o timeout de
   30 s do cliente. O diagnóstico com `pg_stat_activity`/`pg_locks` mostrou o
   backend PostgREST **activo, sem espera de lock**, com AccessShare em tabelas
   `auth`; é um problema separado da tranche do Admin Center, reproduzido duas
   vezes. `Theme preference tests` também continua vermelho e aparenta ser fora
   da frente.

Nada nesta branch instala SQL, altera dados, activa flags ou muda produção.

## Reconciliation into #550

The stricter existing auth-admin-transport remains canonical: configured destination, no request Host, no redirects, 15s timeout. The alternate internal-origin resolver is not integrated. Cleanup is confined to the disposable project. Core ACL/duplicate changes are integrated. Earlier CI references describe #621, not the new head.
