# Fiscal nas escolas — navegação e leitura (01/01/2027)

## Decisão e escopo
David pediu que o Fiscal apareça no Financeiro e na Direcção-Geral quando a escola tiver activação efectiva. #985 já na main, fiscal oficial desligado; este incremento é apenas preparação/homologação sandbox. Não há merge, activação, ligação de fornecedor, alteração SQL remota ou custo autorizados por este documento.

## Fluxo único
- Financeiro: Gestão financeira → Fiscal, `/escola/[id]/financeiro/documentos-fiscais`.
- Director-Geral (`admin_financeiro`): Financeiro → Fiscal, `/escola/[id]/operacoes/financeiro/documentos-fiscais`, rewrite canónico existente.
- Director-Geral (`diretor`): área fiscal explícita em `/direccao?area=fiscal`, nunca abrir os outros módulos administrativos com esse papel. Director Pedagógico, Secretaria, aluno e utilizador sem vínculo não recebem o menu.
- Ambos usam `FiscalSchoolWorkspace`, tokens existentes, e a mesma RPC. A rota nativa anterior `/financeiro/fiscal` e rectificação continuam suspensas: reabrir esse layout voltaria a expor o emissor antigo, não o contrato de #985.
- A navegação usa a sessão e escola do servidor, sem pedidos por item nem polling. Após activação ou suspensão, a sessão/novo carregamento reavalia o menu. Cada abertura do workspace volta a verificar autoridade e subscrição.
- Projecção somente leitura dos últimos 50 documentos simulados ligados a um pagamento da própria escola; não retorna NIF, nome de adquirente, payload ou credenciais. Não inventa documentos oficiais, PDF ou funções de emissão. Histórico nativo, filtros/paginação completa, download oficial, SAF-T/AGT, recuperação do fornecedor e emissão permanecem gates do módulo fiscal.

## Autoridade e custo
`fiscal_module_school_read_sandbox(uuid,boolean)` reutiliza a autoridade institucional efectiva e `fiscal_school_active_sandbox` (subscrição vigente + ligação sandbox pronta). Exige papel exacto, sessão viva, escola activa e sem suspensão; recusa super admin fora da Central própria. Sem novo grant a tabelas, sem service role, sem duas fontes de verdade. Flag `FISCAL_PORTAL_SANDBOX` já existente; desligada = zero novas chamadas. A leitura de menu é uma projecção mínima, não executa a lista. A UI não autoriza a RPC, que revalida tudo. Consulta de documentos apenas ao abrir o ecrã; limite 51 para informar truncagem, sem total caro. Medição representativa da consulta e revogação em navegador ainda a homologar.

## Validação
- 3 testes locais Node 24 do parser e navegação condicional aprovados (cópia isolada, import com extensão adaptada); não é CI nem teste de navegador.
- Assinatura e corpo da autoridade institucional conferidos em leitura de QA. O seu contrato verifica sessão, suspensão, rotação, vínculo e gates de novos directores. A fixture PG17 simula apenas esse contrato; prova real com sessão em homologação necessária.
- Testes PG17: grants, inactivo, Financeiro, admin_financeiro, diretor, escola diferente, Pedagógico, aluno, Super Admin, suspensão e ausência de dados de adquirente. Candidato incluído no runner existente; aguardar CI.
- Próximo: após verde, instalar **só em QA** com autorização da frente, reutilizar Alfa/Beta e contas permanentes; provar menus e URL directo, activação simulada em transacção/QA controlada, exclusão em Beta, suspensão, reabertura, desktop/mobile, limpeza sem alterações persistentes. Não confundir UI activa com emissão oficial.
