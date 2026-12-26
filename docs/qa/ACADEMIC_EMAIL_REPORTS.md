# Relatórios académicos por e-mail — auditoria, contrato e entrega

Brief David 24/12/2026. Base: `main` em `01310d92`. Sem e-mails reais,
sem SQL em produção, sem merge nesta entrega (PR draft).

## Organização final — progresso por turma e alunos (26/12)

A pedido do David, a visualização tem uma linha simples na Direcção com
alunos distintos com avaliação completa / alunos identificáveis no âmbito
das pautas, sem título ou cartões globais. Para professores, não se duplica
o resumo: apenas as barras por turma. Cada barra individual representa
alunos com avaliação completa / alunos identificáveis. O fecho oficial é um estado secundário: 100% das avaliações
registadas não significa pauta fechada. O assunto conta turmas por concluir
quando há âmbito validado; sem esse âmbito, utiliza o contrato legado
honestamente. O mapa organiza as turmas originais por classe, curso, turno
e letra; as turmas concluídas também podem aparecer. As turmas com aulas conjuntas não são fundidas no
relatório. Cada professor vê apenas as suas ofertas, as suas próprias
turmas e os seus alunos; não vê agregados ou turmas dos colegas.
Pautas preenchidas mas não concluídas ainda contam como por concluir.

Os totais são derivados do mesmo núcleo canónico em uma passagem.
A classificação de aluno distingue avaliação completa, afectado e
indisponível; uma pauta indisponível não torna um aluno concluído.
Onde não é possível identificar o roster sem inventar factos (por exemplo,
uma pauta histórica congelada), a contagem indisponível é explicitamente
por apurar. Não se somam os totais de alunos por turma ou por pauta para
produzir o total de alunos distintos na escola/professor. A escola não
recebe identificadores ou nomes de alunos pelo contrato de relatório.
Nas barras, 0% fica cinzento; 1–49% vermelho, 50–89% dourado e 90–100% verde, com os códigos exactos fornecidos pelo David para o relatório Zinga: vermelho #DC2626, dourado #E3B23C e verde institucional #1F6B3B; castanho escuro #422006 para texto em dourado e branco #FFFFFF para texto em fundos escuros. As cores das barras são as mesmas no tema claro/escuro quando o cliente respeita o HTML; o texto mantém contraste adequado. Cada célula de progresso incorpora bgcolor e background/background-color inline; a declaração dupla de CSS no tema escuro preserva o significado de cor quando suportado. O modo escuro imposto pelo cliente de e-mail pode ainda alterar a reprodução exacta: confirmar em mensagens reais. Não se mostram cartões globais redundantes. A Direcção tem uma única linha com o total de alunos distintos da escola; os professores vêem directamente as suas turmas. Avisos de dados não disponíveis ou ausência de alunos aparecem quando relevantes. Os testes cobrem os limites 0/1/49/50/89/90/100 e desconhecido.

O mapa de turmas não vazias está limitado a 50 entradas na mensagem (pendentes primeiro) e é novamente limitado pelo orçamento de HTML; o total de turmas omitidas é explícito. O total de turmas sem alunos é indicado em separado.

Em 26/12, a captura recebida do Gmail no iPhone do David demonstrou
que 0% aparece cinzento, 38% vermelho, 75% dourado e 94% verde;
as barras, percentagens e contagens são legíveis no modo claro. A
identificação longa da turma quebrava a letra na linha seguinte.
O rótulo no e-mail passa a ser compacto, por exemplo «11.ª A · Ciências
Humanas · Manhã», sem alterar a identidade da turma no contrato. Nos cursos longos são usadas abreviações reconhecíveis e a identificação completa permanece no título HTML e no texto MIME. Em fonte equivalente a Arial bold a 13px, quatro exemplos medem 195–214px; o HTML também aplica nowrap/ellipsis e 12px para ecrãs pequenos quando o cliente respeita a media query. A percentagem ocupa uma célula fixa de 52px à direita da barra fluida,
na mesma linha, utilizando uma tabela de apresentação compatível com
e-mail sem flex/grid; os casos 0%, 100% e desconhecido foram testados. A
correspondência exacta pixel a pixel e o modo escuro forçado continuam
por certificar, assim como Outlook e Apple Mail.

**Evidência desta versão:** testes locais 56/56, incluindo handlers reais
com serviços sintéticos, validação de âmbito escolar/docente, contagem
distinta, classes indisponíveis, dados desconhecidos, turma com aluno
duplicado e truncamento HTML de 100 turmas. Validado 100% de alunos avaliados com o fecho ainda pendente, sem barras quando denominador é desconhecido, isolamento do assunto por turma e ausência de barra geral de pautas. TypeScript estrito dos
módulos passou. SQL isolado em homologação, sem mutação persistente:
Alfa: 0/5 turmas não vazias, 8 vazias, 0/19 alunos com avaliação completa,
19 afectados, 123 pautas (55 pendentes; 68 sem alunos). Estevão: 0/4
turmas não vazias, 8 vazias, 0/4 alunos com avaliação completa, 4
afectados, 132 pautas (1 concluída, 43 pendentes, 88 sem alunos).
Os leitores paginados e o snapshot anterior continuam exactos após
retirar unicamente os novos campos. Alfa: 77,156 ms/9.768 hits antes,
89,920 ms/9.823 hits com agrupamento, zero blocos físicos ou temporários.
A agregação sintética isolada de 2.500 pautas e 75 mil linhas de roster
passou de 3,963 s para 0,813 s, por remoção do nested loop de 3,735
milhões de rejeições. Temp: 678 blocos lidos/1.153 escritos (~5,3/9 MiB).
Não é prova end-to-end à escala: permanece pendente. Não houve alteração
dos limites de memória nem da infraestrutura. Os artefactos de e-mail foram regenerados com dados fictícios. Os dois
testes pessoais autorizados da versão imediatamente anterior (verde exacto,
vermelho e dourado atenuados) chegaram ao Gmail. A revisão da paleta com os cinco códigos exactos foi posteriormente
enviada apenas a uma caixa pessoal de teste autorizada; ambas as mensagens
chegaram e a Direcção/Professor tiveram os códigos exactos no HTML. A revisão do nome da turma, percentagem ao lado da barra e remoção
do prazo original da apresentação ainda não foi reenviada. O prazo
efectivo e a indicação de prorrogação mantêm-se visíveis; o prazo original
permanece no contrato interno. Rollback com
hashes exactos do PostgreSQL actualizado.

## Primeira iteração de produto — 26/12, após os testes Gmail (histórico)

A pedido do David, os e-mails passam a mostrar **alunos distintos e
pautas**, não a quantidade de notas em falta. A barra representa pautas
concluídas / pautas avaliáveis (concluídas + preenchidas por concluir +
com notas pendentes). Pautas sem alunos e indisponíveis ficam separadas.
A contagem geral inclui os alunos das pautas sem professor responsável.
A lista por disciplina conta o aluno uma vez naquela pauta; o total da
escola ou professor deduplica o mesmo aluno entre pautas. Sem detalhe
disponível, mostra «por apurar», nunca a soma duplicada ou notas em falta.

O núcleo canónico agora reaproveita as linhas de alunos com componente
obrigatório ausente para calcular COUNT(DISTINCT aluno_id) exclusivamente
nas pautas válidas em `notas_pendentes`. A agregação completa não devolve
identificadores de alunos (apenas contagens e mapa por professor);
os leitores de 50 linhas continuam com JSON exacto. Componentes continuam
usados internamente para os estados canónicos, mas os totais e campos
correspondentes não saem no payload do relatório. Ordenação prioritária
por alunos distintos, depois pautas. A ausência de contagem não se
transforma em zero.

Prova SQL temporária adicional, sem mutações persistentes: Alfa, 123
pautas, 19 alunos distintos em vez de 209 ocorrências por pauta; Estevão,
132 pautas, 4 distintos em vez de 43 ocorrências. Paridade do JSON anterior
depois de remover apenas os dois campos novos e paginação intacta.
Teste sintético de duplicados entre professores, sem responsável,
indisponíveis e professor com zero pendências aprovado (3 alunos
globais, P1=2, P2=1, P3=0, P4 indisponível ausente).
Em Alfa, a nova deduplicação mediu 86,499 ms/9.768 hits vs versão
one-pass anterior 80,512 ms/9.742 hits, zero leitura/escrita/temp.
Continua por provar escala 2500 em fixture representativa; nenhum
benchmark pesado em produção. Rollback hash exacto actualizado.

48/48 testes locais incluindo os handlers reais com dependências
sintéticas. Previews HTML/texto e .eml regenerados sem números de
componentes; o nome histórico `professor-99` permanece como referência
ao ficheiro, agora sem percentagem de notas. Os dois testes de envio
anteriores (modelo antigo) chegaram ao Gmail próprio do David, sem
corte, e foram visualmente verificados. Esta revisão altera o conteúdo:
não foi reenviada, nenhum envio novo está autorizado. Outlook/Apple Mail
ainda pendentes. Sem publicação ou SQL persistente.

## Revalidação de 26/12 — candidato reconciliado, ainda draft

**Não publicar antes da homologação.** Três gates reais já estão ligados;
o histórico observado tem 98 e-mails enviados (21–26/12) e seis notificações
à Direcção. Não correr o job, não ligar/desligar gates, não reprocessar filas,
não enviar aos professores e não publicar via main durante a validação.

- Produção: core `5a5d859d403fc1ed44bd0436182e8768`, snapshot v3
  `6e16b2cefcc84d30c1400faec3dc6c`. Homologação: core anterior
  `b6cb28a8688b9498f2cc7bbd075ad527`, snapshot igual. A divergência
  inclui isenções, componentes curriculares e revalidação de conclusão
  de pautas abertas. O guard anterior abortaria; nunca retirar o guard.
- O novo candidato exige **dez** hashes exactos e privilégios existentes.
  Move literalmente o corpo canónico de produção para uma implementação
  privada, alterando somente a autorização do limite e `LIMIT p_limit`.
  O wrapper de 8 argumentos continua com 50 linhas; a leitura do job
  usa o modo completo uma vez, exclusivamente service_role e sem
  filtro docente, sem criar tabela histórica, worker ou cron.
- Em homologação, dentro de transacções que criaram **só funções e dados
  temporários** (pg_temp), foram reproduzidas as dependências actuais
  de produção. Alfa: 123/123 pautas, resumo e JSON completo iguais ao
  anterior, páginas 0/50/100 iguais, escola Beta negada. EXPLAIN ANALYZE
  BUFFERS: v4 paginado 156,515 ms e 14.851 hits; v4 de passagem única
  74,004 ms e 9.742 hits (redução de 52,7% e 34,4%); 0 blocos lidos,
  escritos ou temporários em ambos. Nenhuma função permanente, gate ou
  dado foi alterado; read-back confirma hashes iniciais e RPC nova ausente.
  DDL completo recomposto em pg_temp com guards, ACLs e rollback aprovado.
  Segunda escola de teste de aula conjunta: 132/132, 1 concluída, 88 sem
  alunos, 43 pendentes; JSON idêntico. 117,973 → 62,605 ms e
  15.340 → 9.729 hits (-46,9% tempo; -36,6% hits), zero blocos
  lidos/escritos/temporários.
  Em produção, estatísticas naturais do v3: 18 chamadas, média 2,985 s,
  máximo 7,662 s, zero blocos temporários. Não foi executado benchmark
  pesado em produção.
- A maior escola de teste tem cerca de 132 vínculos. Para 300/1000/2500
  pautas, 6/20/50 invocações passam a uma por análise do código; **não**
  são medições end-to-end de escala. Exigir evidência em fixture
  sintética representativa e ambiente isolado antes da activação.
- Destinatários: professor com vínculo activo K12, papel, email e
  sem suspensão, Direcção conforme contrato DG/DP. Nova RPC restrita
  `grade_deadline_email_recipient_allowed_v1` revalida gate, consentimento,
  vínculo, papel, suspensão e endereço imediatamente antes de enviar.
  Em caso de revogação definitiva, evento termina como dead/suppressed,
  nunca sent; falha técnica não envia. Legado genérico preservado.
- O job consulta apenas chaves candidatas actuais/legadas em lotes de 40,
  falha fechado na leitura, relê opt-in pelo ID da conta (não pelo email),
  e só reivindica quando enqueue devolve ID. Sem reenvio histórico.
- Resumo e detalhe têm de coincidir por estado; percentagens inválidas
  ficam indisponíveis e progresso desconhecido não vira zero. CTA abre
  as rotas canónicas próprias de cada papel. O assunto respeita
  prorrogação e a última data útil do prazo exclusivo à meia-noite de
  Luanda. Data de snapshot também é apresentada em Luanda.
- Payload allowlist em vários níveis, destinatário singular, escola
  corresponde à outbox; não aceita campos de aluno, ligações não
  autorizadas ou lista de colegas no e-mail de professor.
- O limite fixo de 50 linhas não bastava: fixture de URLs/nomes longos
  produzia 693.197 bytes. O render agora tem orçamento UTF-8 de 80 KB,
  mantendo HTML/texto coerentes, rodapé, CTA e quantidade omitida.
  Teste sintético adversarial: ~70,8 KB, quatro linhas e 46 omitidas.
- 45 testes unitários locais (3 suites de relatórios/deadlines/notificações;
  45 aprovados, 0 falhas); TypeScript strict dos módulos puros, com tipos
  exportados de notificações, aprovado. CI da revisão anterior 8/8.
  Nova versão precisa CI próprio; não confundir com QA do serviço real.
  Adicionalmente, o teste `academic-email-route.spec.mjs` executou os
  handlers reais POST do job e worker com SDK/mail synthetic, sem
  credenciais: 401 por token incorrecto; erro de leitura das chaves
  bloqueia todas as acções; opt-out revogado bloqueia docente; chave
  antiga suprime; enqueue sem ID não reclama; envio sintético válido;
  revogação termina suppressed/dead sem delivery; erro RPC e escola
  estrangeira falham fechados; payload legado preservado. 1/1 percurso,
  45+1 testes. Nenhuma chamada de rede a Supabase ou Resend neste teste.
  A referência a prazo específico por oferta é rotulada como prazo geral
  da escola; não se afirma um prazo individual não fornecido pelo núcleo.
- Clientes reais ainda não certificados. Geração MIME com dois e-mails
  fictícios (direcção/professor) para abrir nativamente, sem envio. Mac
  estava offline. Gmail visual exige caixa de testes autorizada. O HTML
  e texto são testados; não se confunde Chromium com Gmail, Outlook ou Mail.

### Sequência segura

1. Finalizar CI e reconciliar homologação com a base académica corrente
   em coordenação com a frente de QA. Não instalar o SQL sobre a versão
   antiga. Testar incremental, sem replay, no ambiente autorizado.
2. Provar o candidato completo, read-back dos hashes e ACLs, paridade nas
   páginas habituais, escala sintética, e execução do job/outbox apenas
   com fixtures/mocks e caixas de testes. Verificar isolamento, opt-out e
   ausência de envio real.
3. Produção apenas com autorização do David para merge e aplicação SQL,
   na ordem combinada, ciente dos três gates activos; verificar deploy e
   primeira execução natural, sem disparar manualmente nem reenviar.
4. Se rollback, interromper a geração de novos estruturados sob aprovação,
   verificar e drenar/cancelar com segurança apenas os estruturados que
   estiverem na fila; não reverter o web enquanto eles existirem.
   O rollback guardado em `docs/qa/academic-email-reports/rollback-v4.sql`
   restaura o core e snapshot v3 exactos e remove só as novas funções.
   Confirmar dependências/hashes antes de executar. Nada de replay.

Os números e declarações que seguem são o **registo histórico de 24/12**;
para decisão de rollout, prevalece a revalidação de 26/12 acima.

## Auditoria do estado anterior

- Núcleo canónico (`school_grade_progress_core_v1`): estados `concluida`,
  `por_concluir` (preenchida, falta concluir, `missing=0`),
  `notas_pendentes`, `sem_alunos`, `indisponivel`; items transportam
  `expected`/`missing`/`alunos`/`alunos_sem_notas`/`componentes`.
- Snapshot do job (v2/v3) descartava `expected`/`componentes` e só
  devolvia pendências com professor: sem componentes previstos/
  preenchidos, sem pautas concluídas/sem responsável no detalhe, tecto
  de 2000 pautas (acima: pendências vazias, contagens de professores
  `null`).
- Professor: plano filtrava `notasEmFalta > 0` — pauta preenchida por
  concluir nunca gerava «Concluir pauta». Assunto usava o template fixo
  `PRAZO_NOTAS_3D` («em 3 dias») nos marcos 7/3/1, contradizendo o corpo.
- Chaves de idempotência sem `periodo_id`/ano: colidiam no ano seguinte
  com o mesmo trimestre.
- Job reivindicava a chave no log **antes** de enfileirar: falha no
  enqueue perdia a acção para sempre.
- Outbox: payload genérico `{to,subject,text}` renderizado no layout
  comum de 560px; sem estrutura, percentagens nem tabelas.
- SQL instalado: leitura read-only produção/homologação devolveu 401
  neste contexto; últimos read-backs registados (22/12, produção =
  homologação): core `b6cb28a8…`, snapshot pós-v3 `6e16b2ce…`. Os md5
  completos foram derivados dos corpos v2/v3 e conferem com os prefixos
  registados: core `b6cb28a8688b9498f2cc7bbd075ad527`, snapshot
  `6e16b2cefcc84d30c1400faec3dc6c6c`. Verificar instalados imediatamente
  antes de qualquer aplicação.

## Contrato

- `academic-email-report.ts`: snapshot agregado **uma vez por escola**
  (`buildAcademicReport`) — escola/ano/período/data/prazo, componentes
  previstos/preenchidos/em falta, pautas concluídas/preenchidas por
  concluir/pendentes/indisponíveis/sem alunos, professores
  completos/parciais/sem progresso, pautas sem responsável, pendências
  por professor/turma/disciplina. Desconhecido (`null`) nunca vira zero;
  sem denominador conhecido e positivo não há percentagem; «alunos sem
  notas» é soma por pauta declarada, nunca alunos únicos; notas em falta
  e alunos afectados são grandezas separadas. Sem nomes de alunos.
  Matrículas activas/elegibilidade/componentes/aulas conjuntas/isenções
  continuam no contrato existente do núcleo — nada duplicado em TS.
- Payload outbox versionado `academic_email_report` v1, validado em
  runtime (`parseAcademicEmailPayload`): allowlist de campos (campo de
  aluno invalida), links só `https://app.klasse.ao|www.klasse.ao|klasse.ao`,
  professor nunca recebe lista de colegas nem pendências de outro.
  Payload sem `kind` académico é legado genérico e segue o caminho
  antigo intacto; fila antiga não é reprocessada nem convertida.
  Auth/pagamentos intocados.
- `academic-email-render.ts`: renderer partilhado Direcção/professor —
  tabelas, estilos inline, cartão branco 600px, verde `#1F6B3B`, dourado
  `#E3B23C`, sem JS/SVG/imagens/runtime CSS; `text/plain` equivalente.
  Direcção: prazo → % preenchida/barra → pautas → professores → sem
  responsável → até 5 prioritários + restantes no portal → CTA.
  Professor: só as suas atribuições, %/barra, preenchidas/falta/
  previstas, pautas, pendências com nomes completos, «Concluir pauta»
  quando preenchida sem conclusão, prazo e CTA. Não atribui lançamento
  pessoal: o texto fala do estado das pautas, não de quem lançou.
- Assunto deriva do prazo efectivo (`academicSubject`/`prazoLabel`):
  inexistente, expirado, prorrogado, meia-noite Luanda e oferta
  específica declarados; marcos 7/3/1/expirado e cadência inalterados.
- Idempotência: chave nova inclui `periodo_id`; chave antiga registada
  suprime a acção (sem reenvio em massa na transição).
- Job: gate e opt-in relidos imediatamente antes de enfileirar;
  enqueue antes do claim (falha no enqueue repete na próxima execução;
  falha no claim depois do enqueue deduplica pela mesma
  `idempotency_key` na outbox); falha numa acção não bloqueia as outras.
- Evolução entre entregas: omitida — não existe snapshot anterior
  reutilizável (o log só guarda chaves); inventar histórico exigiria
  tabela nova sem prova de necessidade.
- SQL candidato draft `grade_deadline_academic_report_v4.sql`: aditivo
  sobre v3, guard exacto de predecessores, todas as pautas com
  componentes, escola/ano/prazo original/prorrogado/oferta específica,
  professores com pautas accionáveis, sem tecto de 2000 no detalhe,
  só `service_role`, sem nomes de alunos. **Não aplicado.**

## Performance (medido localmente, dados sintéticos)

Agregação TS + render de todos os e-mails vs. plano anterior por
professor (filtra todas as pendências por destinatário):

| Pautas | Professores/e-mails | Antes (plano) | Depois (agregar 1× + render) | Payload+HTML | Snapshot JSON | Páginas do núcleo |
|---:|---:|---:|---:|---:|---:|---:|
| 300 | 33 | 3,2 ms | 21,2 ms | 0,34 MB | 0,11 MB | 6 |
| 1000 | 111 | 4,0 ms | 9,6 ms | 1,15 MB | 0,38 MB | 20 |
| 2500 | 278 | 14,4 ms | 17,2 ms | 2,88 MB | 0,96 MB | 50 |

O custo dominante não é TS: é o núcleo SQL repetido por página de 50
(cada página recalcula roster/componentes). Tempo/buffers SQL **não
medidos** — sem acesso read-only neste contexto (401). Antes de aplicar
o v4: `EXPLAIN (ANALYZE, BUFFERS)` do snapshot numa escola grande em
homologação. Sem prova, nenhuma materialized view/tabela histórica foi
criada. Concorrência: claim da outbox existente (25) e dedupe por
`idempotency_key` inalterados; e-mails = 1 por pessoa/marco.

## Matriz de segurança

| Caso | Comportamento |
|---|---|
| Gate desligado / opt-out / suspenso | Snapshot devolve `null`/sem destinatário; job relê gate+opt-in antes de enfileirar |
| Director sem autorização | Destinatários só DG (`admin_financeiro`/`diretor`) + DP da própria escola, dedupe por `user_id` (v3) |
| Isolamento escola/professor | Snapshot por escola gated; payload do professor sem colegas; validação rejeita pendência de outro |
| Payload adulterado | Validação runtime falha → erro sem envio |
| Escape/links | Escape HTML em todo o texto; links só origens KLASSE |
| Legado na fila | Caminho genérico antigo intacto |
| Retry concorrente | Mesma `idempotency_key` deduplica na outbox e no log |
| Sem prazo / denominador 0 | Sem alerta inventado / sem percentagem |
| Matrícula nova pós-conclusão, conjunta, isenção, geral/técnico | Estados do núcleo canónico; relatório só soma o que o snapshot transporta |

## Previews (fictícios)

`docs/qa/academic-email-reports/`: Direcção, professor 99%, professor
sem notas, preenchido por concluir, escola sem pendências (HTML +
texto; 6,6–9,7 KB). Auditoria de clientes 24/12 (estática, sem envio):
ghost table MSO 600px + `bgcolor` + CTA em célula (Outlook Windows/
Word ignora `max-width` e padding no `<a>`); métricas da Direcção em
2×2 (4 em linha transbordavam a 375px) + media query ≤480px;
`color-scheme: light dark` + `prefers-color-scheme` + `[data-ogsc]`
para dark (Gmail Android inverte por conta própria — não controlado);
tecto de 50 linhas no professor + «e mais N no portal» (500 pendências
eram ~221 KB e o Gmail corta aos ~102 KB; agora pior caso ~33 KB);
preheader, `<title>`, barra sem célula de 0%. Testes de regressão em
`academic-email-report.spec.ts`. Gmail/Outlook/Apple reais **não**
exercidos — sem caixas de teste autorizadas, isto é construção
defensiva, não homologação em cliente.

## Rollout / rollback

1. Merge frontend (relatório + renderer + payload; snapshot antigo
   continua válido, relatório resumido sem detalhe).
2. Homologação: verificar md5 instalados, aplicar v4, read-back,
   `EXPLAIN (ANALYZE, BUFFERS)`, preview com escola fictícia.
3. Produção só por ordem do David: aplicar v4 uma vez; gates/opt-ins
   existentes inalterados; nenhum e-mail novo sem marco+opt-in.
Rollback: reaplicar corpo v3 (campos aditivos não partem consumidores);
frontend tolera snapshot sem `pautas`. Payloads académicos já na fila
continuam renderizáveis pelo frontend novo; reverter frontend com
payloads v1 na fila exige drenar a fila antes.

## Bloqueios / não provado

- Comparação SQL instalado produção/homologação hoje: 401 neste contexto.
- Tempo/buffers SQL e clientes de e-mail reais: não exercidos.
- Agregado dentro do núcleo (evitar repetição por página): contrato Core.
- Sem sessão real/homologação autenticada; CI verde não certifica.

