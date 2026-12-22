# Separar a pesquisa pelos números do aluno

O campo «Nome ou número do aluno» aceita ambos os números sem exigir escolha. Se houver correspondência exacta no número de processo da escola entre os resultados autorizados, só devolve esse conjunto; senão procura o número KLASSE exacto. Zeros à esquerda são preservados. As ligações antigas `KLASSE: 004001` continuam suportadas. A pesquisa por nome e os filtros próprios de documento mantêm-se.

## Âmbito e salvaguardas

- Secretaria, lista da Direcção Pedagógica e pesquisa geral (incluindo `search_global_entities`), sem selector de número interno na barra principal. A pesquisa geral normal pode continuar a devolver outros tipos de entidade; o modo explícito Nº KLASSE só procura alunos. O nome, número de login e números armazenados não mudam.
- Reutiliza as sete funções instaladas, os índices e as guardas de escola/polo. O candidato exige os predecessores exactos e preserva dono, ACL e SECURITY DEFINER. Não cria índices, não renumera alunos e não faz replay.
- Resultado vazio no modo KLASSE quando não há número ou quando não é válido; não cai no modo padrão por engano. A resposta mínima do perfil pedagógico mantém o mesmo contrato.

## QA

- PG17 descartável, definições verificadas de produção e registos sintéticos: colisão separada nos dois modos, nome, ausência de fallback, opção vazia, escola alheia negada e aluno de polo não autorizado excluído. As guardas auxiliares do fixture são duplos; validar também sessões reais e foco do campo antes de produção.
- Na Secretaria, Direcção Pedagógica e paleta de comandos, validar: número oficial numa escola como o Zinga, número KLASSE sem legado numa escola como o Curtume, colisão entre tipos com prevalência do processo escolar, pesquisa por nome, ligações antigas explícitas e isolamento de outra escola. A interface não exige identificar o tipo de número.
- Teste do cliente mantém números com zeros, alterna o modo sem perder o valor e mantém a consulta normal sem marcador.
- Em produção, confirmar os hashes do predecessor antes de aplicar apenas este incremento e publicar a interface de forma coordenada. Se o ambiente tiver uma versão anterior da #843, reconciliar o predecessor antes de instalar. Não executar junto do candidato #842 já instalado.

### Atestação de privacidade

O leitor pedagógico tem uma versão fixada na atestação de privacidade. Alterar o leitor sem actualizar a referência devolve 503 no portal mesmo quando a RPC, isoladamente, responde. O incremento altera na mesma transacção apenas a referência ao corpo revisto, preserva a atestação e exige todas as verificações de RLS, Storage, funções e permissões. Nunca activar o leitor ignorando a atestação. A prova do SQL completo requer o esquema de homologação; o fixture sintético só prova o comportamento dos leitores e não simula a atestação.
