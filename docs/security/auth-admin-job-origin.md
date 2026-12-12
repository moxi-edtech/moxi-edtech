# Destino do Auth admin job

`callAuthAdminJob` escolhe o destino apenas por configuração do servidor:

1. `AUTH_ADMIN_JOB_ORIGIN`, origem HTTPS explícita sem caminho, credenciais ou query.
2. `VERCEL_URL`, hostname do próprio deployment fornecido pela Vercel.
3. Em desenvolvimento, loopback com `PORT` (3001 por omissão).

Em produção, ausência de configuração válida recusa o envio antes do fetch.
URL do pedido, Host e cabeçalhos de encaminhamento não participam da escolha.
Redirects são recusados para impedir encaminhamento do `x-job-token` a outro
destino. O pedido tem timeout de 15 segundos e não é cacheado.

Fora da Vercel, configurar `AUTH_ADMIN_JOB_ORIGIN` no servidor antes de publicar.
Confirmar a acessibilidade do endpoint interno na homologação, incluindo eventual
protecção do deployment. Este incremento não altera variáveis, tokens ou deployments.
