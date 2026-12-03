# KLASSE Payments Experience 2.0

Base: main 7711b64. Escopo: Portal do Aluno (mobile/desktop), Secretaria e Admin Financeiro.

## Escopo revisto: recebimentos manuais

Transferências bancárias (incluindo aplicações bancárias) e upload de comprovativo. Gateway/AppyPay permanece no código, inactivo nesta experiência e fora dos critérios de entrega. Sem SMS: não criar nem alterar automações Connect. E-mail transaccional após validação humana de propina, se existir endereço registado plausível; sem e-mail não há bloqueio nem fallback SMS.

## Decisões
- Priorizar propinas vencidas, mais antigas primeiro; depois a vencer, em verificação, futuras e histórico. Não bloquear outras competências sem regra formal. Usar data de Angola e não inferir atraso sem vencimento.
- Apresentar próxima obrigação e permitir comprovativo conjunto de até 24 propinas; preservar meios disponíveis e estados financeiros existentes.
- Secretaria Digital: pedidos em curso primeiro, catálogo e documentos disponíveis. Separar confirmação financeira de emissão efectiva.
- Central de Recebimentos transversal: novos comprovativos por validar; pagamentos electrónicos verificados não exigem nova aprovação. Leitura do alerta não resolve a tarefa.
- Manter Drawer-First para aluno, Modal-First para escola; verde de marca, ouro para acções; sem novos textos de compliance.
- Nenhuma alteração de ledger, recibos, RLS, gateway ou migrações históricas nesta primeira entrega.

## Entrega incremental 1
- Prioridade e rótulos de competências, CTA para a próxima propina, selecção das atrasadas, ordenação de documentos.
- Actualização visível das filas (fallback 20 s + foco), sem subscrições adicionais, escola explicitamente filtrada na Secretaria.
- Acesso ao comprovativo dentro do modal (abre em separador); não confundir ficheiro com confirmação bancária.

## Entregas seguintes / gates
- Fila canónica por lote antes da paginação; contadores de operações (não linhas), limites, autorização por escola/papel e concorrência; paridade da validação de lotes nos dois portais.
- Eventos duráveis transaccionais de comprovativo submetido e pagamento confirmado; reutilizar feed existente, alerta persistente sidebar/dashboard e recuperação de eventos; meta p95 <3 s com sessão activa.
- Identidade permanente do comprovativo e URL curta assinada por acesso autorizado; migração incremental compatível, não reescrever histórico.
- Preview seguro de PDF/imagem no modal, sem confiar em OCR como confirmação.
- Checkout comum propina/serviço, estado do pedido separado da cobrança, emissão automática somente se elegível; não activar AppyPay sem homologação.
- Validar saldos, bolsas, pagamentos parciais, transferências, recibos, acesso cruzado, reenvio, confirmação concorrente, datas/ano lectivo, visual mobile e desktop. Homologar incrementalmente, sem replay do esquema histórico.

## Segunda entrega
- Dados bancários copiáveis e fluxo de upload comum; assinatura dos ficheiros verificada no servidor e nomes de objecto aleatórios.
- Fila agrupada por lote real, validação por RPC partilhada, eventos genéricos persistentes, pré-visualização por acesso autorizado com URL curta e e-mail em outbox.
- Migração nova 20280109000000; nenhuma migração histórica alterada. Homologar incrementalmente e não aplicar em produção antes dos gates.

## Homologação incremental — 03/12/2026

- PostgreSQL 17: migration original testada com a projecção do catálogo instalado (view de pendências, funções reais de autorização/validação/alocação e políticas SELECT/UPDATE/ALL recuperadas por consulta read-only em produção). Dados e actores sintéticos; não é um dump integral. Helpers de Auth/centro são simulados para esta fixture, não há replay de migrações antigas nem alterações à produção.
- O gate dedicado valida a autorização, a separação entre escolas, agrupamento e montante, imutabilidade, idempotência e alocação financeira, confirmação de serviço, rejeição, deduplicação de eventos/e-mail e grants anon.
- PR #533: excepção circunscrita aos dois jobs de replay histórico; mantém os restantes contratos e o replay manual e de outras PRs. O gate novo verifica que só a migration desta frente muda. O dump integral está bloqueado por permissões da ligação, pelo que a homologação é de contratos instalados relevantes, não de todos os triggers de produção.

## Comprovativos múltiplos e optimização
- Uma transferência pode cobrir todas as propinas ou um subconjunto; cada grupo tem ficheiro, lote e decisão próprios. O drawer não volta a enviar grupos já aceites após falha parcial.
- Compressão no browser: até 1600 px no lado maior, WebP/JPEG, alvo 350 KiB, limite 1 MiB de imagem. PDF original preservado, máximo 4 MiB para respeitar o limite normal de payload Vercel de 4.5 MB sem aderir a beta/infra adicional. Imagem original até 20 MiB e 24 MP. Processamento e upload sequenciais; libertação do bitmap e canvas.
- O servidor verifica assinatura, dimensões e tamanho. SHA-256 dos bytes recebidos, calculado no servidor, com lock por escola/aluno/hash impede reutilização exacta de ficheiro em lote pendente/liquidado distinto; reenvio de prova rejeitada permanece permitido. Hash não autentica a transferência bancária nem detecta edições/fotografias diferentes da mesma operação, ou provas legadas sem hash.
- A única migration desta PR ainda não constava do ledger de produção na consulta read-only de 03/12/2026; foi complementada antes de qualquer aplicação, sem tocar em migrations antigas. Homologação incremental mantém-se obrigatória.
