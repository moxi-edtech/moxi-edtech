# Director Pedagógico — gestão do cadastro docente

## Contrato e limites

- Baseline main `29cd5b68f`: AcademicTeacherCards/Direccao apenas consultavam dados académicos; a API e `update_teacher_details_atomic` recusavam o papel.
- A edição reutiliza o formulário canónico e o escritor existente. O leitor privado projecta os dados de um único docente escolhido, sem ampliar RLS de profiles/teachers nem a autoridade sobre outros utilizadores. Sem novo papel alias, cache, polling, workers ou serviços pagos.
- A capacidade depende da autoridade viva da escola e das competências de leitura/atribuição já instaladas, com gate de prontidão da RPC; centros com escopo por polo continuam fechados até uma política específica. Zinga: exacto Director Pedagógico, rollout/assignments activos, sem limitação por polo, verificado por consulta somente-leitura.
- O digest dos dados e competências previne sobrescrita concorrente. Contas partilhadas/outros papéis mantêm identidade global protegida. Reenvio percorre a recuperação existente e não cria uma conta. Alteração de email/senha reutiliza o contrato Auth e revalidação do actor/target, sem abrir jobs a utilizadores.
- O acesso à gestão do professor não concede gestão de utilizadores em geral, finanças ou administração escolar.

## Evidência

- 34/34 testes dirigidos locais (paridade, portal pedagógico, acesso docente, autonomia escolar, registo e novo contrato).
- Homologação SQL, transacção revertida: leitor e escrita efectiva por sessão simulada no papel exacto, recusa de outro tenant e aluno como alvo, CAS desactualizado, ACL (anon não chama leitor; authenticated não chama helper de serviço), actor de serviço limitado à escola, rollout desligado, sessão revogada. Resultado: DP_EDIT_READ_WRITE_STALE_CROSS_TENANT_ROLLOUT_REVOKED_SESSION_OK. Confirmado rollback da função, fixture docente e sessão.
- Typecheck completo foi iniciado, mas o canal remoto expirou sem devolver exit code; CI obrigatório. Não se afirma homologação HTTP/browser, entrega real de email, mutação Auth real ou concorrência com JWT independentes. Necessário validar antes de activar SQL em produção.
- Candidato incremental confere o digest das três funções instaladas; sem replay. Publicar frontend compatível antes da activação autorizada do candidato, após revisão e homologação dos fluxos de identidade. Nenhuma mudança em produção nesta intervenção.
