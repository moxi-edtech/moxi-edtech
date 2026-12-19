# Auditoria de compatibilidade — iOS legado

Data: 2026-12-19. Prioridade proposta: P0. Estado: investigação, sem causa raiz confirmada.

## E01 — Relato de produção
Segundo caso reportado pelo responsável do produto. Dispositivo identificado pelo relator: iPhone 6s (versão exacta do iOS não recolhida; máximo iOS 15). Screenshot mostra Safari, app.klasse.ao, 12:52, LTE, retorno para Mail e mensagem «Ocorreu um erro / Não foi possível carregar esta página agora / Tentar novamente». A rota completa, fuso, sessão e stack não estão disponíveis. Mail sugere origem em link de e-mail, não comprova falha de autenticação. Screenshot disponível na conversa original, não anexado ao repositório.

## E02 — Correspondência no código
`apps/web/src/app/error.tsx` (blob 464b3030c82ff3d8bb275948ac7074f224931f2e): texto e botão correspondem ao screenshot. O efeito apenas chama `console.error(error)`; não há captura remota explícita neste componente. Não se conclui que inexista instrumentação global. A interface de erro renderizou, portanto uma incompatibilidade de sintaxe global não é a única hipótese.

## E03 — Pipeline de build
`apps/web/package.json` (blob 909cebcbbf27964b963980a83d9afec9ff751663): Next 15.5.7, Vinext 1.4.7, Vite 8.3.0, Tailwind 4.1.17 (intervalo declarado), React 19.3.1. Script build:vinext executa vite build.

Configurações Vite lidas na main:
- `apps/web/vite.config.ts` — 2c4e0f4975d83001f2c82375f715c4f6a60c1363
- `apps/auth/vite.config.ts` — 947e59894d4702c322912fc832082fabd17ecd0b
- `apps/landing/vite.config.ts` — 03c7a00ea2cc2ecf44bf8cfe18e6b999826bf4c9

Nenhuma declara alvo explícito Safari 15. Web declara sourcemap condicionado ao ambiente de produção. O alvo efectivo do ambiente cliente e dos artefactos publicados ainda não foi verificado; plugins podem alterar defaults. Tailwind 4 merece auditoria CSS independente. Não há prova de causalidade.

## Próximas evidências e critérios de aceitação
- [ ] Correlacionar incidente com logs de produção e captura de erros cliente; recolher versão iOS, rota sem query sensível, release e stack sanitizada. Não registar tokens, cookies ou dados escolares.
- [ ] Confirmar pipeline de produção, alvo efectivo dos bundles cliente e APIs ausentes no Safari 15; distinguir código servidor e cliente.
- [ ] Reproduzir em Safari iOS 15 real, incluindo login directo, link de activação válido/expirado, navegação autenticada e recuperação de erro. WebKit actual em CI não substitui Safari 15.
- [ ] Corrigir apenas causa comprovada; avaliar transpilação, polyfills selectivos e fallback CSS, sem duplicar bundles desnecessariamente.
- [ ] Validar regressões em navegadores modernos, tamanho dos bundles, rede lenta e isolamento de sessões/tenants; preservar RLS e no-store de autenticação.
- [ ] Adicionar regressão automatizada, registar resultados e limitações antes de PR/merge.

## Decisões e limites
Safari 15 como baseline é proposta de produto a homologar. Android 8 requer validação separada. Nenhuma alteração funcional, SQL, merge ou deploy nesta etapa. Não tratar alteração de target como prova de resolução.
