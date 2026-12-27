# Piloto Zinga — avisos académicos WhatsApp KLASSE
Estado: DRAFT, desligado por omissão. Não publicar nem activar envio real sem aprovação. Base #937 (pilha WhatsApp oficial), preserva #938 QA-only e #933 e-mails. Sem Worker, novo número, pagamentos ou cron novo.

## Mensagem proposta (Utility, pt_PT)
Nome Meta: klasse_aviso_academico_v1. Categoria solicitada: UTILITY. Corpo:
> KLASSE | {{1}}. O prazo para concluir as avaliações do {{2}}.º trimestre termina em {{3}}. Tem {{4}} por concluir. Consulte as pendências no KLASSE. Pode desactivar os avisos no seu perfil ou responder PARAR.

Exemplo fictício: KLASSE | Escola Alfa. O prazo para concluir as avaliações do 1.º trimestre termina em 28/12/2026. Tem 3 turmas por concluir. Consulte as pendências no KLASSE. Pode desactivar os avisos no seu perfil ou responder PARAR.
Botão URL estático Abrir KLASSE: https://app.klasse.ao/professor/notas. Não colocar notas/alunos/contactos no conteúdo. Se Meta recategorizar marketing, não activar.

## Regras
- O KLASSE automatiza, escola autoriza piloto e define prazo por meio do calendário oficial. Professor activa opt-in individual no Perfil, apenas número actual verificado, pode desligar ou responder PARAR. Nenhum consentimento inferido de e-mail. Zero contactos verificados em homologação na leitura inicial; não fabricar.
- Só no dia anterior ou dia efectivo do prazo, somente quem ainda tem turmas por concluir, uma vez por dia/conta. Se prazo por oferta divergir, detalhe desconhecido ou não há vínculo, não enviar. Snapshot canónico #918; conta turmas distintas com pautas accionáveis, não notas. O limite escolar real é atomicamente reservado em Luanda, 100/mês (inclui reservas suprimidas/incertas conservadoramente; nunca reabrir/repor manualmente).
- O trigger é o job de prazo existente; fila outbox grade_deadline_whatsapp, worker geral existente ou execução explícita ?topic=grade_deadline_whatsapp. Sem replay histórico e nenhum fallback WAHA. Releitura actual do snapshot por escola/lote, revalidação de gate, vínculo e consentimento no claim, marca durável antes de HTTP, sem repetir envio incerto. Guard permite somente uma escola exacta configurada.
- Provedor aceitou ≠ entregou. ID de mensagem preservado, status webhook assinado actualiza entregue/lido/falhado quando o ID já está registado; eventos fora de ordem antes da gravação são melhor esforço, nunca contam como entrega por suposição. Sem logs de telefone/token/aluno.
- Meta USD 0,004 por utilidade entregue, ~3,65 Kz estimados a USD 913 Kz (BNA), cap 100 ~365 Kz/mês + taxas. Não enviar mensagens promocionais nem em massa aos encarregados. Número actual KLASSE no piloto; segundo número apenas após decisão de escala.

## Ordem de activação (não executada)
1. Homologar SQL candidato em transacção rollback + UI autenticada de professor fictício, opt-in/opt-out, número verificado, mudança de escola, 101 candidatos, reenvio, provider timeout, webhook assinado. Dependências #920/#923/#924/#931/#934–#937; #938 nunca merge.
2. Criar template rascunho Meta Utility com botão estático, obter aprovação (pt_PT e categoria exacta), garantir opt-out webhook funcional. Nenhum envio até autorização.
3. Aplicar apenas SQL incremental em homologação, depois aprovação separada de produção; habilitar só Zinga em gate com data futura de início, fim até 31 dias, quota 100, verificação Utility <=7 dias e toggles WHATSAPP_ACADEMIC_PILOT_ENABLED=true, WHATSAPP_ACADEMIC_TEMPLATE_APPROVED=true, WHATSAPP_ACADEMIC_PILOT_SCHOOL_ID=<UUID Zinga>. Não ligar o gate antes de Meta aprovada e consentimento real. Ambiente mantém provider global fail-closed.
4. Com envio real explicitamente autorizado, piloto restrito, só próximos marcos, sem reenviar avisos já enviados. Monitorizar entrega, abertura, conclusão da avaliação e custo; confirmar status/outbox, nenhuma mensagem fictícia a destinatário real.
5. Desligar o gate imediatamente ao suspender piloto. Não remover histórico nem reabrir fila. Opt-out continua funcional enquanto configuração do piloto estiver instalada.

## Evidência 27/12
4/4 testes unitários em Node24, incluindo cutoff exclusivo, turmas distintas, gate, aceite provider mock e reenvio incerto. SQL ACADEMIC_WHATSAPP_PILOT_QA_OK em homologação, com rollback integral: quatro ACLs, opt-in do próprio actor sintético, cap atomicamente reservado e dedupe, claim repetido em revisão, entrega/leitura mock e PARAR. Readback: tabela/RPC ausentes, telefones verificados 0, gates 0, outbox resíduos 0. Não é teste de concorrência real, UI autenticada ou Meta. Confirmar invocação do tópico explícito no mesmo agendamento de produção após autorização; pg_cron actual não mostra job de aviso académico nem Worker cron, portanto não afirmar que esse trecho já corre automaticamente. Não criar scheduler adicional sem verificar host actual.

Regressão HTTP/outbox: 23/23 aprovados, incluindo STOP/estado assinado no número oficial, sem resposta, e gate de fila desligado. Teste de integração usa stubs dos fornecedores; não certifica Meta ou UI real.
