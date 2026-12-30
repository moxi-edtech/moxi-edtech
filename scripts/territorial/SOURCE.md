# Fonte do catálogo territorial

- Diploma: Lei n.º 8/25, de 16 de Setembro — Lei sobre a Codificação das Unidades Territoriais
  (aprovada 17 Jul 2025, promulgada 8 Set 2025; revoga a Lei n.º 8/16).
- Transcrição consultada: Angolex,
  https://www.angolex.com/paginas/leis/lei-sobre-a-codificacao-das-unidades-territoriais-8a-25a.html
  (leitura integral do anexo em 2026-12-19; download directo em Actions falhou no run 50484523194).
- `anexo-lei-8-25-municipios.csv`: transcrição dos municípios do anexo (província, código, município),
  21 províncias / 326 municípios, códigos únicos e sequenciais por província.
- `catalogue.json`: catálogo gerado dessa transcrição, com sha256 da fonte transcrita.
- O anexo transcrito tem gralhas tipográficas (ex.: AOMOO/AOCOO por AOMCO/AOCGO, espaços em códigos,
  "Cuanza - Norte", "Huía", "iCuanhama"); o código canónico deriva das colunas estruturadas
  (país+letras da província+número provincial+número municipal), não da coluna impressa.
- Certificação: identidade territorial completa nesta transcrição; designações administrativas e
  preposições NÃO certificadas. Confrontar com o Diário da República antes de uso oficial municipal.
- `extract-angola.py` regenera o catálogo a partir de HTML guardado do anexo quando disponível.
