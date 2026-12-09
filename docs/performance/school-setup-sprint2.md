# Sprint 2 — autenticação e acesso uma vez por request

Base: `perf/school-setup-runtime-consolidation`, dependente da PR #596.

## Problema

`GET /setup/state` autenticava duas vezes:

1. `supabase.auth.getUser()` na rota;
2. outro `getUser()` dentro de `requireRoleInSchool`.

Depois ainda somava `check_super_admin_role`, leitura de `escola_users` e
`user_has_role_in_school`. As três rotas de setup também usavam caminhos de
autorização diferentes.

## Mudança

Novo helper `apps/web/src/lib/api/setupAccess.ts`:

- `authenticateSetupRequest(supabase)` — a única chamada GoTrue do request.
- `resolveSetupAccess({ supabase, user, requestedEscolaId, route })` — uma única
  resolução de tenant/papel com `assertEscolaAccessAndPermissions`, usando
  `PAPEL_GROUP_ESCOLA_ADMIN_SETUP`.

`setup/state`, `setup/status` e `setup/auto-resolve` passam todos pelo mesmo
caminho. Nenhum deles volta a chamar `getUser`, `requireRoleInSchool` ou
`resolveEscolaIdForUser` diretamente.

## Chamadas antes/depois

| Rota | Antes (auth/acesso) | Depois |
|---|---|---|
| `setup/state` | getUser → resolve → check_sa → escola_users → user_has_role | getUser → resolve → 3 leituras em paralelo |
| `setup/status` | getUser → resolve → 3 leituras em paralelo | igual, via helper |
| `setup/auto-resolve` | getUser → resolve → 3 leituras em paralelo | igual, via helper |

A autorização continua a correr em **todas** as requests, incluindo futuros
cache hits. Não há cache de sessão, de utilizador ou de decisão de acesso.

## Segurança

- `resolveSetupAccess` não recebe roles do cliente; usa a lista fixa
  `PAPEL_GROUP_ESCOLA_ADMIN_SETUP`.
- A decisão continua a ser feita por `assertEscolaAccessAndPermissions`, que
  valida perfil, vínculo, administradores e papéis.
- Um erro de autenticação ou autorização nunca é partilhado entre requests.

## Validação

- Testes unitários: `apps/web/tests/unit/setup-access.spec.ts`
  - uma só chamada GoTrue;
  - 401 para sessão ausente, expirada ou falha de rede;
  - 403 para escola não autorizada;
  - resolução correcta para admin permitido.
- Regressão: 19/19 testes de setup, horários e telemetria.
- Typecheck e ESLint sem erros nos ficheiros alterados.

## Fora de âmbito

- `requireRoleInSchool` continua a chamar `getUser` para os outros ~190 call
  sites; não foi alterado nesta branch.
- Não há cache de decisões de acesso. Se for introduzido no Sprint 5, a
  autorização tem de continuar a correr antes de qualquer leitura de cache.
