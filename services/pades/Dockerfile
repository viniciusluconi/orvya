# Orvya — serviço PAdES da Assinatura digital (services/pades), portado do ODSign (apps/pades-service):
# Java 21 (Eclipse Temurin) + EU DSS 6.5 (LGPL-2.1). Montado pelo `compose build` (bin/orvya build).
# Imagens fixadas por digest, como no ODSign. Os testes do Maven rodam no build.

FROM maven:3.9-eclipse-temurin-21@sha256:99e61abcff91a9b1333463bd8451fb18495d6eba9250ac66a338b518f8278320 AS build
WORKDIR /build
COPY pom.xml .
RUN mvn -B -q dependency:go-offline -DexcludeArtifactIds=junit-jupiter || mvn -B -q dependency:resolve
COPY src ./src
RUN mvn -B -q package && mkdir -p /out/lib && cp target/pades-service.jar /out/ && cp target/lib/*.jar /out/lib/

FROM eclipse-temurin:21-jre@sha256:cff19e6215689161eb6162c11b86b0c60ddf802164f2eaf48d570f8fb79a36c5
LABEL org.opencontainers.image.title="orvya-pades" \
      org.opencontainers.image.description="Orvya - selo PAdES/CAdES e validacao da Assinatura digital (EU DSS 6.5, LGPL-2.1)" \
      org.opencontainers.image.licenses="LGPL-2.1-only"
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/* \
 && rm -f /usr/bin/pebble \
 && groupadd --system --gid 10001 pades && useradd --system --uid 10001 --gid pades --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin pades \
 && mkdir -p /data/certificate && chown 10001:10001 /data/certificate
WORKDIR /app
COPY --from=build /out/ /app/
# Raízes da ICP-Brasil e da autoridade de carimbo do tempo (`trust/manifest.json` com os SHA-256) num só
# arquivo: a validação do selo confere até elas a cadeia do certificado A1 e a do carimbo.
COPY trust/ /app/trust/
RUN cat /app/trust/*.crt > /app/trust/icp-brasil.pem
ENV PADES_PORT=8090 \
    PADES_TRUST_CERT=/app/trust/icp-brasil.pem \
    PADES_MANAGED_CERT_DIR=/data/certificate \
    JAVA_TOOL_OPTIONS="-Xmx512m -XX:+UseSerialGC"
# FS somente leitura: temporários só em /tmp (tmpfs); o certificado enviado pelo painel fica cifrado
# no volume /data/certificate.
USER 10001:10001
EXPOSE 8090
HEALTHCHECK --interval=60s --timeout=10s --start-period=30s --retries=3 \
  CMD ["java", "-Xshare:off", "-XX:TieredStopAtLevel=1", "-Xmx32m", "-cp", "/app/pades-service.jar", "net.orvya.odsign.pades.HealthCheck"]
ENTRYPOINT ["java", "-Djava.io.tmpdir=/tmp", "-Dpdfbox.fontcache=/tmp", "-Djava.awt.headless=true", "-XX:+ExitOnOutOfMemoryError", "-Dfile.encoding=UTF-8", \
  "-cp", "/app/pades-service.jar:/app/lib/*", "net.orvya.odsign.pades.Main"]
