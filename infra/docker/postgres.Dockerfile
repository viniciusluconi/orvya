# Postgres do Orvya com a extensão pgvector, usada pela base de conhecimento do Captain para guardar e
# comparar os embeddings dos trechos de documento (coluna `vector`, índice HNSW com distância de cosseno).
#
# A imagem oficial do pgvector é Debian; a do Orvya é Alpine. Trocar de musl para glibc mudaria o
# collation do cluster e exigiria REINDEX de todos os índices de texto, então pgvector é compilado aqui
# sobre a mesma imagem Alpine que já está em uso: nada muda para as instalações existentes.
# Contexto de build: raiz de orvya-php/.
FROM postgres:16-alpine@sha256:f2f98726820d0342055351c6e9d36e705f5bfffb3dd53ff556325114b08afb6d

# pgvector 1.0.0 (compatível com Postgres 15+). `OPTFLAGS=""` é o recomendado fora de x86-64 com AVX e
# `with_llvm=no` dispensa o clang da versão exata do LLVM com que esta imagem compilou o Postgres: o
# bitcode só serve para o JIT inlinear as funções, e a extensão funciona igual sem ele.
ARG PGVECTOR_VERSION=1.0.0
ARG PGVECTOR_SHA256=4c51677b5620bce4544f06b34e354805ce05662be58927ae6119ce54c4d15952

RUN set -eux; \
    apk add --no-cache --virtual .pgvector-build build-base curl; \
    curl -fsSL -o /tmp/pgvector.tar.gz "https://github.com/pgvector/pgvector/archive/refs/tags/v${PGVECTOR_VERSION}.tar.gz"; \
    echo "${PGVECTOR_SHA256}  /tmp/pgvector.tar.gz" | sha256sum -c -; \
    mkdir -p /tmp/pgvector; \
    tar -xzf /tmp/pgvector.tar.gz -C /tmp/pgvector --strip-components=1; \
    cd /tmp/pgvector; \
    make OPTFLAGS="" with_llvm=no; \
    make OPTFLAGS="" with_llvm=no install; \
    cd /; \
    rm -rf /tmp/pgvector /tmp/pgvector.tar.gz; \
    apk del --no-network .pgvector-build; \
    test -f "$(pg_config --pkglibdir)/vector.so"
