# Configuração pedagógica do calendário — incremento na PR #667

Base: aa68e1005a66d7b7751e4d581db588250b840113.
Estado: implementação local verificada; contratos alojados e homologação JWT pendentes.

## Delta implementado
- O portal reutiliza a página, formulário e modal de configuração de calendário existentes. A sidebar projecta a entrada canónica apenas com calendar.read, calendar.manage, actor/escola correspondentes e resposta positiva do guard SQL.
- KLASSE_PEDAGOGICAL_CALENDAR_SETTINGS_ENABLED é server-only e permanece desligada por omissão. Não cria um alias administrativo nem concede configurações gerais.
- O escritor de prazos mantém a assinatura upsert_bulk_periodos_letivos(uuid,jsonb), owner/ACL, CAS, datas e proveniência do MED, auditoria e transacção. Acrescenta autoridade pedagógica por competência e âmbito escolar completo, incluindo polos sem turmas.
- O candidato de eventos limita a criação/remoção pedagógica a FERIADO/EVENTO_ESCOLA no ano activo. Usa ID repetível, comparação dos campos esperados, protecção de eventos oficiais e auditoria. O contrato pode ser consumido pelos perfis administrativos existentes; o transporte legado da página permanece preservado até ao cutover coordenado.
- A autoridade é repetida após os locks. A remoção do vínculo enquanto o escritor aguarda o lock não permite concluir a mutação, tanto para o perfil pedagógico como para o administrador.

## Evidência
- PG17 descartável: prazo, CAS obsoleto, tentativa de alterar o MED, criação/remoção de evento, repetição sem duplicação, reutilização de ID, escola/ano indevidos, DML directo negado, competência, polos, sessão e auditoria.
- Três ensaios com conexões concorrentes: revogação comprometida enquanto aguardava o lock do prazo pedagógico, evento pedagógico e evento administrativo; todos negados sem mutação.
- 13 testes dirigidos de portal/instalação/calendário aprovados depois de reconciliar duas asserções antigas. Outros 17 testes dirigidos tinham passado antes da extensão final das asserções.
- TypeScript completo e ESLint dirigido: exit 0.
- A suite web integral foi reexecutada; o resultado final deve ser conferido no CI do SHA publicado.
- O runner PG17 foi incluído no workflow Portal Consolidation.
- Os ensaios SQL usam identidades/sessões sintéticas. Não constituem JWT assinado nem homologação alojada. O Docker local permaneceu indisponível após tentativa de arranque; não houve teste JWT novo neste incremento.

## Seis frentes e bloqueio
A configuração de calendário avançou para implementação na branch, sem homologação. Arquivo académico, reconciliação histórica, finalistas e declarações continuam pendentes de integração e comprovação; virada anual continua parcial. Não há paridade integral certificada.

A leitura de pautas históricas anteriores aos jobs verificados exige a extensão RLS f867, com diff exacto em docs/security/pedagogical-archive-storage-approval-f867.md e agents/outputs/PENDING_APPROVAL.md. A proposta não foi executada. A regra de pausa do Agent 3 aplica-se a esta nova política; a aprovação a867 dos jobs não autoriza esta extensão.

## Rollout, desempenho e custos
- Nenhum schema, grant, política, dado ou flag foi alterado em homologação/produção. Os SQLs ficam fora do ledger; não existe replay.
- O cutover dos eventos administrativos e a execução com JWT real ainda são necessários antes da activação. O estado fechado não substitui os guards transaccionais.
- Mantém leitores, componentes e infraestrutura. Sem dependência, serviço pago, polling ou subscrição adicional. Acrescenta uma consulta de readiness quando o flag está ligado e a autoridade pedagógica é válida; o SQL revalida dentro da operação.
- Metas: grelha com skeleton <300ms, feedback visual de mutação <50ms, leitura paginada p95 <=500ms. p95 com carga representativa não foi medido; os tempos da fixture não provam escala.
- A PR permanece draft. Nenhum merge ou deploy.
