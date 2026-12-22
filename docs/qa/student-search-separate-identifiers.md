# Separar a pesquisa pelos números do aluno

O número de processo da escola é a referência padrão. Uma consulta que é um identificador (token com dígitos, por exemplo `004001`) filtra resultados de alunos por número da escola **exacto**, incluindo zeros. Não há fallback para o número interno. Não há controlo de número interno na barra principal. Para compatibilidade, uma chamada ou ligação explicitamente marcada como `KLASSE: 004001` continua a resolver apenas o número interno exacto. Em caso de colisão, a consulta padrão e a consulta de compatibilidade devolvem a pessoa certa. Pesquisar pelo nome continua como antes. A caixa de aluno não trata um identificador solto como uma pesquisa simultânea por BI e pelos dois números; os filtros próprios de documento permanecem independentes.

## Âmbito e salvaguardas

- Secretaria, lista da Direcção Pedagógica e pesquisa geral (incluindo `search_global_entities`), sem selector de número interno na barra principal. A pesquisa geral normal pode continuar a devolver outros tipos de entidade; o modo explícito Nº KLASSE só procura alunos. O nome, número de login e números armazenados não mudam.
- Reutiliza as sete funções instaladas, os índices e as guardas de escola/polo. O candidato exige os predecessores exactos e preserva dono, ACL e SECURITY DEFINER. Não cria índices, não renumera alunos e não faz replay.
- Resultado vazio no modo KLASSE quando não há número ou quando não é válido; não cai no modo padrão por engano. A resposta mínima do perfil pedagógico mantém o mesmo contrato.

## QA

- PG17 descartável, definições verificadas de produção e registos sintéticos: colisão separada nos dois modos, nome, ausência de fallback, opção vazia, escola alheia negada e aluno de polo não autorizado excluído. As guardas auxiliares do fixture são duplos; validar também sessões reais e foco do campo antes de produção.
- Exercitar a lista partilhada usada pelas rotas da Secretaria e da Direcção Pedagógica: introduzir um número com colisão e confirmar que só aparece o aluno com aquele número de processo escolar, sem botão Nº KLASSE. Abrir uma ligação antiga com `q=KLASSE%3A+004001` e verificar que resolve só o número interno solicitado. Limpar a pesquisa volta ao processo escolar.
- Teste do cliente mantém números com zeros, alterna o modo sem perder o valor e mantém a consulta normal sem marcador.
- Ordem: confirmar hashes na instalação, aplicar só `student_search_separate_identifiers_v1.sql`, publicar selector de forma coordenada. Medir pesquisa exacta no KLASSE e repetir a prova de colisão com dados de teste. Não executar junto do candidato anterior, que já está activo.

### Atestação de privacidade

O leitor pedagógico tem uma versão fixada na atestação de privacidade. Alterar o leitor sem actualizar a referência devolve 503 no portal mesmo quando a RPC, isoladamente, responde. O incremento altera na mesma transacção apenas a referência ao corpo revisto, preserva a atestação e exige todas as verificações de RLS, Storage, funções e permissões. Nunca activar o leitor ignorando a atestação. A prova do SQL completo requer o esquema de homologação; o fixture sintético só prova o comportamento dos leitores e não simula a atestação.
