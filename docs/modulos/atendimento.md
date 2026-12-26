# Ferramentas do atendimento

O assistente "Suporte Orvya", do painel de atendimento (Libredesk), consulta e resolve assuntos da conta de quem está na conversa pelas ferramentas `orvya_*`, em `POST /api/atende/ferramentas/{nome}`. `GET /api/atende/ferramentas` devolve as definições (nome, título, descrição e parâmetros em JSON Schema) para o cadastro no painel. O código fica em `backend/app/Modules/SupportMcp`, nos arquivos `Atende*`; o servidor MCP do mesmo módulo é outro, com outro token.

## Acesso

- O painel manda `Authorization: Bearer <token>`. O Orvya guarda só o SHA-256 dele, em `ATENDE_TOOLS_TOKEN_HASH`, e compara em tempo constante. Em branco, as rotas respondem 404.
- O token é só do Orvya. Para trocar, gere outro, grave o hash no `.env`, recrie os contêineres e troque o cabeçalho das ferramentas no painel.

## Quem é a pessoa

O servidor do painel acrescenta a cada chamada o contato, a conversa e a mensagem respondida (`X-Libredesk-Contact-Id`, `-Contact-Type`, `-Contact-External-Id`, `-Conversation-UUID` e `-Message-UUID`). O modelo não vê nem altera esses cabeçalhos, e um e-mail, usuário ou conta mandado por ele não identifica ninguém. A pessoa é confirmada por um destes caminhos:

- o chat aberto dentro do app, com o id externo assinado pelo Orvya;
- o código de 6 dígitos mandado ao e-mail de login. Vale 10 minutos e uma vez, com até 3 tentativas e limite de envios por contato e por e-mail, e fica guardado como HMAC. A resposta é a mesma quando o e-mail não tem conta. A confirmação vale 12 horas, só naquela conversa.

O login do Orvya não tem verificação em duas etapas. Se passar a ter, quem a usa só pode ser atendido com o chat aberto dentro do app: o código por e-mail não pode valer mais que o segundo fator.

## O que cada ferramenta pode

Tudo passa pelas rotas do próprio app, com uma sessão temporária da pessoa (`AppAsPerson`): perfil, plano, escritório, validação e histórico são os de quando ela usa a tela. Plano, cobranças, usuários e dados do escritório são só do administrador. O que é de processo em segredo de justiça não aparece nem muda, com as mesmas regras do Assistente (`OfficeSecrecy`).

O que muda algo devolve antes a prévia (`AtendeStep`). Só `orvya_confirmar` executa, depois de outra mensagem da pessoa, em até 30 minutos, uma vez, na mesma conversa e no mesmo escritório. Ao confirmar, a prévia é refeita: se algo mudou, nada é executado. As ações que saem na hora (link de senha, reenvio de convite, nova consulta do processo) não se repetem para a mesma mensagem e têm limite de frequência.

Ficam de fora, para a equipe: desconto, crédito, estorno, mudança de vencimento, extensão do teste, limite extra e exclusão da conta. Ficam de fora porque o app não faz: corrigir quem assina um documento (é no ODSign) e mandar a outro usuário um link de senha (ele mesmo pede na entrada).

Cada chamada fica em Atividades como "Ferramenta usada no atendimento automático", com a conversa, a pessoa, a ferramenta e o resultado. O que a pessoa digitou não é gravado ali, só os nomes dos dados e os ids.

## Mudou uma ferramenta?

O painel guarda uma cópia do nome, da descrição e dos parâmetros: atualize o cadastro lá. Publique antes no Orvya, porque um dado que a versão no ar não conhece é recusado.
