# Backend Laravel do Orvya: a mesma imagem atende PHP-FPM, Horizon, Scheduler e comandos de preparação.
# Contexto de build: raiz de orvya-php/.
FROM php:8.4-fpm-bookworm AS php-base

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl gnupg unzip git tini procps \
      libpq-dev libicu-dev libzip-dev libpng-dev libjpeg62-turbo-dev libfreetype6-dev libwebp-dev libonig-dev \
 && docker-php-ext-configure gd --with-freetype --with-jpeg --with-webp \
 && docker-php-ext-install -j"$(nproc)" pdo_pgsql pgsql bcmath intl zip gd pcntl exif opcache sockets \
 && pecl install redis-6.3.0 \
 && docker-php-ext-enable redis \
 && install -d /usr/share/postgresql-common/pgdg \
 && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc \
 && printf '%s\n' 'deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main' > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends postgresql-client-18 \
 && rm -rf /var/lib/apt/lists/* /tmp/pear

COPY --from=composer:2 /usr/bin/composer /usr/local/bin/composer
COPY infra/php/php.ini /usr/local/etc/php/conf.d/zz-orvya.ini
COPY infra/php/www.conf /usr/local/etc/php-fpm.d/www.conf
COPY infra/php/sse.conf /usr/local/etc/php-fpm.d/sse.conf
RUN rm -f /usr/local/etc/php-fpm.d/zz-docker.conf
COPY infra/php/zz-global.conf /usr/local/etc/php-fpm.d/zz-global.conf

FROM php-base AS runtime
ENV COMPOSER_ALLOW_SUPERUSER=1
WORKDIR /var/www/html
# 1 instala as dependências de desenvolvimento (PHPUnit, Pint, Larastan); use 0 fora do ambiente local.
ARG COMPOSER_DEV=1
COPY backend/composer.json backend/composer.lock* ./
RUN if [ "$COMPOSER_DEV" = "1" ]; then composer install --no-interaction --no-scripts --no-autoloader --prefer-dist; \
    else composer install --no-interaction --no-scripts --no-autoloader --prefer-dist --no-dev; fi
COPY backend/ ./
COPY CHANGELOG.md ./resources/orvya/changelog.md
RUN composer dump-autoload --optimize --no-scripts \
 && php artisan package:discover --ansi \
 && mkdir -p storage/framework/cache storage/framework/sessions storage/framework/views storage/logs bootstrap/cache \
 && chown -R www-data:www-data storage bootstrap/cache
COPY infra/php/entrypoint.sh /usr/local/bin/orvya-entrypoint
RUN chmod 755 /usr/local/bin/orvya-entrypoint
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/orvya-entrypoint"]
CMD ["php-fpm", "--nodaemonize"]

# ---------------------------------------------------------------- revisões por IA (perfil "review" do Compose)
# Executor de revisões: o código da própria imagem (nunca o do repositório revisado), git, o Claude Code e o Codex CLI.
# Atende a fila de revisões e de operações de Git; o repositório fica montado em /workspace.
FROM runtime AS reviewer
ARG INSTALL_CLAUDE_CODE=1
ARG CLAUDE_CODE_VERSION=stable
RUN if [ "$INSTALL_CLAUDE_CODE" = "1" ]; then \
      curl -fsSL https://claude.ai/install.sh -o /tmp/install-claude.sh \
      && bash /tmp/install-claude.sh "$CLAUDE_CODE_VERSION" \
      && install -m 0755 "$(readlink -f /root/.local/bin/claude)" /usr/local/bin/claude \
      && rm -rf /tmp/install-claude.sh /root/.local/share/claude /root/.local/bin/claude \
      && claude --version; \
    fi
# Codex CLI (assinatura do ChatGPT pelo código de dispositivo): o binário oficial da versão fixada, das releases do
# openai/codex no GitHub (um arquivo por arquitetura, com o binário de nome da plataforma dentro).
ARG INSTALL_CODEX=1
ARG CODEX_VERSION=0.171.0
RUN if [ "$INSTALL_CODEX" = "1" ]; then \
      case "$(uname -m)" in x86_64|amd64) arch=x86_64 ;; aarch64|arm64) arch=aarch64 ;; *) echo "Arquitetura sem Codex CLI: $(uname -m)"; exit 1 ;; esac \
      && mkdir -p /tmp/codex \
      && curl -fsSL "https://github.com/openai/codex/releases/download/rust-v${CODEX_VERSION}/codex-${arch}-unknown-linux-musl.tar.gz" -o /tmp/codex/codex.tar.gz \
      && tar -xzf /tmp/codex/codex.tar.gz -C /tmp/codex \
      && install -m 0755 "/tmp/codex/codex-${arch}-unknown-linux-musl" /usr/local/bin/codex \
      && rm -rf /tmp/codex \
      && codex --version; \
    fi
ENV DISABLE_AUTOUPDATER=1 \
    REVIEW_WORKSPACE=/workspace \
    REVIEW_CHECKS_DIR=/var/lib/orvya/review-checks \
    REVIEW_STATE_DIR=/var/lib/orvya/review-state
RUN mkdir -p /var/lib/orvya/review-checks /var/lib/orvya/review-state && chmod 0700 /var/lib/orvya/review-state
CMD ["php", "artisan", "orvya:reviews-worker"]

# Verificações das revisões: PHP e Node com as dependências travadas do repositório instaladas aqui (somente leitura
# para o usuário que roda os testes), sem segredos da aplicação e sem o repositório montado. Cada pedido traz a cópia
# dos arquivos permitidos; o daemon a extrai em /work e roda scripts/checks.sh como o usuário "checker".
FROM node:22-bookworm-slim@sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da AS node-dist

FROM php-base AS checks
COPY --from=node-dist /usr/local/bin/node /usr/local/bin/node
COPY --from=node-dist /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
 && npm install -g pnpm@9.15.0 --no-audit --no-fund \
 && sed -i 's/^Components: main$/Components: main contrib/' /etc/apt/sources.list.d/debian.sources \
 && echo 'ttf-mscorefonts-installer msttcorefonts/accepted-mscorefonts-eula select true' | debconf-set-selections \
 && apt-get update && apt-get install -y --no-install-recommends openssl ttf-mscorefonts-installer \
 && test -r /usr/share/fonts/truetype/msttcorefonts/Arial.ttf && rm -rf /var/lib/apt/lists/* \
 && useradd --uid 1500 --create-home --shell /usr/sbin/nologin checker
ENV COMPOSER_ALLOW_SUPERUSER=1 PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 NPM_CONFIG_UPDATE_NOTIFIER=false
WORKDIR /work
COPY backend/composer.json backend/composer.lock /work/backend/
RUN cd /work/backend && composer install --no-interaction --no-scripts --no-autoloader --prefer-dist \
 && composer dump-autoload --no-scripts
COPY frontend/package.json frontend/pnpm-lock.yaml frontend/pnpm-workspace.yaml /work/frontend/
COPY frontend/apps/web/package.json /work/frontend/apps/web/
COPY frontend/packages/ui/package.json /work/frontend/packages/ui/
COPY frontend/packages/shared/package.json /work/frontend/packages/shared/
COPY frontend/packages/tokens/package.json /work/frontend/packages/tokens/
RUN cd /work/frontend && pnpm install --frozen-lockfile
COPY services/engine/package.json services/engine/package-lock.json /work/services/engine/
COPY services/engine/prisma /work/services/engine/prisma
RUN cd /work/services/engine && npm ci --no-audit --no-fund && npx prisma generate
COPY services/court-browser/package.json services/court-browser/package-lock.json /work/services/court-browser/
RUN cd /work/services/court-browser && npm ci --no-audit --no-fund
# tests/e2e não tem trava própria: versões fixas para o typecheck (sem navegadores). O playwright-core vai fixo
# porque o npm resolveria a dependência do @axe-core/playwright com a versão mais nova, de tipos incompatíveis.
RUN mkdir -p /work/tests/e2e && cd /work/tests/e2e && npm init -y >/dev/null \
 && npm install --no-audit --no-fund --no-package-lock @playwright/test@1.49.1 playwright-core@1.49.1 @axe-core/playwright@4.10.1 @types/node@20.19.43 typescript@5.6.3
# Travas usadas nesta construção: a verificação recusa rodar se o repositório tiver outras.
COPY backend/composer.lock /opt/orvya/locks/backend/composer.lock
COPY frontend/pnpm-lock.yaml /opt/orvya/locks/frontend/pnpm-lock.yaml
COPY services/engine/package-lock.json /opt/orvya/locks/services/engine/package-lock.json
COPY services/court-browser/package-lock.json /opt/orvya/locks/services/court-browser/package-lock.json
COPY scripts/checks.sh /opt/orvya/checks.sh
COPY infra/review/checks-daemon.sh /opt/orvya/checks-daemon.sh
# Só as dependências ficam em /work (de root, sem escrita para o checker). As pastas que as contêm são de root com
# sticky bit: o checker cria e apaga os próprios arquivos, mas não remove nem troca as dependências.
RUN find /work -mindepth 1 \( -path /work/backend/vendor -o -name node_modules \) -prune -o -type f -print0 | xargs -0 rm -f \
 && for d in /work/frontend/apps/web /work/frontend/packages/shared /work/frontend/packages/ui /work/services/engine; do \
      if [ -d "$d/node_modules" ]; then ln -sfn /tmp/checker/cache "$d/node_modules/.vite"; ln -sfn /tmp/checker/cache "$d/node_modules/.cache"; fi; done \
 && find /work -type d \( -path /work/backend/vendor -o -name node_modules \) -prune -o -type d -exec chmod 1777 {} + \
 && chmod -R a+rX,go-w /work/backend/vendor /opt/orvya \
 && find /work -type d -name node_modules -prune -exec chmod -R a+rX,go-w {} + \
 && chmod 0555 /opt/orvya/checks.sh /opt/orvya/checks-daemon.sh
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD find /var/lib/orvya/review-checks/daemon.json -mmin -2 | grep -q . || exit 1
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["bash", "/opt/orvya/checks-daemon.sh"]
