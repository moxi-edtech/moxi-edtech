# Paridade académica: atribuição em aula conjunta

**Critério:** Director-Geral e Director Pedagógico executam as mesmas
operações académicas dentro da própria escola. Isto não estende permissões
financeiras, administrativas, de outro polo ou de outra escola.

## Esta entrega

- Reutiliza a rota canónica de atribuição, a primeira atribuição conjunta, o
  planeador de reparação, o escritor curricular e a fila de sincronização.
  A interface e a forma de confirmar não mudam.
- Corrige a autorização da prévia e da confirmação. Também passa o contexto
  privado da primeira atribuição ao guarda curricular, limitado a um vínculo
  ainda vazio, à matriz, ao professor e ao actor da proposta confirmada.
- O incremento verifica os predecessores conhecidos e preserva as ACLs.
  Não cria tabelas, não altera políticas RLS, não amplia outras operações
  da Direcção-Geral e não acrescenta chamadas HTTP ao cliente.
- A homologação testa os dois papéis no mesmo cenário sintético, preserva
  o conteúdo arquivado e os trabalhos de rascunho não relacionados, e
  rejeita prévia noutra escola e sessão expirada. O PR deve distinguir
  estes resultados do teste no portal com sessões institucionais reais.

## Paridade além desta entrega

Usar a matriz existente em `apps/web/src/lib/institutional-access/pedagogical-parity.ts`
como inventário, não como prova de permissões. Comparar por operação, com
duas sessões na mesma escola: rota e botões, leitura, confirmação de escrita
e releitura persistida. Prioridade: atribuir/trocar, editar/publicar horários,
lançar e reabrir notas, calendário, currículo/avaliação, fechos e documentos.
Nos fluxos que só um perfil completa, corrigir o escritor ou a autorização
específica, sem alias global de papéis. Anotar separadamente as operações
mistas que incluem dados financeiros, administrativos ou credenciais.

Até validar no ambiente publicado, não pedir à escola para repetir o caso
Edite nem tratar a paridade de todo o Académico como concluída.
