# Ligar um fornecedor fiscal

Estado: só sandbox. Nada aqui autoriza emissão oficial.

## Três passos

1. **Adaptador.** Um ficheiro em `apps/web/src/lib/fiscal/providers/` que implementa `FiscalProvider` (`types.ts`). As credenciais ficam dentro dele, no servidor.
2. **Registo.** Uma linha em `plugs.ts`.
3. **Catálogo.** A linha do fornecedor em `public.fiscal_provider_plugs` passa de `draft` a `sandbox`, com as capacidades provadas. É uma alteração SQL revista; não há ecrã nem função que o faça.

Mais nenhum ficheiro refere um fornecedor pelo nome, e um teste falha se isso acontecer. O ecrã do Super Admin, o worker, os pagamentos e os documentos lêem tudo do adaptador e do catálogo.

## O que o adaptador tem de provar

`tests/unit/support/fiscal-plug-conformance.ts` corre para todos os adaptadores registados: repetir um pedido não emite duas vezes, um resultado incerto é reconciliável, empresas não se misturam, e só declara o que implementa. Usar um transporte gravado ou local: o CI nunca chama o parceiro.

`credentials` diz a que endereços a chave da escola pode ser enviada e como prová-la sem emitir. Sem ela, a Central guarda a chave mas não permite testá-la.

`issue`, `lookup` e `reconcile` são obrigatórias. As restantes mudam o comportamento:

| Capacidade | Sem ela |
|---|---|
| `creditNote` | O estorno conclui-se; a nota de crédito fica pendente com o motivo, para tratar com o fornecedor |
| `pdf` | O portal não oferece PDF. O KLASSE nunca desenha um substituto |
| `saft` | A exportação nativa pára e diz quem emitiu os documentos em falta |
| `cancel` | Ainda não é usada por nenhum fluxo |

Só conta o que o adaptador oferece **e** o catálogo aprova.

## Documentos

- Cada documento guarda quem o emitiu, com o nome desse dia. Trocar de fornecedor não altera o histórico, e o PDF continua a ser pedido a quem emitiu.
- Em sandbox todo o documento é marcado sem valor fiscal, incluindo os do sandbox do próprio parceiro.
- A escola e as famílias vêem apenas o documento fiscal certo. O nome do fornecedor e o estado "Fiscal activo" só aparecem ao Super Admin.
- O recibo operacional ganha uma linha com o número do documento fiscal, ou a indicação de que falta emitir. Sem documento fiscal, o recibo fica igual.

## Por decidir com o primeiro fornecedor

Webhooks, limites de chamadas e o estado de produção no catálogo. Hoje a base não aceita sequer esse estado.
