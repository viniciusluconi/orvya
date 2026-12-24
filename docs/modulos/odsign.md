# ODSign (Assinatura digital)

O escritório envia documentos para assinatura pela própria conta do ODSign, sem sair do Orvya: escolhe os destinatários e a autenticação, acompanha cada um, baixa o documento assinado e as provas e vincula os envelopes a contatos e processos. O código fica em `backend/app/Modules/Odsign` e `frontend/apps/web/src/modules/odsign`; o item do menu é **Assinatura digital**.

## Arquivos do backend

| Arquivo | Papel |
| --- | --- |
| `OdsignClient` | API do ODSign |
| `OdsignPlatform` | Credenciais do aplicativo Orvya no ODSign: variável de ambiente ou Super Admin |
| `OdsignOAuthClient`, `OdsignOAuthService` | Autorização, volta do ODSign e conta diferente da anterior |
| `OdsignConnectionService` | Conexão do escritório: tokens, renovação, situação e plano |
| `OdsignProvisioningService` | Conta criada no cadastro |
| `OdsignEnvelopesService` | Cópia local dos envelopes, criação, ações, downloads e vínculos |
| `OdsignWebhooksService` | Eventos do ODSign |
| `OdsignCatalog`, `Schemas` | Vocabulário da API e validação |

## Conta criada no cadastro

O escritório novo recebe uma conta no ODSign com os dados informados no cadastro. O caminho é só este: quem se cadastra no ODSign não ganha um escritório no Orvya.

1. Na transação do cadastro, `prepare()` deixa a conexão com a situação `PENDING`, e a tela avisa que a conta está sendo preparada.
2. Depois do commit, o job `odsign.provision` (3 tentativas) pede a conta ao ODSign e grava a conexão. O cadastro nunca falha porque o ODSign não respondeu.
3. O resultado fica em `provisionStatus`: `DONE`, `EMAIL_TAKEN` (o e-mail já tem conta no ODSign, e o dono dela precisa autorizar pelo botão **Conectar com ODSign**) ou `FAILED` (a tela oferece o mesmo botão).

A criação automática pode ser desligada pela configuração `odsign.autoProvision`.

## Conexão

**Conectar com ODSign** segue o OAuth 2.0 com PKCE, só para administradores do escritório:

1. `POST odsign/oauth/start` grava uma tentativa de 10 minutos, presa à sessão, ao usuário e ao escritório, e devolve o endereço de autorização.
2. A pessoa autoriza no ODSign, onde precisa ser administradora da conta.
3. `GET odsign/oauth/callback` confere a volta, troca o código pelos tokens, lê a conta e leva à página de retorno. A tela que abriu a janela acompanha por `GET odsign/oauth/attempts/{id}`.
4. Se a conta for diferente da usada antes, a tentativa espera a confirmação (`confirm` ou `cancel`). Os envelopes antigos continuam na lista.

Os tokens ficam cifrados e nunca vão ao navegador, ao log ou à auditoria. A renovação acontece sob trava, porque o token de renovação vale uma vez só.

| Situação | Significado |
| --- | --- |
| `ACTIVE` | Conectada |
| `ACCOUNT_INACTIVE` | Conta suspensa pela equipe do ODSign ou usuário inativo lá; volta sozinha quando for regularizada |
| `RECONNECT_REQUIRED` | A renovação foi recusada; um administrador precisa reconectar |
| `REVOKED` | Desfeita no ODSign |
| `DISCONNECTED` | Desconectada no Orvya, ou ainda não conectada |

As credenciais do aplicativo vêm de `ODSIGN_OAUTH_CLIENT_ID`, `ODSIGN_OAUTH_CLIENT_SECRET` e `ODSIGN_EVENTS_SECRET`, que valem mais que Super Admin › Integrações › ODSign.

## Envelopes

- A lista é uma cópia local (`OdsignEnvelope`), com RLS por escritório. Os detalhes são conferidos no ODSign ao abrir; sem resposta, aparece a última versão conhecida.
- Formatos, quantidade e formas de envio e autenticação seguem o plano do ODSign, mas quem decide no envio é o ODSign.
- Conta sem plano em dia no ODSign (cobrança vencida ou à espera de um plano) continua `ACTIVE`: só o envio para, e o Configurar envelope diz o motivo pela situação do plano. Nessa hora o ODSign zera os limites da conta, e isso não quer dizer "fora do plano".
- Com o excedente ligado, os envios seguem depois do limite: `remaining` passa da sobra do plano ou vem nulo, sem teto.
- O e-mail só é obrigatório para quem recebe por e-mail. Os documentos somam até 29 MB por envelope, incluídos os que já estão no Orvya.
- PDF que já tem assinatura digital: o Configurar envelope e o cartão do Assistente avisam que ela não vale no documento assinado, e o envio segue. O ODSign guarda o arquivo como veio.
- Envio recusado não deixa rascunho no ODSign nem no Orvya: as pendências voltam por campo.
- **Reenviar** manda o convite de novo a quem está na vez, sem trocar o link. O ODSign espera 5 minutos entre um aviso e outro à mesma pessoa.
- A "Assinatura pelo WhatsApp" só existe no ODSign: a cópia de um envelope com ela usa Documento pessoal.
- **Excluir** tira o envelope só do Orvya. Em curso, ele é anulado no ODSign antes.
- Na conclusão, o PDF assinado do envelope com contato ou processo entra em Documentos, dentro da cota do plano. A preferência é da conexão, e cada envelope pode mudá-la.

## Eventos e conferência

- `POST webhooks/odsign` recebe os eventos de todos os escritórios, com a assinatura do corpo conferida. Cada evento é gravado uma vez e processado na fila, pelo estado atual do envelope no ODSign, porque a ordem de chegada não é garantida.
- A rotina `odsign.sync.all`, a cada 30 minutos, recupera eventos perdidos.
- Conclusão, recusa, anulação e expiração avisam no sino os usuários do escritório, conforme a preferência de cada um.

## Testes

`backend/tests/Feature/OdsignTest.php` usa o `OdsignFake`, a API do ODSign em memória: nada sai para o serviço real.
