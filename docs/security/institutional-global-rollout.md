# Disponibilização institucional K12

Director-Geral = `admin_financeiro`; Director Pedagógico = `diretor_pedagogico`; Secretaria = `secretaria`. `admin` e `admin_escola` continuam legados, sem alteração de privilégios ou conversão de contas. O cargo `diretor` mantém o seu contrato preexistente, não é sinónimo de Director-Geral.

O candidato `supabase/ops/candidates/institutional_staff_global_rollout.sql` segue os 17 incrementos da #655, sem replay. Insere rollout para K12 activa sem sobrescrever linhas existentes (opt-out); trigger sem DML sobre perfis/vínculos provisiona futuras escolas activas. Formação e escolas excluídas não entram. A RPC de disponibilidade verifica identidade autenticada, sessão viva, rotação de senha, escola activa, gate e autoridade exacta antes da criação Auth. O escritor canónico continua a verificar o gate no commit. A corrida entre pré-check e Auth permanece sujeita ao fluxo de reconciliação existente; não apagar automaticamente identidade em resultado ambíguo.

O Super Admin encaminha somente o novo perfil ao endpoint institucional de funcionários, sem usar o escritor legado. As duas flags são definidas no build de produção; verificar também os bindings runtime do Worker web antes de activar. Não alterar o gate curricular independente. A #655 foi publicada por dispensa explícita de aceitação hosted com JWT real; esta mudança não representa essa homologação.

Ordem: hash e preflight do candidato; homologação incremental; CI; instalação incremental em produção; release normal da main; verificar bindings, versão activa e isolamento. Nenhuma conta real criada por este rollout.
