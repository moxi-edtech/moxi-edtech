# Lançamento docente no telemóvel

- A grelha escolhe o ponto de partida. O editor móvel mantém um único input numérico durante toda a sequência, com aluno e componente visíveis. «Seguinte» grava pelo mesmo fluxo da grelha e avança na ordem dos componentes e depois dos alunos. Não passa por isentos.
- O contador mostra alunos completos, não células. O denominador exclui isentos. Zero é uma nota válida. Só o carregamento da pauta oficial ou a confirmação do escritor com a versão da nota altera a contagem docente; a fila offline não conta. A barra anima de forma breve e respeita a preferência de movimento reduzido.
- O desktop mantém a edição na grelha. Não há novos endpoints, pedidos, fórmulas, dependências ou permissões. A consulta auxiliar está recolhida como «Ver situação do aluno».
- Ensaios no browser: nota inválida não avança, passagem por Enter e toque preserva a identidade do input, e um aluno passa a completo depois da confirmação da última nota. Os 19 testes unitários focados passaram. Para homologar num iPhone, testar teclado nativo, scroll da gaveta, toque em «Seguinte», rede lenta e ausência de rede.
