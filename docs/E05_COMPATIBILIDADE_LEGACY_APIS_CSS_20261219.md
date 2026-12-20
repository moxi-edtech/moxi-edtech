# E05 — APIs JavaScript, Vite e CSS

Pesquisa GitHub indexada no commit ffb741cbcd4545a4c2b94d87c2ea12604e007b70, não exaustiva nem equivalente à análise do bundle publicado.

| API | Safari 15.6 | Evidência |
|---|---|---|
| Object.groupBy | Ausente | Apenas pnpm-lock.yaml |
| Array.toSorted | Ausente | scripts/performance/command-center-authenticated-budget.mjs; lockfile |
| Array.toReversed | Ausente | Sem resultados |
| structuredClone | Presente desde 15.4 | Sem resultados |
| Promise.withResolvers | Ausente | Sem resultados |
| crypto.randomUUID | Presente desde 15.4 em contexto seguro | Chamadas directas e helper com fallback |

Chamadas UUID sem guard encontradas em apps/web/src/lib/offline/store.ts, lib/horarios/timetable-draft-journal.ts, components/identity-admin/TeachingAccessControls.tsx, services/importacaoService.ts. Outras ocorrências em código servidor não são evidência de falha cliente. lib/idempotency.ts verifica disponibilidade mas usa Math.random como fallback; não reutilizar para identificadores que exijam segurança criptográfica. Preferir getRandomValues para UUID v4 compatível, se necessário. Não explica Safari 15.6.8 observado na E04.

## Vite
Configurações web/auth/landing não declaram target explícito. Pesquisa build.target sem resultados. O default do Vite 8 não deve ser confundido com alvo efectivo do cliente Vinext; resolver configuração com dependências instaladas e inspeccionar artefactos reais. Não executado nesta etapa.

## CSS
apps/web/src/app/globals.css declara tokens globais oklch() (background, foreground, card, primary, secondary, border, ring, sidebar, charts etc.). Safari 15 não suporta oklch. Tailwind 4 tem baseline Safari 16.4 e depende de recursos modernos como color-mix e @property. Imports Tailwind encontrados em web, auth, landing e formacao. A presença efectiva de cada recurso no CSS emitido ainda não foi medida. CSS incompatível pode degradar aparência; não demonstra causa da excepção React.

## Estado
Incompatibilidade de tokens CSS confirmada por leitura de fonte; causa raiz do erro de abertura não confirmada. Falta scan integral de dependências e bundles, configuração resolvida do ambiente cliente, verificação de source maps e reprodução Safari 15 real. Não alterar target global de ambientes servidor; avaliar target apenas cliente e fallback CSS sistemático preservando design. Nenhuma alteração funcional ou deploy. E05 parcial.
