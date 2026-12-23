# QA autenticada permanente Alfa/Beta (homologação)

## Scope e identidade

O job opcional `authenticated-qa` corre **depois** da promoção manual do head aprovado, no mesmo workflow serializado de homologação, num runner separado com **só** checkout da main protegida. Recebe o SHA e IDs de versão app/auth devolvidos pelo job de promoção. Não recebe token Cloudflare de deploy, chave service role, dados de produção ou código-fonte da PR. Não efectuar uploads manuais concorrentes durante a QA: a correlação é com a promoção imediatamente anterior, não uma leitura autónoma das versões activas via token de gestão.

- Alfa: `4089c237-b2f8-4317-b2d5-8a9db07284af`, `klasse-homologacao-alfa`.
- Beta: `bc4c3a28-d60d-43e7-b8f7-24604fe3dfce`, `klasse-homologacao-beta`.
- Somente Supabase stage `hjmcxqchhqrjxdwrootk` e os dois Workers stage Auth/App já existentes. Sem chamadas ou credenciais de produção.
- Sete perfis em cada escola: director exacto (`diretor`), director pedagógico, direcção-geral operacional (`admin_financeiro`), `admin_escola` sem autoridade global, secretaria, professor, aluno. Contas separadas, vínculo único confirmado no provisionamento, sem exigir actualização de senha da fixture.

## Setup uma vez, pelo administrador

1. Criar GitHub environment **cloudflare-homologacao-qa**, deployment branch main **exclusivamente**, responsáveis/reviewer autorizado se suportado. Não alterar a environment de deploy.
2. Secret `KLASSE_QA_ACCOUNTS_JSON`: objecto JSON com as chaves `alfa` e `beta`. Em cada uma:
   - `school_id`, `slug`: exactamente as constantes acima.
   - `class_ids`: UUIDs de uma ou mais turmas sintéticas activas e abertas já confirmadas nessa escola, não tentativas de criação.
   - `student_id`: UUID do **aluno sintético**, não do utilizador Auth; associado à conta `aluno` e matrícula activa elegível.
   - `accounts`: objecto com exactamente `diretor`, `diretor_pedagogico`, `admin_financeiro`, `admin_escola`, `secretaria`, `professor`, `aluno`. Cada valor tem as duas chaves `email` e `password`, email `qa.<alfa|beta>.<role>@classe.invalid` e senha única de 12–128 caracteres (preferir 24+ aleatórios). Nenhuma senha ou JSON real em PR/chat/logs.
   - Opcional `joint`: `target_class_id` (da lista class_ids), `matrix_id`, `teacher_user_id`, de uma fixture de disciplina não atribuída com conflito de horário existente. Omitir até a fixture ser comprovada; nunca inventar IDs.
3. Copiar **apenas** os secrets `KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID` e `KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET` do Service Auth aprovado para app/auth stage para esta environment. Não adicionar bypass, mudar policy humana ou copiar token de publicação. A validade recomendada do Service Auth segue a autorização do administrador (um ano). Segredo não vai no runner que compila candidato ou instala Playwright.
4. Preparar/confirmar currículo publicado, três períodos válidos, turmas activas, pelo menos uma pauta elegível, um docente ligado ao perfil e aluno com matrícula em ambas escolas através dos fluxos canónicos, sem dados reais ou alteração de produção. A Alfa/Beta devem ter IDs distintos. Fixture incompleta é **FAIL**, não PASS.

## Executar

Na acção **Cloudflare Homologação**, seleccionar `authenticated_qa=true` e a PR/SHA aprovados. O job usa Chromium Playwright pinado em runner dedicado e contexto novo para cada um dos 14 perfis, entra via formulário real de Auth e handoff real, espaça os logins e não extrai cookies/tokens. Injecta headers Service Auth apenas nos dois hosts stage, cancela rede a outros hosts e bloqueia requests de negócio que não sejam GET/HEAD/OPTIONS (excepções estritas para login, handoff e refresh Auth). Sem screenshots, trace, storageState, HAR, credenciais ou DTOs nos logs. Resultados são rótulos fixos por escola/perfil/check, códigos HTTP e totais. Cleanup fecha sessões do browser; não altera matrícula, nota ou horário. Não confundir autenticação com atribuição efectiva de papel: o provisionamento deve comprovar os sete vínculos exactos; a QA verifica destino e contratos efectivos.

| Perfil | Prova positiva obrigatória | Prova negativa |
|---|---|---|
| Director exacto, DP, DG operacional | login no destino escolar; roster live completo das turmas previstas; resumo de pautas do tenant não vazio; quadro e lista de turmas reais (nome de cada fixture visível) | horários/notas de outra escola negados |
| Admin escola e Secretaria | login no seu portal; roster e resumo académico do próprio tenant | horários/notas de outra escola negados |
| Professor | login no seu portal; perfil próprio com email correspondente ao actor sintético | perfil de outra escola e leitores administrativos próprios/alheios negados |
| Aluno | login no seu portal; horário próprio com matrícula, publicado ou explicitamente não publicado | outro aluno e leitores administrativos próprios/alheios negados |

O director exacto anteriormente recebeu 403 em páginas de turmas/horários. **Não** aceitar esse 403 como comportamento esperado: este gate deve falhar quando houver disparidade. A rejeição é 403/404 e não 200 vazio, erro de transporte ou redirecção para login. O resumo só passa com escola, ano, período, total não vazio e contagem consistente.

Se `joint` estiver definido, consulta o GET canónico de propostas docentes do quadro nos três perfis director; verifica turma/matriz/ano, candidato e conflito verdadeiro. Não chama writer, não confirma aula conjunta e não certifica remanejamento persistido/rollback. Testes de escrita de #840 necessitam overlay por execução com confirmação e limpeza separadas, ou ambiente descartável; não reusar a baseline permanente. Sem fixture, este cenário não consta como PASS.

## Verificações financeiras (opcionais)

Com `financial_qa=true`, além de `authenticated_qa=true`, a QA confirma quem lê dados financeiros. Só tem sentido com as migrações da #849, #850 e #854 aplicadas em homologação; este workflow não as aplica. Sem elas, o resultado esperado é FAIL.

| Perfil | Rotas (pagamentos, saldo, resumo) | Tabelas `financeiro_ledger` e `pagamentos` pela Data API |
|---|---|---|
| Secretaria, director | 200 | Só a própria escola |
| DG operacional (`admin_financeiro`) | 200 | Não verificado |
| Director pedagógico, professor | 403 | Nenhuma linha |
| Aluno | 403 | Só as suas linhas |

Todos os perfis lidos pela Data API têm também de receber zero linhas da outra escola. Esta parte usa o login oficial do Supabase Auth com a chave pública de homologação, mantém o token só em memória e termina a sessão com `scope=local`. É a única excepção à regra de não usar tokens. Não há escritas de negócio.

Uma lista vazia só conta como prova se a secretaria vir linhas do aluno QA e de outros alunos. Caso contrário, a tabela aparece como `NOT_PROVEN` e não soma ao total. Em 22/12/2026, o ledger tinha 176 linhas por escola e `pagamentos` nenhuma: falta criar pagamentos de teste pelo fluxo de balcão.

Não cobre registo de pagamentos, conciliação, estornos nem fecho de caixa.

Falha QA deixa o workflow vermelho, sem reverter automaticamente uma versão por defeito funcional preexistente; o rollback de saúde de infra continua no job de promoção. A entrega não fica certificada. Revisar o erro, corrigir fixture ou software e reexecutar o mesmo fluxo. CI sintético não equivale a resultado real.

## Evidência e limite

Testes locais de contrato cobrem esquema exacto, perfis/senhas únicos, escolas distintas, origem protegida, ausência de token privilegiado, isolamento de rede e bloqueio de escrita, landing por papel, roster/grade exatos e fixture conjunta opcional. Nenhuma conta, policy, token, matrícula, horário ou deploy criada/alterada por esta PR; os testes reais dependem do provisionamento e da sua primeira execução autorizada.

Preparação curricular explícita por Auth/RPC: [Workflow e limites](homologacao-qa-curriculos.md). Não substitui a QA da UI.
