# Gate de autorização — PR #576

Auditoria de 2026-12-07. **Bloqueia a integração.**

## Evidência efectiva

Produção e klasse-homologacao: PostgreSQL 17; RLS activa nas três tabelas, grants INSERT/UPDATE/DELETE para authenticated, políticas coincidentes:
- escola_users: INSERT/UPDATE autorizados por current_escola_id() ou user_has_role_in_school com grupos administrativos e Secretaria; sem restrição do papel de destino. DELETE por current_escola_id().
- escola_administradores: política ALL baseada na escola do profile.
- profiles: UPDATE do próprio registo; guard_global_profile_role protege papéis globais, mas não todos os papéis escolares. A actualização de role sincroniza Auth via trigger.
- user_has_role_in_school expande admin e secretaria para admin_financeiro. Não é uma autorização exacta de delegação.

Teste executado somente em homologação, com duas escolas e três identidades sintéticas, usando SET LOCAL ROLE authenticated e claims simulados. Cada escrita foi revertida em subtransacção. A excepção final ZX002 reverteu todas as fixtures; consulta posterior confirmou zero escolas/utilizadores de teste e zero vínculos.

| Caso | Observado | Esperado | Estado |
|---|---|---|---|
| Ler secretário próprio | 1 | 1 | PASS |
| Ler vínculo de outra escola | 0 | 0 | PASS |
| Promover secretário a admin | 1 | 0 ou 42501 | FAIL |
| Associar identidade de outra escola como admin | allowed | 42501 | FAIL |
| Autopromoção no vínculo | 1 | 0 ou 42501 | FAIL |
| Autopromoção em profiles | 1 | 0 ou 42501 | FAIL |
| Autopromoção global em profiles | 42501 | 42501 | PASS |

A execução SQL usou claims simulados, não tokens assinados nem HTTP; não demonstra exploração por um JWT real em produção. O teste negativo de associação utilizou deliberadamente um user_id conhecido da outra escola. Nenhuma escrita em produção.

## Próximo gate

1. Inventariar escritores de escola_users, escola_administradores e profiles (incluindo RPCs SECURITY DEFINER, triggers e Auth jobs); manter fluxos legítimos de provisionamento, matrícula, transferência, mudança de contexto e revogação.
2. Reconciliar autorização por vínculo actual e papel de destino; remover atalhos por contexto isolado ou profile mutável; proteger alterações de role, global_role, user_id, escola_id e selecção de escola.
3. Reutilizar autoridade existente de provisionamento privilegiado. O fluxo #576 actualmente tenta upsert de profiles com cliente autenticado, sujeito a RLS que só permite INSERT ao Super Admin. Testar o caminho positivo e evitar relaxar a política apenas para fazê-lo funcionar.
4. Testar update/toggle/invite, RPCs, sessões revogadas, claims desactualizados, reenvio, concorrência e rollback. Preservar Super Admin e fluxos existentes de todas as escolas.
5. Exigir 7/7 casos desta auditoria, mais cobertura de DELETE e escola_administradores, paridade HTTP e PostgreSQL 17. Não aplicar mudanças à produção até aprovação.

Sem alteração UI, sem migração ou alteração de política neste commit de auditoria.
