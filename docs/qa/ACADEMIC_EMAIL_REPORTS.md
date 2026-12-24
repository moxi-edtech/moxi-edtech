# Relatórios académicos por e-mail — auditoria, contrato e entrega

Brief David 24/12/2026. Base: `main` em `01310d92`. Sem e-mails reais,
sem SQL em produção, sem merge nesta entrega (PR draft).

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
