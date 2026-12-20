# Incidente P0 de autenticação — 2026-12-07

## Evidência de produção
Entre 13:22 e 13:37:26 UTC, os logs Edge do Supabase registaram 148 respostas 200 e 56 falhas (54 HTTP 504 + 2 HTTP 522) na RPC `klasse_password_rotation_status` originadas pelas funções da Vercel. Também ocorreram 12 falhas 504 e 1 falha 500 na renovação de sessão, e 1 falha 504 no login por senha. Vercel reportou middleware sem resposta durante 25 s. O projecto reportou ACTIVE_HEALTHY; nenhuma espera por bloqueio foi observada na amostra de pg_stat_activity. Estes dados não provam a causa da indisponibilidade do fornecedor.

## Alterações
- Reutilizar cliente Supabase por objecto request/response. Sem cache de autorização entre pedidos.
- Coalescer apenas refreshes HTTP simultâneos de payload e cabeçalhos idênticos, mesmo projecto e instância. Chave SHA-256 integral; sem persistência nem reaproveitamento de resposta concluída. Não é lock distribuído; não impede conflitos entre regiões, browser e instâncias.
- Cookie e bearer iguais podem partilhar uma única validação explícita do JWT no PostgREST; identidades distintas continuam independentes. 409/429/5xx não constituem prova de revogação; devolver 503 fail-closed e preservar cookies já renovados.
- Eliminar o feed inactivo (administrativo/operacional) e pedidos sobrepostos. Suspender chamadas em abas ocultas, abortar pedidos obsoletos, backoff até 300 s.
- Notificações usam o evento de sessão do cliente browser apenas para filtrar por destinatário; RLS continua a autorizar cada operação. Sem retries agressivos, sem chamadas redundantes a getUser; limpar resultados na troca de sessão.
- Preservar o mecanismo canónico de verificação de rotação, o pre-request e RLS. Não se altera DB, flags, TTL de JWT, papéis ou permissões.

## Gates
CI, verificação de cookie propagado até aos handlers, login normal/recuperação, sessão revogada, bearer divergente, mudança de escola/conta e desktop/mobile com várias abas. Medir RPC/min, refresh/min, taxa de 5xx e latência antes/depois. A coalescência é local; se conflitos distribuídos persistirem, estudar coordenação sem cache de autorização e sem guardar refresh tokens num serviço externo. Sem replay histórico ou teste HTTP autenticado de produção nesta frente.
