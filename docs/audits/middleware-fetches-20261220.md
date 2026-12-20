# Middleware fetches — auditoria e opções (2026-12-20)

Base: `main 10145c53`. Leitura de código, sem sessão real. Latências de
referência: logs de produção do Colégio Zinga (2026-12-20), p95
`/auth/v1/user` ≈ 219 ms, `klasse_password_rotation_status` ≈ 270 ms.

## Cadeia real por pedido autenticado (matcher cobre `/api/:path*` e portais)

1. **Rotação/sessão viva** — sempre primeiro, antes de qualquer fast path:
   `getSession()` local (refresh só se expirado) + 1 RPC
   `klasse_password_rotation_status` (PostgREST valida o JWT; a função
   confirma sessão viva + rotação). Bearer diferente do cookie = 2.ª RPC
   sequencial. Isenções: recovery/logout/handoff, jobs internos, admissões
   públicas, páginas públicas.
2. **Contexto de tenant** — se o cookie assinado `klasse_ctx` (HMAC,
   TTL 15 min) for válido: **zero fetches** (papel/escola vêm do cookie;
   autorização do handler continua fresca). Sem cookie válido:
   `auth.getUser()` → `profiles` + `escola_users` em paralelo.
3. **Slug da escola** — cache em memória 5 min ou match com o contexto;
   senão 1 leitura `escolas`.
4. **Rate limit** — Upstash se configurado: `INCR` (+`EXPIRE` só no
   primeiro da janela); senão memória local.
5. **Handler** — a maioria das rotas repete `auth.getUser()` (≈578
   ocorrências em `app/api`) e faz as suas leituras de autorização.

Ou seja: com `klasse_ctx` válido são 1 fetch de portaria (rotação) +
`getUser` do handler. Sem ele, 4 fetches em 3 estágios antes do handler.

## Implementado nesta PR (sem decisão de segurança nova)

**A. Paralelizar contexto fresco** — `resolveDbAuthContext` lê o `sub` da
sessão local apenas como dica especulativa e corre `profiles`/`escola_users`
em paralelo com o `getUser()` autoritativo. Linhas especulativas só são
usadas se o `getUser()` confirmar o mesmo id; mismatch repete as leituras
para o id verificado; sem utilizador verificado, descarta tudo. Mesmos
fetches, um estágio sequencial a menos nos pedidos sem `klasse_ctx`
(login, redirect, expiração de 15 min). Ganho estimado: até ~1 RTT
(≈150–220 ms p95) nesses pedidos. Testes de equivalência:
`middleware-auth-context-parallel.spec.ts` (4 casos).

## Opções que exigem decisão do David/Core (não implementadas)

**B. Validar JWT localmente (`auth.getClaims`/JWKS).** Remove o fetch
`getUser` onde for adoptado. Pré-condições por verificar: chaves de
assinatura assimétricas no projecto Supabase (com HS256 legado o
`getClaims` cai para rede) e versão do `@supabase/supabase-js`
(declarada `^2.43.4`; `getClaims` exige versão mais recente). Risco:
revogação só é vista no fim do `exp` do JWT — mitigado no middleware
porque a RPC de rotação/sessão-viva continua a correr em cada pedido;
handlers que adoptem claims sem essa RPC aceitam a janela até ao `exp`.
Decisão exacta: confirmar tipo de chave no Supabase e aceitar claims
locais apenas onde a RPC de sessão-viva já correu.

**C. Cache curto de rotação/perfil (TTL 30–60 s, por isolate, chave =
hash do token/sessão).** Remove a RPC de rotação da maioria dos pedidos
(o fetch de portaria mais caro e mais frequente). Risco directo: janela
de revogação/rotação atrasada até ao TTL — sessão revogada ou senha por
rodar continua a passar durante o TTL. Nota: o `klasse_ctx` já aceita
15 min de papel/escola stale **para routing**, com autorização fresca no
handler; aqui a stale seria na própria barreira de sessão. Decisão
exacta: aceitar TTL de X segundos de atraso de revogação, ou não.

**D. Contexto middleware → handler sem repetir `getUser` — IMPLEMENTADO
nesta PR (decisão do David, 2026-12-20).** A RPC de rotação já valida o
JWT exacto apresentado, por isso `sub`/`email` desse token são identidade
verificada sem fetch novo. O middleware emite header interno
`x-klasse-verified-identity` assinado HMAC (mesma cadeia de segredo do
`klasse_ctx`, fail-closed em produção sem segredo configurado), TTL 60 s,
ligado por fingerprint ao token apresentado, sempre sobrescrevendo
qualquer valor inbound (strip à entrada + rebuild em cada pass-through/
rewrite). Cookie+bearer com identidades diferentes = sem header
(ambíguo). O helper canónico `resolveVerifiedUser` verifica assinatura,
expiração e fingerprint contra bearer/sessão; qualquer falha cai para
`auth.getUser()` inalterado. Tenant/papel só viajam se o `klasse_ctx`
for do mesmo utilizador e são contexto de routing — autorização do
handler (membership/RPC/RLS) continua fresca. Janela de revogação
inalterada: rotação/sessão-viva continua a correr em cada pedido.

Helpers migrados (8 call sites `getUser` em lib): `authz`
(requireRoleInSchool/createSchoolRoleGuard, ~175 ficheiros consumidores),
`alunoContext` (~38), `setupAccess` (~9), `requireApiTenantGuard` (~4),
`resolveTenantContextForRequest`, `auth.ts` (getSession/getPapelForEscola).
Restam ~578 ficheiros em `app/api` com `auth.getUser` directo (contagem
de ficheiros, não ocorrências; parte sobrepõe os helpers) — migração
rota a rota para o helper é o plano seguinte, sem fingir 578→0.

## Recomendação

A e D vão nesta PR. Depois: **B** (se as chaves forem assimétricas) →
**C** só com TTL explicitamente aceite; e migração rota a rota dos
`getUser` directos para `resolveVerifiedUser`.
