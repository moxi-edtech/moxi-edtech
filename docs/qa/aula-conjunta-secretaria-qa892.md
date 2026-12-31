# QA #892: autorização da Secretaria e evidência de escrita

Data: 24/12/2026 UTC. A versão web consolidada #896 está publicada. O incremento #892 foi instalado **somente em homologação** com aprovação explícita. Produção permanece sem ele.

## Evidência verificada
- CI PG17 descartável do head 9ba58e39: teste da aula conjunta em rascunho, separação, publicação em bloco e concorrência aprovado.
- Instalação incremental em homologação: 5 novas funções, ACLs conferidas; funções internas sem EXECUTE para anon/authenticated/service_role; as três RPCs públicas só para authenticated.
- Probe de roles com identidades sintéticas e sessão existente sob contexto SQL authenticated: DG e DP autorizados, Secretaria e professor recusados (42501). Isto é prova do contrato instalado, não login HTTP.
- Em duas transacções revertidas, DG e DP passaram guardar, mover, reler, desfazer, juntar duas turmas nunca publicadas, separar, juntar novamente e publicar atomicamente. Atribuições preparadas pelo DP dentro da mesma transacção; a publicação não ficou persistida. Antes/depois: 33 versões e 135 tempos; mesmo digest; zero atribuições nas duas turmas de teste. Sem alteração de dados reais.
- Ainda falta testar a interface autenticada com escrita efectivamente persistida e posterior reposição do estado sintético.

## Causa da falha da Secretaria
O guarda interno `assert_shared_lesson_school_scope` ainda não contempla as três variantes já autorizadas pelo escritor normal (`secretaria`, `admin_secretario`, `secretaria_financeiro`). O corpo instalado tem o mesmo hash nos dois ambientes. O escritor de revisão de seis argumentos também tem divergência: produção já inclui os três papéis; homologação tem o predecessor sem eles.

A proposta alinha só essas duas listas com o escritor canónico, preservando identidade de utilizador, escola, sessão real, escopo de classe, capacidades do domínio pedagógico, proprietário, configuração, ACL e RLS. Verifica os hashes exactos conhecidos e recusa divergência. O escritor de cinco argumentos alterado pela #892 não é tocado.

## Gates
1. CI PG17 com prova positiva dos três papéis e negativas existentes.
2. Autorização específica antes de instalar este novo incremento apenas em homologação; a autorização anterior cobriu #892, não este candidato.
3. QA autenticada da gravação e da leitura da Secretaria, incluindo isolamento entre escolas; testar rascunho persistido e reposição usando exclusivamente turmas sintéticas dedicadas.
4. Autorizar separadamente eventual publicação de SQL em produção. Sem replay; nenhum horário real deve ser alterado.

