# Pesquisa pelo número de processo da escola

O número que veio da escola é a primeira referência de pesquisa e de apresentação. O identificador interno continua a funcionar, e o login não muda. Não copiar um número para o outro, renumerar ou alterar os 45 alunos já importados.

- Na pesquisa global, uma correspondência exacta do número da escola fica à frente do número interno. O nome, o BI nos perfis que já o podem pesquisar e o número interno continuam com o comportamento anterior. O número da escola é pesquisável por correspondência exacta nos leitores públicos; não se altera a amplitude dos filtros nem se promete pesquisa parcial em todos os portais.
- Na Secretaria, corresponde ao número da escola sem reconstruir o índice de texto; ao pesquisar recebe prioridade e o cursor continua da última linha. Sem pesquisa, a lista mantém a ordem anterior. No Pedagógico, a lista académica inclui o número da escola e conserva os filtros do ano e do polo.
- Só actualiza as seis funções de leitura, com predecessor verificado, mesmo dono, ACL e SECURITY DEFINER; sem replay, retropreenchimento, índice novo, permissão nova ou escrita em alunos. A pesquisa mínima continua a devolver apenas o nome como rótulo; não passa a expor o número do processo.

## Evidência e promoção

PG17 descartável usando as seis definições instaladas e dados sintéticos: escola vs. colisão com número interno, pesquisa pelo nome, número interno sem legado, curso/polo do leitor académico, paginação dos dois leitores com ranking e recusa do outro tenant. O fixture modela as guardas auxiliares; não substitui sessão HTTP real. Para repetir, carregar `supabase/ops/tests/student_school_process_search_fixture.sql` num banco vazio, depois as seis definições predecessoras verificadas pelo candidato, o candidato e `supabase/ops/tests/student_school_process_search_assert.sql`.

Antes de instalar: validar por sessão legítima na Secretaria e no Pedagógico, medir por escola representativa, e confirmar a compatibilidade dos hashes no alvo. Depois da activação, confirmar por agregação que os números oficiais dos 45 alunos de Comunicação Social são encontrados, sem expor identificadores na evidência. Publicar o texto da interface em conjunto com o candidato; não confundir publicação da aplicação com instalação SQL.
