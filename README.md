# Orvya

Gestão de escritórios de advocacia, multiescritório: processos e publicações monitorados, agenda de prazos, clientes e atendimentos, documentos, financeiro e cobranças, com portal do cliente e Super Admin. Backend em Laravel 13 e PHP 8.4 (`backend/`), interface em React 19 + Vite (`frontend/`), serviços Node (`services/`), PostgreSQL com RLS por escritório, Redis, MinIO e nginx (`infra/`). Domínio oficial: **orvya.net**.

A versão inicial do Orvya é **2.0.0**. Consulte a [documentação](docs/README.md) e as [notas de versão](CHANGELOG.md).

## Requisitos

- Docker Desktop com Docker Compose v2.
- Memória do Docker: 4 GB recomendados para todos os serviços (o Chromium dos conectores judiciais incluído). Com 2,35 GB a pilha sobe, mas evite rodar builds e testes ao mesmo tempo.
- Portas livres em `127.0.0.1`: 8088 (aplicativo), 18025 (Mailpit) e 19001 (console do MinIO). Todas podem ser alteradas no `.env`.

Não é preciso ter PHP, Composer ou Node instalados: tudo roda em contêineres.

## Início

No PowerShell, na pasta `orvya-php`:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\orvya.ps1 up
```

Em Linux, macOS ou WSL:

```bash
sh scripts/orvya.sh up
```

O primeiro início cria `.env` com segredos locais aleatórios, constrói as imagens, aplica migrations e RLS, gera os dados fictícios e sobe os serviços. A primeira construção leva vários minutos.

| Endereço | Conteúdo |
| --- | --- |
| http://localhost:8088 | Aplicativo em `/app` (a raiz leva para lá), Super Admin em `/superadmin`, portal em `/portal`. O site público e a central de ajuda ficam fora deste repositório ([site externo](docs/modulos/site-externo.md)) |
| http://localhost:8088/horizon | Painel das filas (sessão de Super Admin com área Operação) |
| http://localhost:18025 | Mailpit: todos os e-mails enviados (convites, códigos, redefinições) |
| http://localhost:19001 | Console do MinIO (usuário `orvya`, senha `S3_SECRET_KEY` do `.env`) |

### Interface com recarga instantânea (HMR)

Em desenvolvimento, `docker-compose.dev.yml` (incluído pelo `COMPOSE_FILE` do `.env`) serve a interface pelo Vite com HMR e React Fast Refresh, no mesmo endereço http://localhost:8088. Ao salvar um arquivo em `frontend/`, a tela se atualiza sem recarregar a página e sem perder o estado. O serviço `web-dev` instala as dependências no primeiro início e observa os arquivos por polling, necessário em volumes do Docker Desktop no Windows. A primeira abertura de cada área é mais lenta, porque o Vite transforma os módulos sob demanda.

Para servir a interface compilada (como em produção), remova `docker-compose.dev.yml` do `COMPOSE_FILE` no `.env` e rode `rebuild`.

Na produção, `docker-compose.production-hmr.yml` liga o HMR só para a interface: o `web-dev` serve a SPA do checkout em `frontend/` e cada arquivo salvo chega na hora a todos os clientes abertos, sem build nem testes. O backend continua nas imagens da versão. O nginx interno usa `default.hmr.conf` e `security-headers.hmr.conf`, com o gzip de `gzip.hmr.conf`, e o HMR conecta por `wss://app.orvya.net/__orvya_hmr`. Para ligar, acrescente o arquivo ao `COMPOSE_FILE` do `.env` e rode `docker compose up -d`. Para voltar à interface compilada, tire o arquivo do `COMPOSE_FILE` e rode `docker compose up -d --remove-orphans`. A troca de versão pelo Super Admin mantém o que estiver no `COMPOSE_FILE`.

## Contas fictícias

Existem só no computador de quem desenvolve: o seed de demonstração roda com `DEMO_SEED=true` (padrão do `.env.example`) e nunca com `APP_ENV=production`. A senha de todas é a `DEMO_PASSWORD` do `.env`, gerada pelo `scripts/orvya.sh` no primeiro início (em branco, sai uma senha aleatória no log do serviço `setup`). **Contas de demonstração nunca existem num servidor público:** lá, deixe `DEMO_SEED=false`; mesmo com a flag ligada, o Super Admin fictício só é criado com `APP_URL` em `localhost`, e a instalação segue pendente em `/install`.

| Conta | Acesso |
| --- | --- |
| `coordenador@silva.demo` | Escritório principal, financeiro e administração |
| `autonomo@silva.demo` | Advogado com autonomia |
| `supervisionado@silva.demo` | Advogado supervisionado |
| `colaborador@silva.demo` | Colaborador |
| `coordenador@oliveira.demo` | Segundo escritório |
| `cliente@silva.demo` | Portal do cliente |
| `cliente@oliveira.demo` | Portal do segundo escritório |
| `superadmin@orvya.demo` | Administração da plataforma, só em `localhost` (também coordenador do primeiro escritório) |

Com `DEV_DATA_PROFILE=empty` no `.env`, só os catálogos globais são criados e a instalação fica pendente em `/install`; o token aparece no log do serviço `setup`.

## Comandos

| Comando (`scripts\orvya.ps1 <comando>` ou `sh scripts/orvya.sh <comando>`) | Efeito |
| --- | --- |
| `up` | Constrói e inicia todos os serviços |
| `down` | Para os serviços, preservando os dados |
| `rebuild` | Reconstrói as imagens sem cache e reinicia |
| `logs [serviço]` | Acompanha os logs |
| `status` | Mostra os serviços e a saúde de cada um |
| `shell` | Terminal no contêiner da aplicação |
| `artisan <comando>` | Executa um comando Artisan |
| `test` | Testes do backend |
| `reset` | Apaga todos os dados locais e recria o ambiente |

Comandos operacionais do Artisan: `artisan orvya:cli monitoring:verify`, `monitoring:round [tenantId] [--apply]`, `monitoring:recover-alerts <datas> [--apply]` e `install:token [--rotate]`.

## Serviços

| Serviço | Papel |
| --- | --- |
| `nginx` | SPA React do app (compilada, ou o Vite do `web-dev` em desenvolvimento), fora dos buscadores, e proxy para o PHP-FPM |
| `web-dev` | Somente em desenvolvimento: Vite com HMR e React Fast Refresh |
| `app` | PHP-FPM: API Laravel (pool comum e pool de conexões longas) |
| `horizon` | Workers das filas: principal, Atendimento, jobs longos e análise com IA (`HORIZON_PROCESSES`, `HORIZON_SUPPORT_PROCESSES`, `HORIZON_LONG_PROCESSES`, `HORIZON_AI_PROCESSES`) |
| `scheduler` | Agendamentos com execução única |
| `setup` | Migrations, RLS e seeds a cada subida |
| `postgres`, `redis`, `minio`, `mailpit` | Banco, filas e cache, arquivos S3 e e-mail de desenvolvimento |
| `engine` | Node: PDFs, DOCX, imagens e conectores judiciais |
| `realtime` | Node: tempo real (SSE de alertas) sem um processo PHP por conexão; a autorização fica no PHP |
| `court-browser` | Chromium para conectores judiciais |
| `reviewer` (perfil `review`) | Executor das revisões por IA e das operações de Git do Super Admin (`orvya:reviews-worker`) |
| `review-checks` (perfil `review`) | Verificações das revisões (`scripts/checks.sh`), com `checks-postgres`, `checks-redis`, `checks-minio`, `checks-mailpit` e `checks-engine` numa rede sem saída externa |

As revisões por IA sobem à parte: `docker compose --profile review up -d --build` (detalhes em [docs/modulos/revisoes/README.md](docs/modulos/revisoes/README.md)).

## Testes

```powershell
docker compose exec -e DB_DATABASE=orvya_test app php artisan orvya:test-db
powershell -ExecutionPolicy Bypass -File scripts\orvya.ps1 test
```

O primeiro prepara o banco `orvya_test` (o mesmo contêiner Postgres, banco separado) e o bucket `orvya-test-files` no MinIO, usado pelos testes de anexo; o comando recusa rodar sem `DB_DATABASE=orvya_test`. Os testes nunca truncam tabelas, então o banco só cresce: a partir de 256 MB (`--max-size`, em MB) o comando apaga e recria o `orvya_test` do zero antes do esquema, como o banco novo do CI, e `--recreate` força a recriação. No contêiner de verificações o banco fica num tmpfs de 1 GB, junto com o WAL; sem a recriação, chegou a 786 MB e a suíte parava com "No space left on device" (15/11/2026). Para rodar cada arquivo isolado, use `scripts/tools/run-tests.sh` dentro do contêiner.

Como o banco acumula os dados das rodadas entre uma recriação e outra, um teste não pode depender do que outro deixou:

- **Pausas entre tentativas:** `tests/TestCase.php` zera as pausas dos clientes HTTP com novas tentativas (`AsaasClient`, `EfiClient`, `EfiPixClient`); as tentativas continuam. Antes, a conciliação noturna do `EfiTelasTest` passava pelas contas de sandbox do Asaas de outros cenários e dormia 15 s em cada uma, cerca de 12 a 15 minutos por rodada e crescendo (14/11/2026).
- **Rodada interrompida:** quem inicia uma conciliação primeiro encerra a que ficou em andamento e, quando depende da correção automática, volta `billing.reconcile` ao padrão. Uma verificação cancelada no meio do teste não muda a rodada seguinte.
- **Fila no Redis:** o Redis de teste não é recriado e guarda os registros dos jobs de todas as rodadas (até 14 dias). Quem percorre os jobs não monta a lista inteira (`JobsService::counts` em lotes, `records` com limite), e o teste da contagem grava sob um prefixo próprio (`Revisao/JobsContagemTest`). Antes, a lista passava de 300 MB e o processo do PHPUnit morria no limite de memória, com "Premature end of PHP process" e sem outro erro na saída (15/11/2026).

- **Validação de contratos.** `ParidadeContratosTest.php` compara os schemas PHP com as respostas de referência de `tests/Fixtures/zod-parity`.
- **Relay de tempo real:** `node --test services/realtime/test.mjs`.
- **Frontend:** o vitest não cabe no limite de memória do `web-dev`. Rode num contêiner descartável, montando também o `infra/` (testes de nginx do `shared`):

```bash
docker run --rm --memory 3g --volumes-from orvya-php-web-dev-1 -v "$PWD/infra:/infra:ro" -w /repo/apps/web node:22-bookworm-slim node_modules/.bin/vitest run --maxWorkers=1
```

- **Portões (os mesmos do CI):** `scripts/checks.sh list` mostra os nomes: `backend-style` (Pint), `backend-static` (PHPStan), `backend-tests` (PHPUnit com Postgres e RLS, Redis e MinIO), `frontend-types`, `frontend-lint`, `frontend-tests`, `frontend-build`, `services-tests` e `e2e-types`. No contêiner isolado,

```bash
git ls-files -z --cached --others --exclude-standard | tar --null -T - -cf /tmp/repo.tar
docker compose --profile review run --rm -v /tmp/repo.tar:/tmp/repo.tar:ro review-checks bash /opt/orvya/checks-daemon.sh --once /tmp/repo.tar backend-style backend-tests
```

## Outro servidor

Defina no `.env`: `COMPOSE_FILE=docker-compose.yml:docker-compose.production.yml` (imagem compilada, o único caminho de produção), `APP_ENV=production`, `APP_DEBUG=false`, `COMPOSER_DEV=0`, `PHP_OPCACHE_VALIDATE=0`, `DEMO_SEED=false`, `APP_URL` em HTTPS, credenciais próprias e `ASAAS_SIMULATION_ENABLED=false`. Em produção não há seed de demonstração, as revisões por IA e o Git pelo painel ficam desligados (`REVIEWS_ENABLED`; o perfil `review` não sobe) e a área Operação do Super Admin só abre com a lista de IPs do painel preenchida (Configurações › Segurança; `OPERATIONS_REQUIRE_IP_ALLOWLIST`). Termine o TLS em um proxy reverso à frente do `nginx`.

O domínio oficial é **orvya.net**: o aplicativo e o Super Admin ficam em `app.orvya.net` (o `admin.orvya.net` é opcional), e a raiz de `app` abre `/app`. O site público e a central de ajuda rodam em outra hospedagem, fora deste repositório, e consomem do app só a API pública; os links do app para o site vêm de `VITE_SITE_ORIGIN` (build da imagem web) e de `SITE_URL` (backend) ([site externo](docs/modulos/site-externo.md)). O modelo do proxy HTTPS do servidor está em `infra/nginx/host-orvya.conf` (hosts do app) e `infra/nginx/host-proxy.conf` (snippet do proxy); instale o certificado antes de habilitá-los. Defina `SMTP_HOST=` para configurar o provedor real pelo painel; se a variável for omitida, o ambiente local continua usando o Mailpit.

**IP do cliente.** A aplicação usa o IP do cliente nos limites de tentativa (login, cadastro, instalação), na sessão, na auditoria e nas allowlists (Super Admin e webhooks). O `nginx` entrega ao PHP quem conectou a ele (`REMOTE_ADDR`) e o `X-Forwarded-For` recebido; o PHP só usa o cabeçalho quando quem conectou ao `nginx` está em `TRUSTED_PROXIES`, como o `trust proxy` do original:

- **Padrão** (vazio): faixas privadas e locais (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `::1/128`, `fc00::/7`, `fe80::/10`). Cobre o proxy reverso do mesmo servidor, que chega ao `nginx` pelo gateway da rede do Docker, e os serviços internos (relay de tempo real).
- **O proxy reverso precisa acrescentar ou sobrescrever o `X-Forwarded-For`** (no nginx, `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`; no Caddy e no Traefik é o padrão). Um proxy que repasse o cabeçalho do cliente sem mudança deixa o cliente escolher o IP, inclusive um isento dos limites (`RATE_LIMIT_EXEMPT_IPS`).
- **Clientes em rede privada** que cheguem ao `nginx` sem passar pelo proxy também escolhem o IP com o padrão. Se isso for possível na sua rede, restrinja `TRUSTED_PROXIES` à rede do Docker (por exemplo `172.18.0.0/16`, conferida com `docker network inspect orvya-php_internal`), que inclui o gateway e o relay.
- **Atrás de uma CDN** (Cloudflare e similares, com IP público), todos os clientes aparecem com o IP da CDN até as faixas dela entrarem em `TRUSTED_PROXIES`, junto com a rede do Docker: por exemplo `TRUSTED_PROXIES=173.245.48.0/20,103.21.244.0/22,…,172.16.0.0/12`. Use as faixas publicadas pela CDN e mantenha a lista atualizada.
- Formato: IPs ou faixas CIDR separados por vírgula. Não use `*`: no Laravel ele confia em qualquer origem, e o cliente passa a escolher o IP.

## Integrações

Nenhuma integração externa vem configurada. Asaas opera em modo simulado fora de produção; Efí, Google, WhatsApp da plataforma, provedor de CAPTCHA, conectores judiciais autenticados, Anthropic e GitHub ficam inativos até receberem credenciais pelo Super Admin ou pelo `.env`. O WhatsApp da plataforma (Meta Cloud API, variáveis `WHATSAPP_*`) atende o suporte do Orvya em Super Admin › Atendimento, configurado em Opções do atendimento › Configurar WhatsApp ([atendimento pelo WhatsApp](docs/modulos/atendimento-whatsapp.md)). O terminal SSH e o agente de operações do Super Admin foram removidos ([operação](docs/modulos/operacao.md)); a troca de versão, o nome do host e o DNS pelo painel usam agentes do servidor instalados com `sudo scripts/install-host-agents.sh` ([Super Admin](docs/modulos/superadmin.md)). O assistente de IA (Otto) foi removido: não há chat no site nem no aplicativo, e o atendimento é feito por e-mail (suporte@orvya.net) e pelo WhatsApp da plataforma, onde um assistente de IA novo, desligado por padrão, pode responder pela chave de API da Anthropic (Super Admin › Atendimento › Assistente de IA; supervisor `support` do Horizon, `HORIZON_SUPPORT_PROCESSES`). A assinatura digital de documentos (com o serviço PAdES e o Google Maps das evidências), os certificados A1 do escritório, o WhatsApp por escritório e as intimações eletrônicas individuais também foram removidos; os dados já existentes ficam preservados no esquema `arquivo_descontinuado` até o expurgo manual descrito em [docs/modulos/descontinuados.md](docs/modulos/descontinuados.md).
