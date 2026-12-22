# E05 — Extensão da auditoria estática

19/12/2026. GET auth.klasse.ao/login com UA Safari 15.6.8 e referer da página. Extracção HTML de scripts e links JS/CSS, expansão de referências literais relativas ./<chunk>.js. 9 recursos encontrados e lidos, fila esgotada dentro deste método; não equivale ao grafo completo de runtime.

Além dos cinco chunks anteriores: BYyBxt7-.js (465 bytes, SHA256 2c3118b0804b951b79c53268ceb29d24061359956fc16fb6981e66822f7c4423), XQoZcfZz.js (128688 bytes, SHA256 08719de73b5234fe6eb6c4bc409e2bc84d731df3accb02c27ea02a2587bfbe54), vAdHOcWc.js (988 bytes, SHA256 956eb23fd1091d7434156eff7eaaf895b8208cac141a27b9cfb7a071d4692f1f). Cinco hashes anteriores coincidiram.

Object.hasOwn: 30 em B5p6Htfe, 12 em BQdDHaCc, 1 em XQoZcfZz. replaceAll: 5 em BQdDHaCc. Ambas APIs disponíveis Safari 15.6. Busca textual, não prova execução nem ausência de aliases.

CSS y4HGj9Zz.css: 27964 bytes, SHA256 70eb12ee398af9482e5c9d18e394de56becb1f9d55654803bd8a0729990ef067. 24 color-mix(), 53 @property, 5 @layer. Safari 15.6 não suporta color-mix nem @property; suporta @layer. Nenhum oklch encontrado neste CSS auth. Confirmada presença de CSS moderno incompatível no artefacto real; impacto visual e fallback ainda não avaliados. Não prova causa do erro React.

Pendente: parser de sintaxe com baseline Safari 15, configuração Vite resolvida, imports dinâmicos computados, portal autenticado e reprodução real. Nenhuma alteração funcional ou deploy.
