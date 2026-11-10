package net.orvya.odsign.pades;

import com.fasterxml.jackson.core.JsonFactory;
import com.fasterxml.jackson.core.JsonGenerator;
import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonToken;
import com.fasterxml.jackson.core.StreamReadConstraints;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Serviço PAdES da Assinatura digital do Orvya, portado do ODSign (§13.9). HTTP simples (com.sun.net.httpserver) na rede interna.
 * Endpoints: POST /v1/sign, POST /v1/extend, POST /v1/validate, POST /v1/cades, GET /health.
 * Os logs nunca incluem conteúdo de documentos (somente tamanho, hash e requestId).
 */
public final class Main {
  private static final Logger LOG = LoggerFactory.getLogger("pades");
  /** 50 MB de PDF em base64 + folga para o JSON. */
  static final long MAX_BODY = 72L * 1024 * 1024;
  private static final JsonFactory JSON = JsonFactory.builder()
      .streamReadConstraints(StreamReadConstraints.builder().maxStringLength((int) MAX_BODY).build()).build();

  private volatile PadesEngine engine;
  private final ManagedCertificateStore certificateStore;
  private final int concurrency;
  private final Semaphore slots;
  private final IdempotencyCache cache = new IdempotencyCache(32, 160L * 1024 * 1024, 10 * 60_000L);
  /** Token de serviço das operações; nulo mantém o serviço aberto à rede interna, com aviso na partida. */
  private final String serviceToken = serviceToken(System.getenv());

  Main(PadesEngine engine, int concurrency) { this(engine, concurrency, null); }
  Main(PadesEngine engine, int concurrency, ManagedCertificateStore store) {
    this.engine = engine; this.concurrency = concurrency; this.slots = new Semaphore(concurrency, true); this.certificateStore = store;
  }

  public static void main(String[] args) throws Exception {
    var env = System.getenv();
    Main app;
    int port;
    if (env.containsKey("PADES_MANAGED_CERT_DIR")) {
      ManagedCertificateStore store = new ManagedCertificateStore(env);
      app = new Main(store.load(), Math.max(1, Integer.parseInt(env.getOrDefault("PADES_MAX_CONCURRENCY", "2"))), store);
      port = Integer.parseInt(env.getOrDefault("PADES_PORT", "8090"));
    } else {
      Config cfg = Config.fromEnv(env);
      app = new Main(new PadesEngine(cfg), cfg.maxConcurrency()); port = cfg.port();
    }
    HttpServer server = app.start(port);
    Runtime.getRuntime().addShutdownHook(new Thread(() -> server.stop(2)));
  }

  HttpServer start(int port) throws IOException {
    HttpServer server = HttpServer.create(new InetSocketAddress(port), 64);
    server.createContext("/", this::handle);
    server.setExecutor(Executors.newFixedThreadPool(8));
    server.start();
    LOG.info("pades-service ouvindo na porta {} (DSS {}, Java {})", port, PadesEngine.DSS_VERSION, Runtime.version());
    if (serviceToken == null) LOG.warn("PADES_SERVICE_TOKEN não definido: /v1/sign e demais operações aceitam qualquer cliente da rede interna.");
    return server;
  }

  /** PADES_SERVICE_TOKEN_FILE (Docker secrets) ou PADES_SERVICE_TOKEN; vazio equivale a ausente. */
  static String serviceToken(java.util.Map<String, String> env) {
    try {
      String file = env.get("PADES_SERVICE_TOKEN_FILE");
      String token = file != null && !file.isBlank() ? java.nio.file.Files.readString(java.nio.file.Path.of(file)) : env.get("PADES_SERVICE_TOKEN");
      return token == null || token.isBlank() ? null : token.strip();
    } catch (IOException e) {
      throw new IllegalStateException("Não foi possível ler PADES_SERVICE_TOKEN_FILE", e);
    }
  }

  /** Comparação em tempo constante. Sem token configurado, tudo passa (instalações atuais). */
  static boolean serviceAuthorized(String expected, String provided) {
    if (expected == null) return true;
    return provided != null && java.security.MessageDigest.isEqual(expected.getBytes(StandardCharsets.UTF_8), provided.getBytes(StandardCharsets.UTF_8));
  }

  private void handle(HttpExchange ex) throws IOException {
    long t0 = System.nanoTime();
    String path = ex.getRequestURI().getPath();
    String method = ex.getRequestMethod();
    int status = 500;
    String requestId = null;
    try {
      if (method.equals("GET") && (path.equals("/health") || path.equals("/healthz"))) {
        status = 200; send(ex, 200, health());
        return;
      }
      if (!method.equals("POST")) throw new ApiException(path.startsWith("/v1/") ? 405 : 404, "NOT_FOUND", "Rota não encontrada.");
      if (path.equals("/v1/certificate")) {
        if (certificateStore == null) throw new ApiException(503, "CERTIFICATE_MANAGEMENT_UNAVAILABLE", "Gestão do certificado pelo painel não configurada.");
        if (!certificateStore.authorized(ex.getRequestHeaders().getFirst("X-Pades-Admin-Token")))
          throw new ApiException(403, "FORBIDDEN", "Acesso não autorizado.");
        Request req = parse(ex.getRequestBody());
        if (!slots.tryAcquire(concurrency, 90, TimeUnit.SECONDS)) throw new ApiException(503, "BUSY", "Serviço ocupado; tente novamente.");
        try {
          PadesEngine replacement = certificateStore.install(req.pfx, req.password);
          PadesEngine previous = engine; engine = replacement;
          if (previous != null) previous.close();
          status = 200; send(ex, 200, health());
        } finally {
          if (req.pfx != null) java.util.Arrays.fill(req.pfx, (byte) 0);
          slots.release(concurrency);
        }
        return;
      }
      String op = switch (path) { case "/v1/sign" -> "sign"; case "/v1/extend" -> "extend"; case "/v1/validate" -> "validate"; case "/v1/cades" -> "cades"; case "/v1/timestamp" -> "timestamp"; default -> null; };
      if (op == null) throw new ApiException(404, "NOT_FOUND", "Rota não encontrada.");
      if (!serviceAuthorized(serviceToken, ex.getRequestHeaders().getFirst("X-Pades-Service-Token")))
        throw new ApiException(403, "FORBIDDEN", "Acesso não autorizado.");
      Request req = parse(ex.getRequestBody());
      requestId = req.requestId;
      byte[] input = switch (op) { case "cades" -> req.content; case "timestamp" -> req.digest; default -> req.pdf; };
      if (input == null) throw new ApiException(422, "VALIDATION_FAILED", switch (op) { case "cades" -> "Informe contentBase64."; case "timestamp" -> "Informe sha256."; default -> "Informe pdfBase64."; });
      String inputHash = PadesEngine.sha256(input) + ":" + (req.level == null ? "" : req.level);
      String cacheKey = requestId == null ? null : op + ":" + requestId;
      if (cacheKey != null && !op.equals("validate")) {
        IdempotencyCache.Entry hit = cache.get(cacheKey);
        if (hit != null) {
          if (!hit.inputHash().equals(inputHash)) throw new ApiException(409, "IDEMPOTENCY_KEY_REUSED", "requestId já usado com outro conteúdo.");
          status = 200; send(ex, 200, hit.body());
          return;
        }
      }
      if (!slots.tryAcquire(90, TimeUnit.SECONDS)) throw new ApiException(503, "BUSY", "Serviço ocupado; tente novamente.");
      byte[] body;
      try {
        PadesEngine engine = this.engine;
        if (engine == null) throw new ApiException(503, "CERTIFICATE_NOT_CONFIGURED", "Envie o certificado do selo pelo painel de integrações.");
        body = switch (op) {
          case "sign" -> signResponse(requestId, engine.sign(input, req.level));
          case "extend" -> signResponse(requestId, engine.extend(input, req.level == null ? "B-LT" : req.level));
          case "cades" -> cadesResponse(requestId, engine.cades(input));
          case "timestamp" -> timestampResponse(requestId, engine.timestamp(input));
          default -> validateResponse(engine.validate(input));
        };
      } finally { slots.release(); }
      if (cacheKey != null && !op.equals("validate")) cache.put(cacheKey, inputHash, body);
      status = 200; send(ex, 200, body);
    } catch (ApiException e) {
      status = e.status; sendError(ex, e.status, e.code, e.getMessage());
    } catch (eu.europa.esig.dss.model.DSSException e) {
      boolean tsa = TsaUnavailableException.causedBy(e);
      status = tsa ? 503 : 422;
      LOG.warn("erro DSS em {} requestId={}: {}", path, requestId, e.getClass().getSimpleName());
      sendError(ex, status, tsa ? "TSA_UNAVAILABLE" : "PADES_ERROR", tsa ? "Falha ao obter carimbo do tempo." : "Não foi possível processar o PDF.");
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      status = 503; sendError(ex, 503, "BUSY", "Serviço ocupado; tente novamente.");
    } catch (Exception e) {
      LOG.error("erro interno em {} requestId={}: {}", path, requestId, e.toString());
      status = 500; sendError(ex, 500, "INTERNAL", "Erro interno no serviço de assinatura.");
    } finally {
      LOG.info("{} {} {} {}ms requestId={}", method, path, status, (System.nanoTime() - t0) / 1_000_000, requestId);
      ex.close();
    }
  }

  // ───────────────────────── JSON ─────────────────────────

  static final class Request { String requestId; byte[] pdf; byte[] content; byte[] digest; String level; byte[] pfx; String password; }

  private static Request parse(InputStream raw) throws IOException {
    Request r = new Request();
    try (JsonParser p = JSON.createParser(new Limited(raw, MAX_BODY))) {
      if (p.nextToken() != JsonToken.START_OBJECT) throw new ApiException(400, "BAD_REQUEST", "Corpo JSON inválido.");
      while (p.nextToken() == JsonToken.FIELD_NAME) {
        String f = p.currentName();
        JsonToken v = p.nextToken();
        if (v == JsonToken.VALUE_NULL) continue;
        switch (f) {
          case "requestId" -> r.requestId = p.getValueAsString();
          case "level" -> r.level = p.getValueAsString();
          case "pfxBase64" -> r.pfx = p.getBinaryValue();
          case "password" -> r.password = p.getValueAsString();
          case "pdfBase64" -> r.pdf = p.getBinaryValue();
          case "contentBase64" -> r.content = p.getBinaryValue();
          case "sha256" -> {
            String hex = p.getValueAsString();
            if (hex == null || !hex.matches("[0-9a-fA-F]{64}")) throw new ApiException(422, "VALIDATION_FAILED", "sha256 inválido.");
            r.digest = java.util.HexFormat.of().parseHex(hex);
          }
          default -> p.skipChildren();
        }
      }
    } catch (ApiException e) {
      throw e;
    } catch (TooLarge e) {
      throw new ApiException(413, "FILE_TOO_LARGE", "Requisição acima do limite (PDF até 50 MB).");
    } catch (IOException | IllegalArgumentException e) {
      throw new ApiException(400, "BAD_REQUEST", "Corpo JSON inválido.");
    }
    if (r.requestId != null && r.requestId.length() > 200) throw new ApiException(422, "VALIDATION_FAILED", "requestId muito longo.");
    return r;
  }

  private byte[] health() throws IOException {
    PadesEngine engine = this.engine;
    ByteArrayOutputStream bos = new ByteArrayOutputStream();
    try (JsonGenerator g = JSON.createGenerator(bos)) {
      g.writeStartObject();
      g.writeStringField("status", engine == null ? "awaiting_certificate" : "ok");
      g.writeBooleanField("certificateReady", engine != null);
      g.writeStringField("certificateSubject", engine == null ? "" : engine.certificateSubject());
      g.writeStringField("certificateNotAfter", engine == null ? "" : engine.certificateNotAfter().toString());
      g.writeBooleanField("certificateIsTest", engine == null ? certificateStore.isTest() : engine.certificateIsTest());
      g.writeStringField("signerName", engine == null ? "" : engine.signerName());
      g.writeBooleanField("tsa", engine == null ? certificateStore.hasTsa() : engine.hasTsa());
      g.writeStringField("dssVersion", PadesEngine.DSS_VERSION);
      g.writeStringField("javaVersion", Runtime.version().toString());
      g.writeEndObject();
    }
    return bos.toByteArray();
  }

  private static byte[] signResponse(String requestId, PadesEngine.SignResult r) throws IOException {
    ByteArrayOutputStream bos = new ByteArrayOutputStream(r.pdf().length * 4 / 3 + 1024);
    try (JsonGenerator g = JSON.createGenerator(bos)) {
      g.writeStartObject();
      if (requestId != null) g.writeStringField("requestId", requestId);
      g.writeStringField("sha256", r.sha256());
      g.writeNumberField("sizeBytes", r.pdf().length);
      writeInstant(g, "signingTime", r.signingTime());
      writeInstant(g, "timestampTime", r.timestampTime());
      g.writeStringField("certificateSubject", r.certificateSubject());
      g.writeStringField("level", r.level());
      g.writeStringField("requestedLevel", r.requestedLevel());
      g.writeBooleanField("degraded", r.degraded());
      if (r.degradedReason() != null) g.writeStringField("degradedReason", r.degradedReason());
      g.writeStringField("reason", PadesEngine.REASON);
      g.writeFieldName("pdfBase64");
      g.writeBinary(r.pdf());
      g.writeEndObject();
    }
    return bos.toByteArray();
  }

  private static byte[] cadesResponse(String requestId, PadesEngine.CadesResult r) throws IOException {
    ByteArrayOutputStream bos = new ByteArrayOutputStream();
    try (JsonGenerator g = JSON.createGenerator(bos)) {
      g.writeStartObject();
      if (requestId != null) g.writeStringField("requestId", requestId);
      g.writeStringField("contentSha256", r.contentSha256());
      writeInstant(g, "signingTime", r.signingTime());
      g.writeStringField("certificateSubject", r.certificateSubject());
      g.writeStringField("level", r.level());
      g.writeFieldName("p7sBase64");
      g.writeBinary(r.p7s());
      g.writeEndObject();
    }
    return bos.toByteArray();
  }

  private static byte[] validateResponse(PadesEngine.ValidationResult r) throws IOException {
    ByteArrayOutputStream bos = new ByteArrayOutputStream();
    try (JsonGenerator g = JSON.createGenerator(bos)) {
      g.writeStartObject();
      g.writeStringField("indication", r.indication());
      if (r.subIndication() != null) g.writeStringField("subIndication", r.subIndication());
      g.writeStringField("sha256", r.sha256());
      g.writeArrayFieldStart("signatures");
      for (PadesEngine.SignatureInfo s : r.signatures()) {
        g.writeStartObject();
        g.writeStringField("id", s.id());
        g.writeStringField("signerSubject", s.signerSubject());
        if (s.signerName() != null) g.writeStringField("signerName", s.signerName());
        writeInstant(g, "signingTime", s.signingTime());
        writeInstant(g, "timestamp", s.timestamp());
        g.writeStringField("level", s.level());
        g.writeBooleanField("coversWholeDocument", s.coversWholeDocument());
        g.writeBooleanField("chainTrusted", s.chainTrusted());
        g.writeBooleanField("revocationChecked", s.revocationChecked());
        g.writeStringField("indication", s.indication());
        if (s.subIndication() != null) g.writeStringField("subIndication", s.subIndication());
        if (s.reason() != null) g.writeStringField("reason", s.reason());
        if (s.filter() != null) g.writeStringField("filter", s.filter());
        if (s.subFilter() != null) g.writeStringField("subFilter", s.subFilter());
        g.writeEndObject();
      }
      g.writeEndArray();
      g.writeArrayFieldStart("errors");
      for (String e : r.errors()) g.writeString(e);
      g.writeEndArray();
      if (r.reportXml() != null) g.writeStringField("reportXml", r.reportXml());
      g.writeEndObject();
    }
    return bos.toByteArray();
  }

  private static byte[] timestampResponse(String requestId, PadesEngine.TimestampResult r) throws IOException {
    ByteArrayOutputStream bos = new ByteArrayOutputStream();
    try (JsonGenerator g = JSON.createGenerator(bos)) {
      g.writeStartObject();
      if (requestId != null) g.writeStringField("requestId", requestId);
      writeInstant(g, "genTime", r.genTime());
      g.writeFieldName("tokenBase64");
      g.writeBinary(r.token());
      g.writeEndObject();
    }
    return bos.toByteArray();
  }

  private static void writeInstant(JsonGenerator g, String f, Instant i) throws IOException { if (i != null) g.writeStringField(f, i.toString()); }

  private static void send(HttpExchange ex, int status, byte[] body) throws IOException {
    ex.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
    ex.getResponseHeaders().set("Cache-Control", "no-store");
    ex.sendResponseHeaders(status, body.length);
    try (OutputStream os = ex.getResponseBody()) { os.write(body); }
  }

  private static void sendError(HttpExchange ex, int status, String code, String message) throws IOException {
    // Drena o corpo restante para não quebrar a conexão keep-alive do cliente.
    try { ex.getRequestBody().transferTo(OutputStream.nullOutputStream()); } catch (IOException ignored) { /* ignora */ }
    ByteArrayOutputStream bos = new ByteArrayOutputStream();
    try (JsonGenerator g = JSON.createGenerator(bos)) {
      g.writeStartObject(); g.writeObjectFieldStart("error"); g.writeStringField("code", code); g.writeStringField("message", message); g.writeEndObject(); g.writeEndObject();
    }
    send(ex, status, bos.toByteArray());
  }

  static final class TooLarge extends IOException { TooLarge() { super("corpo acima do limite"); } }

  /** InputStream com limite de bytes. */
  static final class Limited extends FilterInputStream {
    private long left;
    Limited(InputStream in, long max) { super(in); this.left = max; }
    @Override public int read() throws IOException { if (left <= 0) throw new TooLarge(); int b = super.read(); if (b >= 0) left--; return b; }
    @Override public int read(byte[] b, int off, int len) throws IOException {
      if (left <= 0) { int probe = super.read(); if (probe < 0) return -1; throw new TooLarge(); }
      int n = super.read(b, off, (int) Math.min(len, left));
      if (n > 0) left -= n;
      return n;
    }
  }

  static String utf8(byte[] b) { return new String(b, StandardCharsets.UTF_8); }
}
