# E06 — Implementação Safari 15

Ordem do responsável do produto: codar os pontos da PR #802.

## Fechado em código
- Instrumentação de erros do cliente (`error.tsx` + novo `global-error.tsx`):
  excepção original, stack truncada, digest, rota sem query/identificadores,
  user-agent, versão de deploy (meta `klasse-deploy`, quando presente) e estado
  do cache/Service Worker. Sanitização no cliente e re-sanitização no servidor
  (`POST /api/client-errors`, whitelist, tecto de 8 KiB, sem credenciais,
  sem persistência — só log estruturado). Deduplicação de 60 s e tecto de
  5 envios por sessão (amostragem). Sem tokens, cookies ou dados pessoais.
- CSS: fallback `@supports not (color: oklch(...))` com tokens hex/rgba
  equivalentes (claro e escuro) e `--sidebar-border` rgba antes do
  `color-mix()`, para Safari 15 não perder as cores base.
- JS: `createUuid()` com fallback `getRandomValues` (Safari < 15.4 não tem
  `crypto.randomUUID`); clientes conhecidos migrados (offline store, journal
  de horários, TeachingAccessControls, importação, idempotência).
- Baseline declarada: `browserslist` com `safari >= 15` / `ios_saf >= 15`
  em web, auth e landing.
- Testes: `browser-compat-safari15.spec.ts` (7 casos, incluindo guardas).

## Continua pendente (não declarar homologado)
- Reprodução em Safari 15 real (login, handoff, portal autenticado, cache
  frio/quente) e confirmação da causa raiz do incidente original.
- Auditoria dos bundles autenticados e hidratação com sessão de teste.
- Tailwind 4 continua a emitir `color-mix()`/`@property` em utilitários com
  opacidade: degrada, não parte; medir impacto visual em Safari 15 real.
- Sem merge/deploy enquanto a homologação estiver pendente.
