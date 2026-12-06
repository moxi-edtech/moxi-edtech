# Cutover PR #560
run_id: 7fd56000-2d26-4c86-9c11-a273cf72599d
Source: a273cf72599de76cc85c61f777b930273daf138a

CI 20/20; homologação funcional aprovada; 86 turmas operacionais e 774 ofertas alinhadas em produção. Preservar histórico. Antes de publicação: aprovação formal, revalidar heads/ACL, confirmar backup e ensaiar reversão em homologação. A aplicação do lote completo contra baseline de produção ainda não foi ensaiada. Suspender escritas académicas durante cutover. Aplicar forward.sql numa transacção e registar versão no ledger Supabase. Verificar schema, RLS, ACL, guardas, contagens e invariantes antes de merge exacto do source na main. Validar deploy Vercel. HTTP autenticado dispensado, não aprovado. Em falha, manter escritas suspensas, reverter aplicação e restaurar baseline pelo rollback.sql somente se não houver grupos/escolhas gravados; caso contrário corrigir para a frente. Rollback mantém colunas/checks aditivos e restaura permissões anteriores, inclusive grants legados de TRUNCATE/TRIGGER. Não eliminar histórico ou ledger. Não executar automaticamente.

## Evidência de ensaio de reversão

PostgreSQL 17.12 de homologação: execução integral do rollback.sql com COMMIT final substituído por ROLLBACK. Resultado ROLLBACK_REHEARSAL_PASSED; 22 hashes das definições restauradas verificados pelo script; zero novas políticas no estado revertido; EXECUTE da RPC de escolha negado a authenticated. O rollback final preservou o ambiente instalado. O ensaio não equivale à aplicação do lote forward contra o baseline efectivo de produção, nem certifica equivalência integral de ACLs. Produção intacta. Aprovação formal pendente.
