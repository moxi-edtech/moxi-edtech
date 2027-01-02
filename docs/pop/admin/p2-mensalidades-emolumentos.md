# POP-P2-02 - Taxas e propinas (Admin)

Versao: 1.8.0
Data: 2027-01-02
Modulo: Admin da Escola
Perfil principal: admin_escola
Tempo medio alvo: 20-40 minutos

## 1. Objectivo

Definir propinas, matrículas, rematrículas e vencimentos, e gerir os serviços e documentos cobrados pela escola.

## 2. Quando usar

- Implantacao inicial de tabela de precos.
- Revisao de valores por curso/classe.
- Inclusao ou manutencao de servicos avulsos e documentos.

## 3. Responsaveis

- Executor: Admin da Escola
- Co-responsavel: Financeiro/Secretaria
- Escalonamento: Suporte tecnico

## 4. Pré-condições

- Acesso a `Financeiro > Taxas e propinas`.
- Escola e ano lectivo correctos. Um ano em consulta não pode ser alterado.
- Valores aprovados pela direcção.

## 4.1 Estado fiel ao código

- Validado contra `MensalidadesPrecosWorkspace.tsx`, `PropinasPrecosClient.tsx` e `CatalogoTaxasClient.tsx`.
- A página **Taxas e propinas** reúne:
   - `Propinas e matrículas`: preços, regras de cobrança e calendário.
   - `Serviços e documentos`: catálogo de emolumentos.
   - `Descontos e atrasos`: ver o guia POP-P2-01.
- Os endereços antigos de mensalidades e preços abrem esta página.

## 5. Procedimento A - Propinas e matrículas

1. Abrir **Financeiro > Taxas e propinas > Propinas e matrículas** e confirmar o ano lectivo.
2. Escolher **Propinas** ou **Matrículas e rematrículas**.
3. Para criar uma regra, clicar em **Definir propina** ou **Definir taxa** e escolher `Aplicar a`:
   - `Uma classe`
   - `Um curso`
   - `Toda a escola`
4. Para mudar uma classe, clicar em **Editar**. Para várias, seleccioná-las e clicar em **Definir para seleccionadas**.
5. Preencher os valores e clicar em **Guardar valores**.
6. Se a propina for 0 Kz, clicar em **Confirmar gratuidade**.
7. Guardar preços não altera propinas já emitidas. Para as actualizar no ano actual, usar **Actualizar propinas** na classe.

## 6. Procedimento B - Vencimento e verificação

1. Abrir **Regras de cobrança**.
2. Escolher `Mesmo vencimento para todas as classes` ou `Vencimento por classe ou curso`.
3. No vencimento comum, seleccionar o dia (1 a 28) e clicar em **Guardar vencimento**.
4. Marcar `Sem propina no ano` para encontrar classes sem preço.
5. Em cada classe, conferir se o preço é `Preço próprio` ou `Herdado no ano`. O preço da classe vale mais do que o do curso ou da escola.

## 6.1 Quando a escola começa a cobrar
1. Abrir **Calendário** e clicar em **Alterar**. A grelha mostra os meses que cada classe paga. Antes da primeira propina recebida, a dashboard do Financeiro também mostra **Definir**.
2. Se a escola ainda não cobra, escolher `Ainda não começou` e clicar em **Guardar**. Nenhum aluno fica com propinas a cobrar, nem quem se matricular depois.
3. Para começar, escolher o mês, conferir o que muda e clicar em **Guardar**. As propinas desse mês em diante aparecem para todos os alunos, com o preço e o vencimento actuais. Com propinas já recebidas pode escolher qualquer mês: as pagas ficam como estão e as que ficam por pagar antes desse mês deixam de se cobrar. Se voltar a um mês anterior, reaparecem.
4. Para mudar o dia de vencimento, escolher o dia em **Vencem no**. As propinas por pagar que ainda não venceram passam para esse dia; as vencidas ficam como estão.
5. Nas escolas com classes de exame, escolher até que mês elas pagam em **Último mês das classes de exame**. As propinas depois desse mês deixam de se cobrar; as que já têm pagamento ficam como estão. Se voltar atrás, reaparecem.

Depois de receber a primeira propina, `Ainda não começou` deixa de aparecer.

## 7. Procedimento C - Serviços e documentos

1. Abrir **Serviços e documentos**.
2. Se faltarem itens habituais, clicar em **Carregar Catálogo Padrão**. Para um item próprio, clicar em **Novo Serviço**.
3. Escolher `Emolumento / Serviço` ou `Documento Oficial`.
4. Preencher código, nome, preço, estado e descrição. O código de um documento começa por `DOC_`.
5. Clicar em **Guardar Serviço** e confirmar `Serviço guardado com sucesso.`
6. Para mudar só o preço, alterar o valor na lista e clicar em **Guardar**. Com vários preços alterados, usar **Guardar Alterações**.
7. Para não cobrar um item, clicar em **Grátis** e confirmar.
8. Para deixar de usar um serviço, clicar em **Desativar serviço**.

## 7.1 Receber uma propina, toda ou em parte
1. Em **Cobranças**, clicar em **Receber** na linha do aluno.
2. Escolher os meses e escrever o valor recebido. O dinheiro paga primeiro o mês mais antigo.
3. Se o valor for maior, a janela mostra `Troco`. Um valor menor só se confirma quando a escola recebe em partes: nesse caso mostra `Fica a dever`.
4. Clicar em **Confirmar** e entregar o recibo. Cada pagamento tem o seu recibo.
5. Para receber o resto, repetir. O mês seguinte só se recebe depois deste estar pago.

Receber em partes vem desligado. Liga-se em **Taxas e propinas > Descontos e atrasos**, com `Receber propinas em partes`.

## 8. Resultado esperado

- Todas as classes com propina definida ou gratuidade confirmada.
- Vencimento definido para o ano lectivo.
- Serviços e documentos com o preço certo no balcão.

## 9. Erros comuns e correcção

| Erro observado | Causa provável | Correcção imediata | Escalar quando |
|---|---|---|---|
| `Não foi possível carregar o catálogo completo.` | Falha temporária na leitura dos preços | Clicar em **Actualizar** | O erro continuar |
| `Já existe uma regra neste âmbito.` | A classe, o curso ou a escola já tem preço | Clicar em **Editar regra existente** | A regra existente não abrir |
| `Verifique os valores e o dia de vencimento.` | Valor ou dia inválido | Corrigir os campos | O erro continuar com valores válidos |
| `Código e nome são obrigatórios.` | Campos vazios | Preencher os dois | O erro continuar com ambos preenchidos |
| `Documentos devem usar o prefixo DOC_.` | Código de documento sem prefixo | Começar o código por `DOC_` | Um código válido for recusado |
| `Falha ao carregar serviços` | Catálogo indisponível | Recarregar a página | O erro continuar |

## 10. Evidências obrigatórias

- Captura dos preços guardados.
- Captura do vencimento definido.
- Captura do serviço ou documento guardado.
- Registo da data, hora e operador.

## 11. Referencia tecnica (fiel ao codigo)

- Catalogos de apoio:
- `GET /api/escolas/{escola}/cursos`
- `GET /api/escolas/{escola}/classes`
- `GET /api/secretaria/school-sessions`
- Tabelas de preco:
- `GET /api/financeiro/tabelas?...`
- `POST /api/financeiro/tabelas`
- `PATCH /api/financeiro/tabelas`
- Catalogo servicos:
- `GET /api/escola/{escola}/admin/servicos` (`cache: no-store`)
- `POST /api/escola/{escola}/admin/servicos`

## 12. Revisão e versão

- Última revisão: 2026-12-31
- Mudanças desta versão: ecrã único Taxas e propinas; passos e mensagens alinhados com a aplicação.
