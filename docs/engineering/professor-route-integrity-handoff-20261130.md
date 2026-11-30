# Portal do professor — integridade de rotas e HTTP 404 (2026-11-30)

Base: adb8e1acb01ab989868678616c159456d6387b11. Branch fix/professor-route-integrity-404.

## Correções
- Contrato explícito de páginas professor; redirecionamento 307 no middleware depois de autenticação, produto e papel. Conserva query e cookies. Sem tenant, falha fechada. Desconhecidos não são enviados para a dashboard.
- Provas passa a ser alcançável pelo URL legado; intervenções passa a existir no contexto da escola. Layout deixa de navegar novamente no cliente. Atividade contextual adapta atividadeId para id.
- Regressão de paridade de páginas e casos de tenant inválido. A homologação browser autenticada e a classificação persistente de HTTP 404 continuam pendentes nesta primeira entrega.

## Homologação necessária
Desktop e mobile: abrir cada página contextual e legada, recarregar, conservar query, histórico e escola. Testar escola não autorizada, sessão expirada e ID de actividade real. Não declarar produção validada sem execução. Verificar chamadas API com contexto e respostas 404 intencionais.
