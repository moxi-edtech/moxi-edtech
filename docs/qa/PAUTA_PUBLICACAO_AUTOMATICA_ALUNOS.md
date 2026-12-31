# Emissão oficial publica a consulta individual

Decisão de produto de 31/12: emissão oficial trimestral directa ou em lote torna disponíveis as notas daquela edição, inclusive quando parcial. Conferência, modelo, rascunho e falha não publicam. O QR não revela dados escolares individuais anonimamente: aluno autenticado com identidade directa e sessão viva só consulta as próprias células exactamente impressas; sem regra financeira adicional. A pauta parcial não fecha a canónica nem preenche notas em falta.

- Novas emissões em lote selam o roster privado antes de confirmar. Apenas job e item SUCCESS não cancelados, com PDF/checksum exactos e receipt íntegro, dão CTA. Não alterar o contrato da fila/lock, nem presumir publicação de um item sem receipt. Reutilização de um PDF antigo não reconstrói informação.
- Nova emissão directa trimestral assinala publicar_alunos, inclusive quando a canónica ainda tem pendências. Mantém a confirmação auditada e as restrições existentes.
- QR de lote anterior sem receipt continua validação institucional; reemitir pelo percurso autorizado, sem replay automático. A validade do artefacto parcial em lote e substituição pela definitiva permanecem sob as regras de verificação existentes.
- SQL candidato pauta_auto_publish_v1.sql: três substituições guardadas pelos hashes do SQL instalado, um helper interno sem grants e nenhuma alteração de tabela/nota/ACL. Aplicar antes do código, com verificação em homologação e autorização de produção. Se código antigo continuar a correr durante a transição, o lote parcial sem recibo mantém-se apenas imprimível. Sem replay, sem novo Worker.
- CI: PG17 para job pendente/cancelado, legado sem receipt, retry, own/absent/foreign/staff, sessão revogada, checksum adulterado e supersessão definitiva; teste HTTP real sintético para ZIP, QR, own signed student e parcial/unidade/isolamento.

A antiga corrida de homologação hospedada está fixada no candidato #999 e pré-condições históricas; não alterar nem executar o runner antigo nesta PR de produto. Uma nova prova hospedada deve ter pin explícito do candidato e autorização de preparação das duas turmas QA. A suite HTTP descartável desta PR testa o novo lote.
