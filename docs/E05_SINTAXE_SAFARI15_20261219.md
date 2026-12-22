# E05 — Sintaxe Safari 15

19/12/2026. Oito chunks públicos auth.klasse.ao descarregados novamente com UA Safari 15.6.8 e referer login. esbuild 0.27.2 já instalado em checkout local, utilizado apenas para transformação em memória, sem alterar checkout.

Comando: esbuild --loader=js --target=<target> --minify --log-level=warning. Targets safari15 e safari15.6: 16/16 exit 0, stderr vazio. Comparação adicional com esnext usando mesmas opções: 8/8 saídas safari15.6 byte a byte idênticas às esnext.

| Chunk | Original bytes | esnext bytes | safari15.6 bytes |
|---|---:|---:|---:|
| DJsGoHlj.js | 940 | 912 | 912 |
| 1QuWOstI.js | 219274 | 219918 | 219918 |
| BQdDHaCc.js | 135269 | 135347 | 135347 |
| B1b49RVE.js | 25447 | 25595 | 25595 |
| B5p6Htfe.js | 102746 | 103111 | 103111 |
| BYyBxt7-.js | 465 | 466 | 466 |
| XQoZcfZz.js | 128688 | 128922 | 128922 |
| vAdHOcWc.js | 988 | 989 | 989 |

Conclusão limitada: esbuild não identificou necessidade de transformação diferencial para Safari 15.6 nesses chunks. Transformação bem sucedida não é execução no Safari; não prova compatibilidade de APIs, bugs WebKit, regex, hidratação, módulos dinâmicos, CSS ou portal autenticado. Target efectivo do build original permanece desconhecido. Hashes desta nova descarga não foram recalculados. Nenhuma alteração funcional, merge ou deploy.
