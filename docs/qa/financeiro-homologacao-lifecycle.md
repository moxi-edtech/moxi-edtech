# Homologação financeira — escrita real isolada

O workflow `cloudflare-qa-finance-write.yml` não toca produção, não usa service role e não executa migrações. Corre somente por opt-in na main, depois de comprovar que a versão combinada #865 exacta está publicada e aprovada no workflow #8 (51305647777). Valida os IDs activos dos Workers fornecidos contra o registo de publicação, com concorrência partilhada com o deploy de homologação. Em nova execução/candidato, actualizar o registo validado antes de autorizar a escrita; não aceitar heads arbitrários.

Cada escola usa exclusivamente dois alunos sintéticos fixos e a conta permanente da secretaria. Antes da primeira escrita, confirma sessão JWT, vínculo, identidade, contactos vazios/sintéticos e saldo mais antigo exacto. Cada importação recebe um identificador de execução exclusivo. A primeira importação usa a página real e as restantes rotas canónicas. Não se enviam mensagens nem comprovativos para contactos externos; os pagamentos de teste ficam auditáveis e os saldos são restaurados por estorno canónico, nunca por DELETE. Se o estorno falhar, tratar como bloqueio e auditar o pagamento antes de repetir.

| Evidência esperada | Percurso |
|---|---|
| Data e valor CSV, duplicidade, linha inválida | Upload real e lista GET autenticada; mensagem e linha, sem duplicar movimentos |
| Conciliação, concorrência, estorno e nova atribuição | Dois POST simultâneos, um único pagamento, verificação SQL via Data API sob sessão real, reversão e nova conciliação |
| Director, DP, professor, aluno, outra escola | Sessões independentes; negativas reais e leitura director |
| Aluno | Propina paga, exclusão de outro aluno, pagamentos próprios pela Data API; recibo emitido observado separadamente |
| Caixa e fluxo | Data de pagamento vs dia de conciliação; deltas reais do resumo de caixa e fluxo mensal, PDF e Excel descarregados da UI |

**Não declarar aprovados antes de executar:** todos os casos acima são asserções, não resultados. Ainda precisam de fixture específica: encarregado, entrega externa SMS/recibo, extractos verdadeiros anonimizados BAI/BFA/BIC, fecho formal (não apenas resumo diário). A execução informa explicitamente NOT_PROVEN. Não trocar por falsos positivos de tabelas vazias ou ficheiros simulados.
