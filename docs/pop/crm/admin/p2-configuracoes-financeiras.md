# POP-P2-01 - Descontos e atrasos (Admin)

Versao: 1.3.0
Data: 2027-01-01
Modulo: Admin da Escola
Perfil principal: admin_escola
Tempo medio alvo: 10-20 minutos

## 1. Objectivo

Definir a multa e os juros por atraso, o bloqueio do portal do aluno e o desconto para irmãos.

## 2. Quando usar

- Implantacao inicial do financeiro.
- Revisao de politica de cobranca.
- Mudanca de regra contratual de inadimplencia.

## 3. Responsaveis

- Executor: Admin da Escola
- Co-responsavel: Financeiro/Secretaria
- Escalonamento: Suporte tecnico

## 4. Pré-condições

- Acesso a `Financeiro > Taxas e propinas > Descontos e atrasos`.
- Escola correcta seleccionada.
- Percentagens e regra de bloqueio aprovadas pela direcção.

## 4.1 Estado fiel ao código

- Validado contra `apps/web/src/components/financeiro/DescontosAtrasosClient.tsx`.
- A secção fica em `Taxas e propinas`, ao lado de `Propinas e matrículas` e `Serviços e documentos`. Tem os blocos **Atrasos**, **Recebimentos**, **Desconto para irmãos** e **Famílias**.
- O dia de vencimento não se define aqui: fica em `Propinas e matrículas > Regras de cobrança`.
- Os endereços antigos da configuração financeira abrem esta secção.
- Mensagens ao guardar:
   - Em curso: `A guardar…`
   - Sucesso: `Descontos e atrasos guardados.`
   - Erro: a mensagem devolvida pelo sistema ou `Erro ao guardar regras.`

## 5. Procedimento A - Abrir a configuração actual

1. Abrir **Financeiro > Taxas e propinas**.
2. Escolher **Descontos e atrasos**.
3. Esperar que os valores apareçam e revê-los antes de alterar.

## 6. Procedimento B - Multa, juros e desconto

1. No bloco **Atrasos**, indicar:
   - `Multa por atraso`: percentagem geral da escola, cobrada uma vez.
   - `Juros por dia`: percentagem somada em cada dia de atraso.
2. No bloco **Desconto para irmãos**, indicar a percentagem para:
   - `2 filhos`
   - `3 ou mais filhos`
3. Confirmar que os valores estão de acordo com o contrato da escola.

## 7. Procedimento C - Recebimentos, bloqueio e famílias

Para aceitar parte de uma propina, marcar `Receber propinas em partes`. Vem desligado: a escola só recebe o valor completo. Ao desligar, o que já foi recebido mantém-se e só se aceita tudo o que falta. Só o financeiro e a direcção mudam esta opção.

1. Para restringir o acesso, marcar `Bloquear o portal do aluno após 30 dias de atraso` e avisar a secretaria.
2. No bloco **Famílias**, clicar em **Associar aluno**. Só os irmãos associados recebem o desconto.
3. Pesquisar pelo nome do aluno, ou pelo nome ou telefone do encarregado, e seleccionar o aluno.
4. Escolher uma família existente ou `Nova família`. Se aparecerem possíveis irmãos, conferir o parentesco antes de os incluir.
5. Marcar a confirmação e clicar em **Associar**.
6. Para retirar um aluno, clicar em **Remover** e confirmar. O desconto é recalculado.

## 8. Procedimento D - Guardar

1. Rever o quadro `O que muda ao guardar`.
2. Se a mudança aumentar encargos ou restringir o acesso, marcar a confirmação.
3. Clicar em **Guardar** e esperar por `Descontos e atrasos guardados.`
4. Reabrir a secção e confirmar que os valores ficaram.

## 9. Resultado esperado

- Multa, juros, bloqueio e descontos guardados.
- Irmãos associados à família certa.
- Pagamentos já registados sem alteração. As propinas por pagar podem ser recalculadas.

## 10. Erros comuns e correcção

| Erro observado | Causa provável | Correcção imediata | Escalar quando |
|---|---|---|---|
| `Erro ao guardar regras.` | Falha ao gravar ou ao concluir a configuração | Repetir e verificar a ligação | O erro repetir |
| O botão **Guardar** não fica disponível | Nada mudou, um valor não é válido ou falta a confirmação | Rever os valores e marcar a confirmação | Continuar indisponível com tudo preenchido |
| Os valores não carregam | Serviço indisponível | Clicar em `Tentar novamente` | O erro continuar |

## 11. Evidências obrigatórias

- Captura das percentagens guardadas.
- Captura da opção de bloqueio do portal.
- Registo da data, hora e operador.

## 12. Referência técnica (fiel ao código)

- Ler: `GET /api/escola/{escola}/admin/configuracoes/financeiro` (`cache: no-store`)
- Guardar: `POST /api/escola/{escola}/admin/configuracoes/financeiro`
- Concluir: `POST /api/escola/{escola}/admin/setup/commit` com `Idempotency-Key`
- Famílias: `/api/escola/{escola}/admin/financeiro/agregados-familiares`

## 13. Revisão e versão

- Última revisão: 2026-12-31
- Mudanças desta versão: a página separada de políticas foi eliminada; a configuração passou para Taxas e propinas.
