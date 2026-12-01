# Figma Generation Manifests

[Referência canónica](../visual-reference.md). Estes manifestos são especificações de preparação, não scripts executáveis nem autorização para gastar quota. Gerar somente após verificação de todas as pendências do lote.

- [Lote 00 — Foundations](batch-00.json)
- [Lote 01 — Professor — criação de provas](batch-01.json)
- [Lote 02 — Escola — provas e impressão](batch-02.json)
- [Lote 03 — Notas](batch-03.json)
- [Lote 04 — Financeiro e boletim](batch-04.json)
- [Lote 05 — Bolsas](batch-05.json)
- [Lote 06 — Calendário](batch-06.json)
- [Lote 07 — Aulas e planos](batch-07.json)
- [Lote 08 — Fecho de caixa](batch-08.json)
- [Lote 09 — Dispositivos e motion](batch-09.json)

## Gate antes de cada chamada
1. Fixar SHA do produto, conferir rotas, rótulos, papéis e estados, roteiro e dados sintéticos. Listar cenas com início/fim, duração, camada e acção. Não preencher lacunas por conjectura.
2. Conferir frames de referência no ficheiro mestre, fonte Sora, componentes, variáveis, permissões e página de destino. Fazer uma chamada de leitura agrupada quando disponível, sem abrir cada tela separadamente.
3. Preparar script determinístico e manifesto de IDs; validar localmente estrutura, dependências e unicidade. Se faltar componente obrigatório, parar antes de escrever. Criar apenas em página nova, não substituir originais.
4. Executar um lote coerente por chamada de mutação quando os limites e complexidade permitirem. Registar IDs e links dos nodes gerados. Não prometer número fixo de chamadas.
5. Homologar resultado visual, texto editável, instâncias e ordem de camadas. Só então exportar peças selectivas para Remotion. Consolidar componentes e resolver dependências no mestre, sem duplicar fontes de verdade.

Status inicial: 10 lotes documentados, zero executados nesta fase. Todos aguardam gate; EP01 tem prioridade. Sem screenshots como assets.
