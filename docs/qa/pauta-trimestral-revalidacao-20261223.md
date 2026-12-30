# #868 — revalidação de pautas trimestrais

## Estado e evidência (23/12/2026, UTC)

- Prévia `beb64add`: 15/15 workflows terminados com sucesso. A nova revisão precisa do seu próprio CI.
- Revalidação SQL: homologação `ROLLBACK` passou com matrícula posterior, turma encerrada, componentes técnicos, autorização por escola/polo e sessão revogada. Não apaga recibo conclusivo histórico nem notas.
- Modelo do PDF: vínculo por `turma_disciplinas.curso_matriz_id`, herança no mesmo currículo, sem combinação de versões ou duplicação de ofertas. Teste unitário de vínculo e ambiguidade no CI.
- Aviso de matrícula: candidato com evento já existente (`sistema.funcionalidade` + chave semântica), destinatários activos, sem suspensão, escopo por escola/polo, elegibilidade e ausência real de componente. Duas matrículas elegíveis geram um evento agrupado; turma encerrada não gera evento. O teste SQL passou no ambiente de homologação, em uma transação revertida.
- Aviso de conclusão: reaproveita o evento único emitido pelo recibo; não lança um segundo evento pela API. O SQL testado utiliza conta sintética com sessão transitória e autorização de reabertura específica concedida por Director de QA, completa notas, chama o RPC existente, confirma destinatário docente/gestão, URL contextual, rejeição de destinatário exclusivamente financeiro, ausência de falsa promessa de PDF e recusa de evento forjado/reenvio. Tudo revertido. Não equivale a um login HTTP real.
- Assist mostra conclusão do lançamento e orienta a consultar documentos, não anuncia ficheiro disponível através de um mero recibo.
- Zinga: auditoria somente leitura (22/12, 21:53 BRT): 284 ofertas curriculares activas, 85 sem professor directo em 25 turmas. Nenhuma das 85 resolvida por atribuição alternativa, grupo conjunto vigente ou professor no horário publicado. Nenhum dado produtivo alterado. Das 284, todas estão ligadas à matriz publicada correta, sem duplicação de disciplina por turma.

## Instalação incremental, dependências e reversão

1. `pedagogical_pauta_revalidation_v2.sql`.
2. `pauta_alunos_novos_notificacao_v1.sql`.
3. `pauta_conclusao_notificacao_v1.sql` (substitui apenas o dispatcher já existente, preserva ACL).
4. Deploy web da revisão certificada. Não há replay histórico.
5. Se necessário, reverter em ordem inversa, usando exclusivamente os candidatos `_revert.sql`, guardados por digest. O ensaio integral de reversão está **pendente**; não deve ser anunciado como aprovado.

Contratos esperados dos corpos: revalidação `73ccad71a3e23cc4436c249026db4d8d` (concluir); avisos matrícula `a797739e458dbe9e52794302c49659d7`; conclusão `95e6fd9ac63edf220e49554456fa0d80`. Instalação apenas após aprovação explícita da versão certificada.

## Gates ainda por concluir

- CI exacto da nova revisão.
- Homologação HTTP autenticada: DG, DP, professor atribuído e outro professor, isolamento multi-school. Gerar pauta geral PDF real (MAC/NPT e técnico MAC/NPP/NPT), documento sem nota parcial e ficheiro ZIP real pelo job; conferir conteúdo, permissões e persistência. Não confundir a fixture PDF/ZIP do CI com o download real.
- Validação visual e funcional dos destinos dos avisos e do Assist; consulta não equivale a emissão oficial.
- Ensaio inverso integral, sem regressão de ACL e sem alterar dados produtivos.

Não promover a main antes dos gates e autorização.

### Rehearsal 23/12
O primeiro ensaio aprovado falhou fechado no guard de reversão da notificação. Medição real de `pg_proc.prosrc` na transação descartável identificou os digests acima (incluem quebras de linha da definição); corrigido exclusivamente o guard inverso. O ensaio não instalou nada em homologação.

### Execução integral da fila no CI descartável (23/12, 06h18 BRT)

A homologação Cloudflare do head `47f1d888` obteve 120/120 verificações autenticadas nos 14 perfis Alfa/Beta. O ambiente publicado não possui bindings Inngest nem service role, esta última explicitamente proibida pelo deploy de homologação; enviar um evento de lote ali não é um teste seguro. Foi autorizado o ensaio descartável, sem serviço pago ou chave de produção.

O novo job `real-pauta-queue` do workflow `pedagogical-documents-agenda-http.yml` sobe Supabase PG17, a aplicação Next real e o servidor Inngest dev pinado na mesma máquina GitHub. Usa o contrato de reserva autenticado e a fila/worker reais. O teste exige duas turmas, conclusão sem actualizações manuais de estado, leitura dos PDFs realmente renderizados, dois ficheiros no ZIP, hashes e manifesto, NPP, exclusão de outro aluno, rejeição de outro tenant/polo e sessão revogada, e reutilização idempotente de lote. Nenhum artefacto pré-gerado é usado no novo job.

Limitações explícitas: a fixture de domínio permanece reduzida, com as dependências de versão da fonte e readiness MED já modeladas no ensaio anterior; a execução não prova o provisionamento do Inngest no Cloudflare. O resultado do novo CI ainda não foi recebido. Não declarar o P0 aprovado antes de verificar o job e a evidência.
