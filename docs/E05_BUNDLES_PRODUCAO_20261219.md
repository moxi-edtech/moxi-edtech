# E05 — Inspecção de bundles publicados

19/12/2026. Pedido HTTP GET app.klasse.ao com UA iPhone iOS 15.8.8 / Safari 15.6.8 redireccionou para auth.klasse.ao/login, HTTP 200, HTML 16040 bytes. Cinco scripts próprios referenciados. Primeira tentativa de download sem UA/referer recebeu 403; segunda com UA e referer da página recebeu 200 nos cinco. Não se atribui causa ao 403 nem se altera protecção.

| Chunk | Bytes | SHA256 |
|---|---:|---|
| DJsGoHlj.js | 940 | 65f81c63fa60734d3c5f930508e439a74ec411aaf58d26bd3b70ddd8511f3469 |
| 1QuWOstI.js | 219274 | 0354302b3d641fdf273616848d2caa73247d415fd4827068478e028430f26b0d |
| BQdDHaCc.js | 135269 | 3db942ee73a4cf10422e1e5b7822143215f1b564542070be42198e20bf2b6a1a |
| B1b49RVE.js | 25447 | 6c07f6ba1bb1803c5ff2dfa72f0b246fa4eabc90c201c0994eadc487da581a01 |
| B5p6Htfe.js | 102746 | 626aa3b1d718496c0815ac966d01e8c156844f645910f250e188207dfb9cdd51 |

Busca literal nos cinco scripts: zero ocorrências de Object.groupBy, toSorted, toReversed, structuredClone, Promise.withResolvers, randomUUID, findLast, AbortSignal.timeout, Array.fromAsync. Não é análise AST nem inclui imports dinâmicos, módulos transitivos não referenciados directamente, scripts externos ou portal autenticado. Não prova compatibilidade sintáctica.

Mac remoto reporta Safari 27.2; simctl não devolveu runtimes (stderr suprimido). Não há Safari 15 real comprovadamente disponível. UA simulado não é execução real. Reprodução permanece pendente, assim como configuração resolvida Vite, CSS emitido e bundles do portal autenticado. Nenhuma alteração funcional, autenticação de teste, merge ou deploy.
