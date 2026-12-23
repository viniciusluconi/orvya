# Publicação

A produção usa as imagens compiladas, com `COMPOSE_FILE=docker-compose.yml:docker-compose.production.yml` no `.env`. As demais variáveis estão no [README](../README.md#outro-servidor). As imagens são construídas a partir da pasta da instalação, inclusive o que estiver nela sem commit: deixe a pasta limpa e no commit certo antes de publicar.

## Trocar de versão

1. Confira o CI verde no commit que vai ao ar.
2. Faça um backup e espere ele terminar ([backup e restauração](restauracao.md)). A volta de versão não desfaz migrations.
3. Atualize a pasta da instalação só com avanço direto (`git pull --ff-only`).
4. Em Super Admin › Painel, use **Alterar versão**: informe o número (MAIOR.MENOR.CORREÇÃO, maior que o atual) e as notas.

O painel grava o pedido, e o agente do servidor (`scripts/deploy-agent.sh`) faz a troca:

1. grava `APP_VERSION` e `GIT_SHA` no `.env` e constrói as imagens;
2. para a fila e o agendador;
3. recria os contêineres; o `setup` aplica migrations e RLS;
4. espera `/api/v1/readyz` responder;
5. registra as notas no `CHANGELOG.md` e apaga as imagens antigas, menos as da versão anterior.

Se uma etapa falhar, o agente volta sozinho às imagens da versão anterior e marca o pedido como falho. O log aparece no painel.

O agente é instalado uma vez, na pasta da instalação, com `sudo scripts/install-host-agents.sh`. O mesmo comando instala o agente que troca o nome do host e o DNS por Super Admin › Configurações.

## Conferir depois

- `GET /api/v1/version` mostra a versão e o commit; `GET /api/v1/readyz`, o banco, o Redis e os arquivos.
- `docker compose ps`: todos os serviços de pé e saudáveis, e o `setup` concluído.
- As filas em `/horizon`, sem falhas novas.
- Login, um processo, a agenda e a abertura de um documento.

## Voltar à versão anterior

As imagens da versão anterior ficam no servidor. Para voltar à mão, na pasta da instalação:

```bash
docker compose stop horizon scheduler
sed -i 's/^APP_VERSION=.*/APP_VERSION=<versão anterior>/' .env
docker compose up -d --remove-orphans
```

Isso troca só o código. Por isso toda migration precisa ser aditiva e funcionar com a versão anterior.

## Interface em HMR

`docker-compose.production-hmr.yml` serve a interface da produção direto da pasta `frontend/`, pelo Vite: cada arquivo salvo chega na hora a quem está com o app aberto, sem build nem testes. Um erro de sintaxe salvo ali tira a interface do ar. Para voltar à interface compilada, tire o arquivo do `COMPOSE_FILE` e rode `docker compose up -d --remove-orphans`.
