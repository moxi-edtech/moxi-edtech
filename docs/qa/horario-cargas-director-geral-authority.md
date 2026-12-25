# Preencher cargas em falta — Director Geral (incremento independente)

## Diagnóstico (2026-12-24; só leitura)
- `DirectorTimetableEditor.fillLoads` envia POST a `/api/escolas/{id}/horarios/cargas/auto` com turma, estratégia `preset_then_default` e `overwrite:false`.
- A rota já valida utilizador, escola, autorização `authorizePedagogicalManage` (inclui exactamente `admin_financeiro` e `diretor`), turma da escola e chama o RPC `horario_auto_configurar_cargas`. O overview já concede `fillLoads` a estes dois papéis. Não é necessário alterar o botão nem criar outro escritor.
- A função instalada em homologação e produção tem corpo `fb702cf695071b731c0f57aa9dcbc310`, proprietário postgres, SECURITY DEFINER, search_path=public, EXECUTE de postgres/authenticated/service_role, sem anon. Depende de `is_escola_admin`, cujo corpo é `b2e482d8c748ab03bbc854db5b2b0299` e só admite admin/admin_escola. Isto explica a falha após a pré-autorização HTTP.
- O contexto institucional instalado é idêntico nos dois ambientes, `491971b62428546b0a8c7958005b1f07`, e valida identidade, sessão viva, rotação, suspensão, escola activa K12, vínculo exacto, bloqueio de legado e rollout dos novos directores.

## Contrato de correcção
O candidato forward-only `supabase/ops/candidates/horario_cargas_director_geral_authority_v1.sql` muda só o escritor existente. Ao preencher cargas em falta com representação de DG (`admin_financeiro` ou `diretor`), exige contexto vivo, escola/turma correspondentes e estratégia canónica, sem autorizar overwrite. Preserva a via anterior de administrador e o acesso global previamente admitido, agora exigindo contexto verificado; uma alegação JWT global isolada não concede autorização. A matriz lida também tem de pertencer à escola. Nenhuma alteração ao helper genérico, aos papéis, grants ou políticas RLS. Cálculo e DML originais preservados.

Não estende a autorização do director pedagógico nem da secretaria nesta PR: esses perfis têm fronteiras próprias (incluindo capacidade e polo), e o overview/rota de preenchimento actual não os admite. Não muda horários publicados, aulas conjuntas ou os testes em curso.

## Prova prevista
O CI PG17 cria BD descartável com o corpo histórico idêntico ao instalado, ACL restrita, e contexto institucional real extraído do repositório com hash verificado. Reproduz falha de DG legado, instala o incremento duas vezes (idempotência) e testa directamente o RPC que a rota utiliza: 2 DGs, uma carga apenas, valor do currículo, preservação da carga existente, disciplina fora do horário, outra turma, outra escola, relação de matriz de outra escola, proibição de overwrite, idempotência, escopo exacto, papéis excluídos, alegação JWT global, suspensão, bloqueio, expiração de sessão, rotação e rollout desactivado; mantém overwrite para admin e helper is_escola_admin inalterado. O fixture não é uma sessão de browser real.

Nenhuma aplicação em homologação ou produção nesta PR. Após CI verde, falta instalar exclusivamente em homologação (autorização separada), provar o POST e o botão autenticados em turmas de teste próprias nos dois perfis de Director Geral, repor cargas e confirmar dados fora do âmbito. Só depois promover o incremento exacto `18b11b0a56e1d780fe9f1354240595ae` com verificação de ACL e hash, sem replay.
