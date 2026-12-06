# Provisionamento escolar P0 — reconciliação

A candidatura mantém `create_escola_with_admin`, `create_and_provision_escola_from_onboarding` e o instalador curricular existentes. O âmbito reservado `school_provisioning_v1` em `idempotency_keys` persiste a identidade da operação sem palavras-passe. As RPCs de coordenação chamam as existentes; a escrita dos três vínculos do administrador é uma única transacção.

A associação de CRM usa o ID do pedido. A criação manual usa um UUID persistido no navegador e valida o actor original e o payload exacto. A conta criada pelo worker de Auth tem marcador de operação em app_metadata, sem papel administrativo até a associação ser confirmada. Retomar não redefine senha; se perdida, utilize recuperação de acesso. Não adoptar utilizadores preexistentes por email, nem editar escola existente por NIF. Falhas de envio de email são distintas de falhas de provisionamento.

O calendário é o MED publicado; escolas com ano activo diferente ou ano arquivado exigem revisão. O adaptador curricular comum usa a mesma RPC scoped para cada curso declarado de catálogo (classes + pares disciplina/classe). Os cursos personalizados e escolhas de línguas ambíguas ficam pendentes. Não gerar turmas nem propinas a partir de declarações; utilizar os fluxos canónicos de configuração. Não sobrescrever currículos escolares publicados.

## Gates
- Definições SQL e política RLS compiladas numa transacção revertida em classe-homologacao (não instaladas).
- Validar fluxo comercial real, incluindo zero dias de teste, isenção, mensalidade publicada e divergência de assinatura.
- Validar isolamento do âmbito reservado, concorrência de operação/email/NIF, atomicidade e falhas em cada fronteira Auth/DB. Primeira sessão e rotação de palavra-passe reais; não simular sucesso HTTP.
- Testar selecção por curso, versão publicada, grupos exclusivos, cursos personalizados e calendário. Homologar a UI de retoma, inclusive reabertura do navegador e CRM activo.
- Antes de produção, formalizar migração incremental e confirmar paridade; sem replay histórico. Não regularizar Curtume por inferência.
