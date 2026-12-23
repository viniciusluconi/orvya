# CLI do Super Admin

Terminal do servidor do aplicativo, como **root** e a partir da pasta `/`, no navegador (23/12/2026), trazido do ODSign com a mesma tela e o mesmo
comportamento. Fica em **Super Admin › CLI** (`/superadmin/cli`), logo acima de Configurações, só para quem tem o acesso. O acesso
**nasce desligado para todos**, inclusive para o administrador padrão e para quem tem acesso total, e é ligado por pessoa em
Configurações › Equipe Superadmin › **CLI** (coluna `User.cliAccess`). Exige o papel Super Admin e a área Operação.

## Como funciona para a pessoa

1. A página abre a janela **Entrar na CLI**, que pede só a senha do root do servidor. É a do servidor, e não a do Orvya.
2. Com a senha certa, a CLI abre em tela cheia por cima de tudo, com um terminal em `/`. **Sair** pergunta, havendo programa
   rodando, se é para deixar os terminais abertos ou encerrar tudo.
3. Recarregar a página ou entrar de outro lugar pede a senha de novo e devolve os mesmos terminais, com o que estava na tela: é um
   espaço de terminais por pessoa, numa tela por vez. Uma queda da rede é retomada sozinha, sem senha, por até 10 minutos.

O que ela tem:

- **Terminais:** abas, divisão para os lados e para baixo, ampliar um, digitar em todos ao mesmo tempo, renomear e mudar de lugar.
- **Texto:** busca (com maiúsculas, palavra inteira e expressão regular), copiar e colar com aviso quando são várias linhas, links,
  imagens no terminal (SIXEL e iTerm2, em Preferências), salvar a saída em texto ou HTML, gravar o terminal, ir de um comando ao outro e ver os que falharam na margem.
- **Claude Code, vim e tmux:** eles capturam o mouse e copiam pelo próprio terminal (OSC 52), o que vem ligado (Preferências › Deixar os
  programas copiarem) e mostra "Copiado pelo programa". No Claude Code, `Ctrl+C` ou `Ctrl+Shift+C` copia o que está selecionado nele; com Shift
  (⌥ no Mac), a seleção é a do terminal.
- **Colar imagem ou arquivo:** o programa roda no servidor e não alcança o que foi copiado no computador. A CLI envia o arquivo a
  `~/.cache/orvya-cli` e cola o caminho, que o Claude Code troca pela imagem. Nada apaga essa pasta sozinho: ela pode ser esvaziada à vontade.
- **Arquivos:** painel que acompanha a pasta do terminal, com enviar (também soltando na tela), baixar, criar pasta, renomear e excluir.
- **Comandos guardados e histórico**, com pesquisa; a paleta (`Ctrl+Shift+P`) acha qualquer ação pelo nome.
- **Preferências:** 13 esquemas de cores, letra, cursor, som, avisos, tempo sem uso e atalhos de teclado editáveis. Ficam no navegador.
- **Rodapé:** servidor, pasta, programa em uso ou o resultado do último comando, uso do servidor, tamanho do terminal e tempo de resposta.
- **Celular:** barra com Esc, Tab, Ctrl, Alt e setas.

No Chrome e no Edge, em tela cheia, atalhos como `Ctrl+W` e `Ctrl+T` vão para o terminal (Keyboard Lock). Nos outros navegadores,
esses poucos continuam sendo do navegador.

## Como funciona por dentro

```
Navegador ⇄ WebSocket (TLS) ⇄ nginx do host ⇄ orvya-cli.service (gateway.py, usuário orvya-cli)
          ⇄ orvya-cli-root@.service (login.sh) ⇄ su ⇄ agent.py, como root
```

| Peça | O que faz |
|---|---|
| `Superadmin/System/CliController`, `CliGateway` | A situação do serviço, o ingresso da conexão (HMAC, 60 s, uma vez só) e os pedidos assinados do serviço (`POST /api/v1/superadmin/cli/event`) |
| `scripts/cli/gateway.py` | O serviço que o nginx chama: confere origem e ingresso, conta as senhas erradas, bloqueia, retoma e leva as mensagens. Sem privilégio nenhum e sem acesso à internet |
| `scripts/cli/login.sh` | Passa a senha ao `su` do servidor, o único que decide se ela vale (PAM) |
| `scripts/cli/agent.py`, `shell.bash` | Depois da senha, como root: abre os terminais, os arquivos e os números do rodapé |
| `frontend/apps/web/src/modules/superadmin/pages/cli/` | A tela, sobre o [xterm.js](https://xtermjs.org) 6: `lib/` (o estado, com `@vue/reactivity` ligado ao React por `lib/reactive.ts`), `components/`, `kit/` (os componentes que ela usa) e `styles/` |
| `infra/nginx/default.conf`, `infra/nginx/host-proxy.conf` | A política de conteúdo da página e o caminho do WebSocket até o serviço |

A versão é um número só, igual em `CliGateway::VERSION`, `gateway.py` e `agent.py`: muda quando o que um diz ao outro
muda, e a página passa a pedir o instalador de novo.

A tela tem o desenho do ODSign, e não o do Orvya: `styles/kit.css` vale só dentro de `.ods-scope`, em camadas próprias, e as regras
do app que alcançariam a CLI não valem nela: o foco (`revert-layer`, no fim do `kit.css`, e `lib/focusIntent.ts`) e o Ctrl+K do menu.

## Segurança

- **A senha do root nunca passa pelo app.** Vai do navegador ao serviço do host e dele ao `su`; não é guardada, comparada nem
  escrita em registro. O que se digita e o que aparece na tela também não são registrados.
- **Quem pode abrir:** Super Admin com o acesso e a área Operação, fora do acesso para atendimento, com o ingresso assinado e, havendo
  lista de IPs para a área Operação, de um deles. O serviço pergunta ao app a cada minuto se isso continua valendo; tirou o acesso
  ou encerrou a sessão, a CLI fecha. O Orvya não tem verificação em duas etapas: aqui, a segunda barreira é a senha do root.
- **Senhas erradas:** 5 da mesma pessoa ou 10 de todas em 15 minutos fecham a entrada por 15 minutos, também depois de reiniciar o serviço.
- **Sem uso** (5 minutos a 2 horas; 30 minutos de início), a tela bloqueia e pede a senha. Os terminais sem tela aberta encerram
  sozinhos (10 minutos a 24 horas; 8 horas de início). O que foi deixado com `nohup` ou `tmux` continua.
- **Registro:** entradas, senhas erradas, pausas e saídas ficam em Atividades (`superadmin.cli.*`); a entrada nova avisa por e-mail
  os outros Super Admins, e a pausa, todos eles. Voltar aos mesmos terminais fica só em Atividades.
- **A página** só roda o JavaScript do próprio app (a CSP dela, em `infra/nginx/default.conf`, não aceita nenhum endereço de fora; o chat do suporte não abre ali) e abre sempre numa carga completa, porque a política vale para o
  documento inteiro.
- **Só um endereço vai ao serviço:** `/superadmin/cli/servidor`, exato, sem cookies e sem registro no nginx.

**O risco que fica.** Antes da CLI, dominar o aplicativo não dava o root do servidor. Com ela, quem dominar o aplicativo ou a sessão
de alguém com o acesso pode alterar a página e capturar a senha do root quando ela for digitada, e o servidor é dividido com o ODSign.
Por isso: acesso ligado só para quem usa, senha do root longa e só dela, e `--desinstalar` quando a CLI não for mais necessária.
Quem gerencia a equipe pode ligar a CLI para si, mas continua precisando da senha do root.

## Instalar, atualizar e tirar

Precisa de systemd e Python 3.10 ou mais novo no servidor.

```bash
sudo bash scripts/install-cli-agent.sh                 # instala ou atualiza (encerra os terminais abertos)
sudo bash scripts/install-cli-agent.sh --desinstalar   # tira tudo
```

O instalador copia os scripts para `/usr/local/lib/orvya-cli` (do root, fora do checkout: mudar o repositório não muda o que roda
como root), cria o usuário `orvya-cli`, a chave (`/etc/orvya/cli.json` e `storage/host-bridge/cli/gateway.json`, só do dono) e as unidades do
systemd. **Não mexe no nginx:** na primeira vez, cole no arquivo do site o trecho que ele mostra (o mesmo de
`infra/nginx/host-proxy.conf`), rode `nginx -t` e `systemctl reload nginx`.

Quando a página disser que o servidor está em outra versão, rode o instalador por SSH ou pelo console do provedor.

| O que a página diz | O que fazer |
|---|---|
| O serviço não respondeu | `systemctl status orvya-cli` e `journalctl -u 'orvya-cli*'` |
| O nginx ainda não encaminha | Colar o trecho no arquivo do site |
| Instalado para outro endereço | Conferir o `APP_URL` do `.env` e instalar de novo |
| Não reconheceu este aplicativo | A chave ou o relógio não confere: instalar de novo |
| O servidor não abriu o terminal | O root sem senha ou o `su` recusado: `journalctl -u 'orvya-cli*'` |

## Testes

- `backend/tests/Feature/CliTest.php`: acesso, situação, ingresso, conferências, Atividades e e-mails.
- `CliPage.test.tsx` e `lib/lib.test.tsx`, na pasta da tela.
- `python3 -m unittest discover -s scripts/cli -t scripts/cli`: o serviço e o agente de verdade.
- `tests/e2e/cli`: a tela, com o build do app, a política de conteúdo da página, o serviço e o agente de verdade; só o `su` e as
  respostas da API são de mentira. Depois do build do frontend: `npx playwright test -c cli/playwright.config.ts`, em `tests/e2e`.
