# Homologação permanente — release controlado

**Estado:** candidato de engenharia, nenhuma credencial ou deploy criado por esta PR.

## Um ambiente, os mesmos dois Workers

- App: `klasse-app-homologacao.fornet069.workers.dev` (Worker ID `f5ef065546314918a11c72d91811e7c9`).
- Auth: `klasse-auth-homologacao.fornet069.workers.dev` (Worker ID `60fe83b6d576437696e2ba26b6717c95`).
- Supabase de homologação: `hjmcxqchhqrjxdwrootk`. Não configurar o projeto de produção, service role ou cron.
- Landing, Formação, domínios, Access, cron e recursos externos não são alterados. Nunca criar Worker novo, replay SQL, rotina de manutenção ou pipeline pago.

## Configuração única (administrador)

1. Após revisão e merge do workflow, proteger a branch main e criar GitHub environment **cloudflare-homologacao**; limitar deployment branches a **main** e exigir reviewer autorizado se suportado pelo plano. Não usar secrets da environment de produção. Restringir quem pode editar workflows/variáveis e disparar a promoção. Se a organização não puder aplicar a restrição, **não provisionar a credencial** até existir equivalente controle.
2. No Cloudflare, criar token **da conta** dedicado, permission group **Individual Workers Editor** (`7e79ec33834341f28dd431ab73884400`) na scope individual dos **dois IDs acima**, exclusivamente. Não escolher Workers Scripts Write de conta inteira, Workers Admin, Access edit, DNS, Fexa ou Worker de produção. Consultar e registar a política antes de guardar. A API de verificação confirma ID/status, não todas as permissões; o administrador deve comprovar a scope no painel/API e, em caso de incompatibilidade do CLI, interromper em vez de ampliar a scope. [Permissões individuais de Workers](https://developers.cloudflare.com/workers/authorization/workers/).
3. Na environment, gravar o token como secret `KLASSE_HOMOLOGACAO_CF_API_TOKEN` e seu **ID não secreto** como variável `KLASSE_HOMOLOGACAO_CF_TOKEN_ID`. Não enviar valores por chat ou logs. Rotacionar/revogar quando necessário. O token só existe no passo final do job protegido; candidato nunca o recebe.
4. Em Settings > Secrets and variables > Actions > Variables do repositório, configurar `KLASSE_HOMOLOGACAO_PUBLIC_SUPABASE_KEY` com JWT anon **público** do projeto de homologação (não service role, não JWT de produção). O build valida claim ref/role, host e resposta do serviço. É uma variável de build, não uma credencial de deploy.
5. Para smoke integral sem códigos humanos, configurar um Service Token Cloudflare Access dedicado, limitado aos apps já existentes de app e auth. Adicionar regra **Service Auth** apenas para esse token nos apps de homologação (não substituir policy Allow humana, não abrir bypass, não adicionar landing/produção). Guardar client ID e secret em `KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID` e `KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET`, na mesma environment. Actualmente os dois apps têm somente policy humana Allow; a máquina não possui acesso. Sem token Access, o operador pode explicitamente seleccionar `perimeter_only`; isso verifica activação e a fronteira Access, mas **não certifica a saúde do app nem autoriza promoção em produção**. A certificação interactiva continua necessária.

## Cada execução

Actions > **Cloudflare Homologação** > Run workflow from `main`: fornecer número de PR aberta do próprio repositório e SHA completo do head aprovado. A PR deve estar não-draft, ter todos os workflows recentes do head aprovados e a suíte web completa do workflow Cloudflare Production aprovada. Revisar código/alterações de dependências antes de aprovar: o código aprovado será executado no runtime de homologação e terá acesso às credenciais próprias desse runtime. Não homologar PRs de terceiros ou conteúdo não revisado. Se PR mudar durante o build ou antes da activação, redispachar com novo SHA e CI completo.

O job sem credencial de deploy compila apenas app/auth com lockfile e ambiente público stage. Empacota só prebuilt (retira mapas do bundle servidor, preserva assets estáticos e JS). O segundo runner usa script/CLI/dependências de **main**, sem checkout/execução de fonte do candidato com secrets. Assegura mesmo SHA, formato do artefacto, caminhos regulares, digest de todos os ficheiros e contracto da build; rejeita configuração de produção, referência ao Supabase de produção, novos bindings/recursos e cache estático inseguro. O deploy usa upload de versões, separado de activação; não chama `cf workers triggers deploy`. Confere ID do token, bindings cifrados e metadados do Worker. Preserva subdomínio de homologação (Access), previews desactivados, e activação serializada sem split. A versão antiga é recolocada se smoke falhar; caso outro operador intervenha, não sobrescrever deployment alheio. Reporta versão exacta por Worker e escopo de smoke.

Limitação: a aprovação da PR e environment é a fronteira de confiança; um candidato aprovado poderá executar código com secrets do runtime stage. O token individual limita o alcance do job; não é uma sandbox de código malicioso. O teste não amplia autorização KLASSE, não adiciona service role e não testa cenários autenticados DP/DG, nem garante continuidade dos chunks de uma antiga aba aberta. Verificar esses casos em homologação real e reabrir/recarregar a página quando necessário. O normalizador existente impede 404 temporário cacheado como immutable. Não purgar cache global.

## Evidência

- Read-only: existem ambos os Workers, subdomínios activos e previews desactivados, com 21 secret_text em cada; app contém `KLASSE_AUTH_URL` apontando para login stage. Os dois já têm apps Access separados.
- Testes negativos do script: origem não-main/pull_request/fork, SHA divergente, CI incompleto, path traversal, token ID errado ou produção, endpoint de produção, Supabase anon ref errado, isolamento Access e upstream, binding privilegiado e rollback dos dois Workers. Teste de contrato local sobre prebuilt web real existente.
- Sem criação de secret, token, Access policy ou deployment por este trabalho. Primeiro dispatch real e verificação de compatibilidade do token individual com pinned `cf 1.0.0-rc.7` são gates pendentes; não ampliar scope se falhar. O build Auth real também deve confirmar o schema e smoke. O fluxo não é uma certificação funcional do KLASSE.
