# PR #667 — diagnóstico e correcção do CI no HEAD 9dc736b8
Data: 2026-12-13
Base da intervenção: 9dc736b8d84d49c517fed6efbf4077ac60ccd844.

## PostgreSQL 17 com polos
A falha foi reproduzida sem modificar grants. O erro ocorre na primeira asserção que chama public.curriculo_self_service_allowed_v1 como authenticated. Esse gate é SECURITY INVOKER e lê escola_users antes de verificar a activação de polos. A fixture concedia a leitura apenas a klasse_curriculum_writer; também não concedia USAGE de cc_security a authenticated.

O catálogo de homologação confirmou SELECT existente para authenticated sobre escola_users, USAGE de cc_security e EXECUTE dos helpers de polo. Confirmou também RLS activa: leitura do vínculo próprio, guarda de sessão e restrição do executor à escola/actor actuais. A correcção representa essas condições apenas na fixture descartável. Nenhum grant, política, função ou dado hosted foi alterado.

Foram acrescentadas asserções para confirmar que a fixture permite apenas o vínculo próprio, não concede INSERT/UPDATE/DELETE e nega a leitura após revogação. O papel de execução permanece sem BYPASSRLS. Os candidatos 0667/7067 e os seus predicados não foram alterados.

## Regressão unitária
O teste antigo exigia que a navegação recebesse canManage. A página passou legitimamente a utilizar canOpenCurriculum, derivado de canManage ou de canUsePedagogicalCourseInstallScope. A asserção agora verifica as duas dependências e o argumento efectivo. Mantêm-se os testes de escola/actor, gates, isolamento e composição do workspace canónico.

## Evidência local
- Reprodução inicial: permission denied for table escola_users no mesmo ponto do CI.
- Depois de representar SELECT: a mesma fixture expôs o USAGE ausente de cc_security; a existência desse privilégio também foi conferida no catálogo.
- PostgreSQL 17 descartável aprovado: plano/classes, CAS, instalação atómica curso + MED, rollback por calendário ausente/ambíguo, escrita directa negada, cobertura completa/parcial de polos, turma sem polo, sessão revogada, remoção do contexto e revogação comprometida enquanto aguardava o lock.
- 25 testes unitários dirigidos aprovados.
- Suíte unitária web completa local: 2.471 aprovados, 4 ignorados, 0 falhas. CI remoto deve ser conferido no commit final.

## Fronteiras e rollout
Não há alteração de UI, escritor de negócio, migração candidata ou política hosted nesta correcção. UX, consultas, custos e latência de produção: sem alteração. Os testes de PG17 utilizam sessões sintéticas; não substituem homologação hosted/JWT real. A PR permanece draft, sem autorização de merge ou deploy.
