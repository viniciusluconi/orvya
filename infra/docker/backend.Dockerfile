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
RUN composer dump-autoload --optimize --no-scripts \
 && php artisan package:discover --ansi \
 && mkdir -p storage/framework/cache storage/framework/sessions storage/framework/views storage/logs bootstrap/cache \
 && chown -R www-data:www-data storage bootstrap/cache
COPY infra/php/entrypoint.sh /usr/local/bin/orvya-entrypoint
RUN chmod 755 /usr/local/bin/orvya-entrypoint
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/orvya-entrypoint"]
CMD ["php-fpm", "--nodaemonize"]
