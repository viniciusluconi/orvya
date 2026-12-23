# Orvya

Gestão de escritórios de advocacia, multiescritório: processos e publicações monitorados, agenda de prazos, contatos e atendimentos, documentos, assinatura digital, financeiro e cobranças, cálculos, assistente de IA, portal do cliente e Super Admin. Backend em Laravel 13 e PHP 8.4 (`backend/`), interface em React 19 + Vite (`frontend/`), serviços em Node 22 (`services/`), PostgreSQL 16 com RLS por escritório, Redis, S3 compatível (MinIO) e nginx (`infra/`). Domínio oficial: **orvya.net**.

[Documentação](docs/README.md) · [Notas de versão](CHANGELOG.md) · [Como relatar uma falha de segurança](SECURITY.md)

## Requisitos

- Docker com Docker Compose v2.
- 8 GB de memória para o Docker. Os maiores consumos são o editor de .docx, os embeddings e o Chromium dos conectores judiciais; os limites mudam no `.env` (`ONLYOFFICE_MEM_LIMIT`, `EMBEDDINGS_MEM_LIMIT`, `COURT_BROWSER_MEM_LIMIT`).
- Portas livres em `127.0.0.1`: 8088 (aplicativo), 18025 (Mailpit) e 19001 (console do MinIO). Todas mudam no `.env`.

Não é preciso ter PHP, Composer ou Node instalados: tudo roda em contêineres.

## Início

Em Linux, macOS ou WSL:

```bash
bash scripts/orvya.sh up
```

No PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\orvya.ps1 up
```

O primeiro início cria o `.env` com segredos locais aleatórios, constrói as imagens, aplica migrations e RLS, gera os dados fictícios e sobe os serviços. Leva vários minutos: além das imagens, o serviço `embeddings` baixa o modelo na primeira subida.

| Endereço | Conteúdo |
| --- | --- |
| http://localhost:8088 | Aplicativo em `/app` (a raiz leva para lá), Super Admin em `/superadmin` e portal do cliente em `/portal` |
| http://localhost:8088/horizon | Painel das filas (sessão de Super Admin com a área Operação) |
| http://localhost:18025 | Mailpit: todos os e-mails enviados (convites, códigos, redefinições) |
| http://localhost:19001 | Console do MinIO (usuário `orvya`, senha `S3_SECRET_KEY` do `.env`) |

O site público e a central de ajuda não rodam aqui: veja [site e central de ajuda](docs/modulos/site-externo.md).

### Interface com recarga instantânea (HMR)

Em desenvolvimento, descomente no `.env` a linha `COMPOSE_FILE=docker-compose.yml:docker-compose.dev.yml` e rode `up`. O `docker-compose.dev.yml` monta `backend/` por volume e serve a interface pelo Vite (serviço `web-dev`), no mesmo endereço http://localhost:8088: ao salvar um arquivo em `frontend/`, a tela se atualiza sem recarregar. Para voltar à interface compilada, como em produção, comente a linha e rode `rebuild`.

## Contas fictícias

Existem só no computador de quem desenvolve: o seed de demonstração roda com `DEMO_SEED=true` (padrão do `.env.example`) e nunca com `APP_ENV=production`. A senha de todas é a `DEMO_PASSWORD` do `.env`, gerada no primeiro início (em branco, sai uma senha aleatória no log do serviço `setup`). **Contas de demonstração nunca existem num servidor público:** lá, deixe `DEMO_SEED=false`.

| Conta | Acesso |
| --- | --- |
| `coordenador@silva.demo` | Escritório principal, financeiro e administração |
| `autonomo@silva.demo` | Advogado com autonomia |
| `supervisionado@silva.demo` | Advogado supervisionado |
| `colaborador@silva.demo` | Colaborador |
| `coordenador@oliveira.demo` | Segundo escritório |
| `cliente@silva.demo` | Portal do cliente |
| `cliente@oliveira.demo` | Portal do segundo escritório |
| `superadmin@orvya.demo` | Super Admin, só com `APP_URL` em `localhost` |

O volume de dados vem de `DEV_DATA_PROFILE`: `rich` (padrão), `standard` ou `empty`. Com `empty`, só os catálogos globais são criados e a instalação fica pendente em `/install`; o token aparece no log do serviço `setup`.

Escolha o perfil antes do primeiro `up`. Num ambiente já criado, mudar o `DEV_DATA_PROFILE` ou a `DEV_SEED_VERSION` faz o `setup` parar com erro, e o aplicativo não sobe. Volte ao valor anterior ou recrie o banco de desenvolvimento, **o que apaga os dados dele**: `bash scripts/orvya.sh down`, `docker volume rm orvya-php_pgdata` e `bash scripts/orvya.sh up`.

## Comandos

| Comando (`bash scripts/orvya.sh <comando>` ou `scripts\orvya.ps1 <comando>`) | Efeito |
| --- | --- |
| `up` | Constrói e inicia todos os serviços |
| `down` | Para os serviços, preservando os dados |
| `rebuild` | Reconstrói as imagens sem cache e reinicia |
| `logs [serviço]` | Acompanha os logs |
| `status` | Mostra os serviços e a saúde de cada um |
| `shell` | Terminal no contêiner da aplicação |
| `artisan <comando>` | Executa um comando Artisan |
| `test` | Testes do backend |
| `env` | Só cria o `.env`, se ele não existir |
| `reset` | **Apaga todos os dados locais** e recria o ambiente |

Comandos operacionais do Artisan: `orvya:cli monitoring:verify`, `orvya:cli monitoring:round [tenantId] [--apply]`, `orvya:cli monitoring:recover-alerts <datas> [--apply]` e `orvya:install-token [--rotate]`. Sem `--apply`, os dois do meio só simulam.

## Serviços

| Serviço | Papel |
| --- | --- |
| `nginx` | Interface compilada (ou o Vite, em desenvolvimento) e entrada da API; nada é indexável por buscadores |
| `web-dev` | Só em desenvolvimento: Vite com HMR |
| `app` | PHP-FPM com a API Laravel (pool comum e pool de conexões longas) |
| `horizon` | Workers das filas: a principal e a de jobs longos |
| `scheduler` | Rotinas agendadas |
| `setup` | Migrations, RLS, catálogos e seeds a cada subida; roda uma vez e sai |
| `postgres` | Banco, com pgvector |
| `redis`, `minio`, `mailpit` | Filas e cache, arquivos S3 e e-mail de desenvolvimento |
| `embeddings` | Modelo local de embeddings da base de conhecimento do Assistente |
| `onlyoffice` | Editor de .docx. Sem `ONLYOFFICE_JWT_SECRET`, o botão Editar não aparece, mas o contêiner sobe e ocupa memória do mesmo jeito |
| `engine` | Node: PDF, DOCX e conectores judiciais ([rotas](services/engine/README.md)) |
| `court-browser` | Chromium para os conectores que exigem navegador |
| `realtime` | Node: eventos ao vivo (SSE) sem um processo PHP por conexão |
| `reviewer` (perfil `review`) | Operações de Git do Super Admin › Repositório; ferramenta de desenvolvimento |
| `checks` e `checks-*` (perfil `checks`) | Verificações do CI numa rede sem saída externa |

## Testes

`scripts/checks.sh list` mostra as verificações, as mesmas do CI: `backend-style` (Pint), `backend-static` (PHPStan), `backend-tests` (PHPUnit com PostgreSQL e RLS, Redis e MinIO; nunca SQLite), `frontend-types`, `frontend-lint`, `frontend-tests`, `frontend-build`, `services-tests` e `e2e-types`. Elas rodam num contêiner isolado, com os serviços de teste próprios:

```bash
git ls-files -z --cached --others --exclude-standard | tar --null -T - -cf /tmp/repo.tar
docker compose --profile checks build checks engine checks-postgres
docker compose --profile checks run --rm -v /tmp/repo.tar:/tmp/repo.tar:ro checks /tmp/repo.tar backend-style backend-tests
docker compose --profile checks rm -sfv checks-engine checks-postgres checks-redis checks-minio checks-mailpit
```

A última linha remove só os serviços de teste, que guardam tudo em memória. **Não use `down -v` para isso:** mesmo com `--profile checks`, ele apaga também o banco e os arquivos do ambiente.

Para rodar um teste do backend no ambiente de desenvolvimento, prepare o banco `orvya_test` uma vez e use o filtro:

```bash
docker compose exec -e DB_DATABASE=orvya_test app php artisan orvya:test-db
bash scripts/orvya.sh test --filter=ContactsTest
```

- Os testes nunca truncam tabelas: um teste não pode depender do que outro deixou. O `orvya:test-db` recria o banco do zero a partir de 256 MB (`--max-size`) ou com `--recreate`.
- Nenhum teste chama serviço externo. O engine, o Asaas, a Efí, o ODSign e a IA têm dublês próprios.
- Os testes de ponta a ponta (Playwright) ficam em `tests/e2e` e precisam da aplicação no ar com os dados fictícios. O CI roda os do painel do Super Admin a cada mudança; os demais, pelo disparo manual do workflow com a entrada `specs`.

## Outro servidor

Defina no `.env`: `COMPOSE_FILE=docker-compose.yml:docker-compose.production.yml`, `APP_ENV=production`, `APP_DEBUG=false`, `COMPOSER_DEV=0`, `PHP_OPCACHE_VALIDATE=0`, `DEMO_SEED=false`, `APP_URL` em HTTPS, credenciais próprias, `ASAAS_SIMULATION_ENABLED=false` e `SMTP_HOST=` vazio, para configurar o provedor pelo painel. Em produção não há seed de demonstração, o Git pelo painel fica desligado e a área Operação do Super Admin só abre com a lista de IPs do painel preenchida (Configurações › Segurança).

**Primeiro acesso.** O servidor novo nasce sem nenhuma conta. Na primeira subida, o `setup` gera o token de instalação e o mostra uma única vez no log (`docker compose logs setup`); para escolher o token, preencha `INSTALL_TOKEN` no `.env` antes, com 32 caracteres ou mais. Abra `/install` no endereço do aplicativo e informe o token para criar o Super Admin e o primeiro escritório. Se o token se perder, `bash scripts/orvya.sh artisan orvya:install-token --rotate` mostra outro.

O TLS termina num proxy à frente do `nginx`; o modelo está em `infra/nginx/host-orvya.conf` e `infra/nginx/host-proxy.conf`. Os passos de troca de versão estão em [publicação](docs/publicacao.md), e os de cópia e volta dos dados, em [backup e restauração](docs/restauracao.md).

**IP do cliente.** A aplicação usa o IP do cliente nos limites de tentativa, na sessão, na auditoria e nas listas de IPs. O PHP só lê o `X-Forwarded-For` quando quem conectou ao `nginx` está em `TRUSTED_PROXIES`:

- **Padrão** (vazio): as faixas privadas e locais, que cobrem o proxy do mesmo servidor e os serviços internos.
- **O proxy precisa acrescentar ou sobrescrever o `X-Forwarded-For`**, como faz o modelo de `infra/nginx/host-proxy.conf`. Um proxy que repasse o cabeçalho do cliente sem mudança deixa o cliente escolher o IP.
- **Clientes em rede privada** que cheguem ao `nginx` sem passar pelo proxy também escolheriam o IP. Se isso for possível na sua rede, restrinja `TRUSTED_PROXIES` à rede do Docker.
- **Atrás de uma CDN**, quem conecta ao proxy é a CDN, e o modelo grava o IP dela. Informe as faixas publicadas por ela ao módulo `real_ip`, no bloco `server` do nginx do servidor: um `set_real_ip_from <faixa>;` para cada uma, `real_ip_header X-Forwarded-For;` e `real_ip_recursive on;`. Com isso, `TRUSTED_PROXIES` continua no padrão. Só com um proxy que acrescente ao cabeçalho, em vez de sobrescrever, as faixas da CDN entram em `TRUSTED_PROXIES`, junto com a rede do Docker. Nos dois casos, mantenha a lista atualizada.
- Formato: IPs ou faixas CIDR separados por vírgula. Não use `*`: ele confia em qualquer origem.

## Integrações

Nenhuma integração externa vem configurada. Fora de produção, o Asaas da plataforma opera em modo simulado; as demais ficam inativas até receberem credenciais em Super Admin › Integrações, em Super Admin › Assistente ou pelo `.env`. Cada variável está explicada no [.env.example](.env.example).
