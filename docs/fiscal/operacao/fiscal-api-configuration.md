# Configuração da API fiscal na Central

Caminho único: Super Admin → Configurações → Fiscal → API do fornecedor fiscal. A configuração pertence à escola seleccionada e à sua entidade fiscal primária. O catálogo de fornecedores e a ligação canónica continuam a definir a identidade; o novo formulário guarda os dados de preparação de ligação, sempre desactivada. Não cria um segundo motor nem altera pagamentos, documentos, séries ou a subscrição.

## Preparação e rollout
- Candidato SQL `fiscal_provider_api_setup_v1.sql`, depois da fundação do fornecedor. Não está nas migrações automáticas.
- Provisionar uma chave de cifragem dedicada por ambiente, uma única vez, através de um segredo do servidor. Não utilizar chaves de outros serviços nem levar chaves reais para QA.
- As credenciais são de escrita exclusiva no formulário. A configuração nunca faz pedidos ao fornecedor, e não concede autorização de emissão.
- O teste real requer o contrato e o adaptador específico revisto, endpoint previamente autorizado, autenticação comprovada sem emissão, gestão de rotação e reconciliação de operações. O próximo incremento deve consumir a ligação canónica e revalidar a versão da configuração; um teste antigo não autoriza outra credencial ou empresa.
- Só depois da homologação do fornecedor e decisão de rollout, o controlo de activação por escola pode disponibilizar o fiscal oficial nos portais Financeiro e Direcção. Não é necessário um deploy por escola.
- Nenhum novo serviço pago, chamada externa, job ou alteração fiscal em produção nesta proposta.

## Evidências a concluir
Testes unitários de cifragem autenticada, normalização do endereço e escopo; regressão de interface da Central com dados sintéticos; teste PostgreSQL 17 de permissões, isolamento, revisão e ligação desactivada. Depois CI, homologação com credencial fictícia e validação de limpeza. O candidato e a provisão de chave remota requerem aprovação própria.
