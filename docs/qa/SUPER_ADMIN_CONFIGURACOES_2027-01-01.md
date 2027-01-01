# Central de Configurações do Super Admin

A rota /super-admin/configuracoes é a única entrada de configuração transversal. A escola seleccionada mantém-se ao trocar de área; filtros e alterações não guardadas ficam explícitos. Os formulários antigos foram movidos, não copiados.

| Área | Edição canónica |
|---|---|
| Portal do aluno e plano | Recursos da escola; guardar acesso e plano separadamente |
| Perfil e ano lectivo | Perfil institucional e autorização da transição |
| SMS | Activação por escola, política global ou local e limite diário |
| WhatsApp | Configuração existente do canal escolar |
| Fiscal | Fornecedor, teste, ligação, subscrição e impostos; acompanhamento secundário |
| KLASSE AI | Disponibilidade e limites, preservando as funcionalidades autorizadas |
| Planos e preços | Catálogos KLASSE Escolar e Formação |
| Comunicação e dados comerciais | Contactos, instruções de pagamento e modelos de lembrete |

Saúde, KLASSE Connect, monitor da escola e Subscrições continuam como áreas de acompanhamento/operação. Conservam acesso contextual à central, sem formulários paralelos. A rota histórica dos planos encaminha para a central.

## Limites deliberados

A central reutiliza os contratos, permissões e serviços existentes. Não há SQL, alteração de RLS, novo emissor, novas flags, envio automático ou activação de serviços. O cadastro da entidade fiscal e integrações com fornecedores oficiais pertencem à frente fiscal; a edição de credenciais globais de serviços de comunicação exige contrato próprio. Não há controlos fictícios para esses pontos. O ambiente de teste fiscal continua sujeito às flags e autorização existentes.

## Validação

- Testes unitários da navegação e fonte única; regressões de layout e tema.
- Teste Chromium com as componentes reais e HTTP/DB fictícios (duas escolas), sem credenciais, incluindo gravação de acesso, SMS, WhatsApp, IA, ano lectivo, dados comerciais e planos; leitura fiscal com/sem vínculo, troca de escola, protecção de rascunhos e viewport móvel.
- `pnpm --dir apps/web exec tsc -p tsconfig.settings-check.json` verifica os ecrãs alterados.
- O workflow da central executa os testes em ambiente descartável. Antes de publicação, falta CI integral e uma sessão autenticada de Super Admin em homologação, com dados sintéticos e reposição explícita. O fiscal oficial permanece inactivo.

