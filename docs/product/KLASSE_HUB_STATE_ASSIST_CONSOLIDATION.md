# Hub, Estado da escola e Assist — consolidação

Um diagnóstico canónico, um mecanismo de gravação, várias formas contextuais
de resolução. Hub, Estado e Assist apresentam o mesmo snapshot com as mesmas
contagens (`derivePendencyPresentation` sobre `schoolStatusFindings`).

## Antes → depois

| Superfície | Antes | Depois |
|---|---|---|
| Hub | Dois painéis divergentes (pronta/por concluir) contando só obrigatórias; cartões sem estado | Um painel canónico agrupado; cartões com estado real por módulo |
| Entrada para resolver | Hub → Estado → pendência → resolvedor (3 passos) | Hub → fila do Assist no lugar (1 passo), com prévia do que vai ser resolvido |
| Sugestões/permissão | Invisíveis no hub; risco de contar permissão como pendência | Grupos separados: obrigatório, sugestões, acompanhamento, visibilidade, por verificar |
| Módulos sem diagnóstico | Pareciam iguais aos prontos | «Configurar», nunca «Pronta» sem diagnóstico |
| Carregamento do hub | Fetch duplicado (refresh + effect) | Um único carregamento do snapshot |

## Apresentação das pendências

Grupos por significado para a escola, ordem estável do diagnóstico canónico:
obrigatório que bloqueia, sugestões do Assist, acompanhamento académico,
limitações de visibilidade (permissão nunca é pendência) e por verificar
(indisponível nunca é «pronta»). «Escola pronta a funcionar» só com
obrigatório verificado e zero pendências.

## Previews

Prévia da fila no hub (o que vai ser resolvido, com detalhe factual) antes de
abrir; previews antes→depois e confirmações dentro dos resolvedores e da
política financeira mantêm-se nos contratos existentes. Confirmação explícita
só onde há substituição, encargo ou restrição
(`previewNeedsConfirmation`); confirmação pós-reverificação no host do Assist.

## Percursos validados (evidência executável)

| Percurso | Evidência |
|---|---|
| Entrar pelo hub e resolver em sequência | `contextualQueueCodes` + host existente; contagens iguais ao Estado (teste) |
| Entrar pelo Estado | Superfície existente intocada; mesmo `schoolStatusFindings` |
| Sugestão ambiente / notificação `?assist=` | Host existente, sem alteração |
| Adiar / encaminhar / cancelar | Host e resolvedores existentes, sem alteração |
| Ano em consulta | Painel só-leitura, sem acção primária (teste de headline) |
| Sem permissão (taxas) | Grupo visibilidade, não bloqueia pronta (teste) |
| Indisponível | Nunca pronta (teste) |
| Cartões do hub | Estado por módulo derivado do snapshot (teste) |
| Mobile/teclado | Alvos ≥44px, foco visível, `aria-live`, details nativos |

Limites: sem homologação visual/HTTP com sessão real; Estado
(`SistemaStatusContent`, em revisão na #707) ainda não consome
`PendencyOverview` — adopção após integração da #707 para zero sobreposição.
Dependências restantes: atomicidade do onboarding e estado fiscal (David),
contrato aluno/professor e `notifications` legada (ChatGPT/David).
