# Pipeline de produção

1. Auditar o fluxo na main, fixar SHA e caminhos relevantes; identificar papel autorizado, condições, estados e rótulos exactos.
2. Escrever roteiro e cenas (início, acção, fim, continuidade, duração e enquadramento). Marcar lacunas em vez de inventar.
3. Reconstruir no Figma com componentes e texto nativos, Auto Layout, instâncias e variantes. Ficheiro existente: https://www.figma.com/design/tIk9zH78wEf3f0TJBWSopN. Preservar a linguagem da primeira entrega aprovada.
4. Homologar visualmente contra o produto; conferir fontes, ícones, dimensões, conteúdo e permissões. Não usar capturas como material de produção.
5. Exportar camadas separadas, conservar texto e geometria conforme necessário. Mapear IDs do Figma e assets a cenas do Remotion.
6. Coreografar digitação, cursor, toque, scroll, drawers, câmara, mockups, transições e áudio com timeline determinística.
7. Rever a narrativa e renderizar. Sugestão inicial: 1080×1920, 30 fps; versão horizontal após revisão do enquadramento.

Não ligar cenas a APIs de produção. Dados fictícios consistentes entre portais; nenhum efeito que implique funcionalidade inexistente. Manter trabalho audiovisual isolado do build do SaaS. Quota MCP do Figma anteriormente esgotada: edição nativa manual/plugin local é alternativa, sujeita a homologação. Não assumir transferência automática de animações Figma → Remotion.

Estados: planeado → auditado → roteiro aprovado → Figma desenhado → homologado → animado → renderizado → aprovado. Só avançar após evidência correspondente.
