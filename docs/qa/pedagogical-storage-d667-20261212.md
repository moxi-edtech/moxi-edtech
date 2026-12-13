# Storage pedagógico — execução d667

Aprovação: 73cd17cae (`APPROVE: d6670000-0000-4000-8000-000000000001`). Aplicado exactamente o diff aprovado ao candidato a867 ainda não instalado em hosted.

A política restritiva utiliza o helper documentado `storage.allow_any_operation(text[])` para permitir apenas `object.get_authenticated` e `object.get_authenticated_info`, mantendo âmbito, sessão e atestação. A ausência do helper bloqueia a instalação. Não foi alterada nenhuma política legada ou de escrita.

PG17 descartável: `run_pedagogical_artifact_policies.sh` PASS, incluindo ausência de operação, assinatura/listagem negadas, leitura autenticada autorizada, isolamento, revogação, protecção PII, detecção de drift e regressão legada. O helper Storage é um double explícito apenas neste runner SQL. Python py_compile e git diff --check PASS.

HTTP real: acrescentada negação de assinatura ZIP/PDF individual, batch e listagem. A fixture real NÃO substitui o helper. O CI anterior falhou ainda no setup por autenticação do `supabase_admin`; agora a credencial do contentor descartável é usada sem a imprimir. Docker local indisponível, portanto novo CI HTTP e compatibilidade do helper instalado ainda por comprovar. A cadeia anual integral permanece pendente.

Sem alterações hosted, de dados reais ou de histórico. Não activar nem promover enquanto faltarem as dependências de privacidade e escritores, validação HTTP real e homologação institucional. Sem custos novos. Trabalho paralelo do mesmo worktree preservado fora deste commit.
