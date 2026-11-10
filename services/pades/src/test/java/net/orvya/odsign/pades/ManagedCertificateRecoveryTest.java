package net.orvya.odsign.pades;

import static org.junit.jupiter.api.Assertions.*;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.URI;
import java.net.http.*;
import java.nio.file.*;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** Real child JVM, synthetic CA/PFX, loopback TSA and a private custody directory. */
class ManagedCertificateRecoveryTest {
  @TempDir Path dir;
  private final ObjectMapper json = new ObjectMapper();
  private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();
  private final String token = "opr-synthetic-management-key-only-for-this-test-123456789";

  @Test void recoversAcknowledgedCustodyAfterProcessDiesDuringTimestampAndFromBackup() throws Exception {
    PadesEngineTest.dir = dir;
    PadesEngineTest.setup();
    Map<String, String> env = new HashMap<>(PadesEngineTest.testEnv);
    byte[] pfx = Files.readAllBytes(Path.of(env.remove("PADES_P12_PATH")));
    env.remove("PADES_P12_PASSWORD");
    env.put("PADES_MANAGED_CERT_DIR", dir.resolve("custody").toString());
    env.put("PADES_ADMIN_TOKEN", token);
    env.put("PADES_MAX_CONCURRENCY", "1");
    CountDownLatch timestampReceived = new CountDownLatch(1);
    CountDownLatch releaseTimestamp = new CountDownLatch(1);
    HttpServer tsa = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    tsa.createContext("/tsa", exchange -> {
      timestampReceived.countDown();
      try {
        releaseTimestamp.await(30, TimeUnit.SECONDS);
        exchange.sendResponseHeaders(503, -1);
      } catch (InterruptedException interrupted) {
        Thread.currentThread().interrupt();
      } finally { exchange.close(); }
    });
    tsa.start();
    env.put("TSA_URL", "http://127.0.0.1:" + tsa.getAddress().getPort() + "/tsa");
    Process child = null;
    try {
      int port = freePort();
      child = launch(env, port, "initial");
      JsonNode empty = awaitHealth(child, port);
      assertFalse(empty.path("certificateReady").asBoolean());
      String install = json.writeValueAsString(Map.of("pfxBase64", Base64.getEncoder().encodeToString(pfx), "password", "senha-teste"));
      var installed = http.send(request(port, "/v1/certificate", install).header("X-Pades-Admin-Token", token).build(), HttpResponse.BodyHandlers.ofString());
      assertEquals(200, installed.statusCode());
      JsonNode ready = json.readTree(installed.body());
      assertTrue(ready.path("certificateReady").asBoolean());
      assertTrue(ready.path("tsa").asBoolean()); // Configured, not evidence that the TSA is reachable.
      byte[] durable = Files.readAllBytes(dir.resolve("custody/active.enc"));
      byte[] pdf = PadesEngineTest.pdf();
      String delayed = json.writeValueAsString(Map.of("pdfBase64", Base64.getEncoder().encodeToString(pdf), "level", "B-T", "requestId", "synthetic-crash-in-flight"));
      var inFlight = http.sendAsync(request(port, "/v1/sign", delayed).build(), HttpResponse.BodyHandlers.ofString());
      assertTrue(timestampReceived.await(20, TimeUnit.SECONDS), "Real signing request must reach the loopback TSA before the crash");
      child.destroyForcibly();
      assertTrue(child.waitFor(10, TimeUnit.SECONDS));
      assertThrows(ExecutionException.class, () -> inFlight.get(10, TimeUnit.SECONDS));
      releaseTimestamp.countDown();
      assertArrayEquals(durable, Files.readAllBytes(dir.resolve("custody/active.enc")));

      port = freePort();
      child = launch(env, port, "restarted");
      JsonNode restored = awaitHealth(child, port);
      assertTrue(restored.path("certificateReady").asBoolean());
      assertEquals(ready.path("certificateSubject"), restored.path("certificateSubject"));
      assertValidSignature(port, pdf);
      // A configured but failing TSA must be an explicit failure, never a successful seal.
      var unavailable = http.send(request(port, "/v1/sign", delayed).build(), HttpResponse.BodyHandlers.ofString());
      assertEquals(503, unavailable.statusCode());
      assertEquals("TSA_UNAVAILABLE", json.readTree(unavailable.body()).path("error").path("code").asText());
      var invalid = http.send(request(port, "/v1/sign", json.writeValueAsString(Map.of("pdfBase64", Base64.getEncoder().encodeToString("invalid-pdf".getBytes(java.nio.charset.StandardCharsets.UTF_8)), "level", "B-T"))).build(), HttpResponse.BodyHandlers.ofString());
      assertEquals(422, invalid.statusCode());
      child.destroyForcibly();
      assertTrue(child.waitFor(10, TimeUnit.SECONDS));

      Path backup = Files.createDirectory(dir.resolve("restored-backup"));
      Files.copy(dir.resolve("custody/active.enc"), backup.resolve("active.enc"));
      env.put("PADES_MANAGED_CERT_DIR", backup.toString());
      port = freePort();
      child = launch(env, port, "backup");
      assertTrue(awaitHealth(child, port).path("certificateReady").asBoolean());
      assertValidSignature(port, pdf);
      child.destroyForcibly();
      assertTrue(child.waitFor(10, TimeUnit.SECONDS));

      env.put("PADES_ADMIN_TOKEN", "different-synthetic-key-must-not-open-this-backup-123456789");
      child = launch(env, freePort(), "wrong-key");
      assertTrue(child.waitFor(10, TimeUnit.SECONDS), "Wrong custody key must fail startup");
      assertNotEquals(0, child.exitValue());
      assertArrayEquals(durable, Files.readAllBytes(backup.resolve("active.enc")));
    } finally {
      releaseTimestamp.countDown();
      tsa.stop(0);
      if (child != null && child.isAlive()) {
        child.destroyForcibly();
        child.waitFor(10, TimeUnit.SECONDS);
      }
    }
  }

  private Process launch(Map<String, String> env, int port, String logName) throws Exception {
    String classpath = System.getProperty("surefire.test.class.path", System.getProperty("java.class.path"));
    ProcessBuilder builder = new ProcessBuilder(Path.of(System.getProperty("java.home"), "bin", "java").toString(), "-Xmx256m", "-cp", classpath, Main.class.getName());
    // Parent environment may contain a deployed identity; the child gets only this fixture.
    builder.environment().keySet().removeIf(key -> key.startsWith("PADES_") || key.startsWith("TSA_"));
    builder.environment().putAll(env);
    builder.environment().put("PADES_PORT", Integer.toString(port));
    return builder.redirectErrorStream(true).redirectOutput(dir.resolve(logName + ".log").toFile()).start();
  }

  private JsonNode awaitHealth(Process process, int port) throws Exception {
    long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
    while (process.isAlive() && System.nanoTime() < end) {
      try {
        var result = http.send(HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/health")).timeout(Duration.ofSeconds(1)).GET().build(), HttpResponse.BodyHandlers.ofString());
        if (result.statusCode() == 200) return json.readTree(result.body());
      } catch (java.io.IOException ignored) { /* child may still be starting */ }
      Thread.sleep(50);
    }
    throw new AssertionError("Synthetic PAdES process did not become available");
  }

  private void assertValidSignature(int port, byte[] pdf) throws Exception {
    String input = json.writeValueAsString(Map.of("pdfBase64", Base64.getEncoder().encodeToString(pdf), "level", "B-B", "requestId", "synthetic-after-crash"));
    var signed = http.send(request(port, "/v1/sign", input).build(), HttpResponse.BodyHandlers.ofString());
    assertEquals(200, signed.statusCode());
    JsonNode seal = json.readTree(signed.body());
    assertEquals("B-B", seal.path("level").asText());
    var validation = http.send(request(port, "/v1/validate", json.writeValueAsString(Map.of("pdfBase64", seal.path("pdfBase64").asText()))).build(), HttpResponse.BodyHandlers.ofString());
    assertEquals(200, validation.statusCode());
    assertEquals("TOTAL_PASSED", json.readTree(validation.body()).path("indication").asText());
  }

  private HttpRequest.Builder request(int port, String path, String body) {
    return HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path)).timeout(Duration.ofSeconds(30)).header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(body));
  }

  private int freePort() throws Exception {
    try (ServerSocket socket = new ServerSocket(0, 1, java.net.InetAddress.getLoopbackAddress())) { return socket.getLocalPort(); }
  }
}
