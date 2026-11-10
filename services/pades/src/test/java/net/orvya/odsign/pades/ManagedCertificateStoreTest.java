package net.orvya.odsign.pades;

import static org.junit.jupiter.api.Assertions.*;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.net.URI;
import java.net.http.*;
import java.security.*;
import java.security.cert.X509Certificate;
import java.io.ByteArrayOutputStream;
import java.math.BigInteger;
import org.bouncycastle.asn1.x500.X500Name;
import org.bouncycastle.asn1.x509.BasicConstraints;
import org.bouncycastle.asn1.x509.Extension;
import org.bouncycastle.asn1.x509.KeyUsage;
import org.bouncycastle.cert.jcajce.JcaX509CertificateConverter;
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder;
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder;
import java.util.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class ManagedCertificateStoreTest {
  @TempDir Path dir;
  Map<String, String> env;
  byte[] pfx;
  final String authorization = "token-exclusivo-sintetico-de-teste-64-caracteres-para-gestao";

  @BeforeEach void setup() throws Exception {
    PadesEngineTest.dir = dir;
    PadesEngineTest.setup();
    env = new HashMap<>(PadesEngineTest.testEnv);
    pfx = Files.readAllBytes(Path.of(env.remove("PADES_P12_PATH")));
    env.remove("PADES_P12_PASSWORD");
    env.put("PADES_MANAGED_CERT_DIR", dir.resolve("custody").toString());
    env.put("PADES_ADMIN_TOKEN", authorization);
  }

  @Test void installsPersistsEncryptedAndLoadsAfterRestart() throws Exception {
    ManagedCertificateStore store = new ManagedCertificateStore(env);
    assertNull(store.load());
    PadesEngine installed = store.install(pfx, "senha-teste");
    assertEquals("TOTAL_PASSED", installed.validate(installed.sign(PadesEngineTest.pdf(), "B-B").pdf()).indication());
    byte[] encrypted = Files.readAllBytes(dir.resolve("custody/active.enc"));
    assertFalse(new String(encrypted, StandardCharsets.ISO_8859_1).contains("senha-teste"));
    assertFalse(Arrays.equals(pfx, encrypted));
    assertEquals("rw-------", java.nio.file.attribute.PosixFilePermissions.toString(Files.getPosixFilePermissions(dir.resolve("custody/active.enc"))));
    PadesEngine loaded = new ManagedCertificateStore(env).load();
    assertEquals(installed.certificateSubject(), loaded.certificateSubject());
    assertEquals("TOTAL_PASSED", loaded.validate(loaded.sign(PadesEngineTest.pdf(), "B-B").pdf()).indication());
    env.put("PADES_ADMIN_TOKEN", "outra-chave-exclusiva-para-teste-de-corrupcao-123456");
    assertThrows(Exception.class, () -> new ManagedCertificateStore(env).load());
  }

  @Test void invalidPasswordOrUntrustedChainPreservesPreviousCertificate() throws Exception {
    ManagedCertificateStore store = new ManagedCertificateStore(env);
    store.install(pfx, "senha-teste");
    byte[] previous = Files.readAllBytes(dir.resolve("custody/active.enc"));
    ApiException wrongPassword = assertThrows(ApiException.class, () -> store.install(pfx, "senha-incorreta"));
    assertEquals("CERTIFICATE_OPEN_FAILED", wrongPassword.code);
    assertFalse(wrongPassword.getMessage().contains("certificado vencido"));
    assertArrayEquals(previous, Files.readAllBytes(dir.resolve("custody/active.enc")));
    env.remove("PADES_TRUST_CERT");
    ManagedCertificateStore untrusted = new ManagedCertificateStore(env);
    assertEquals("CERTIFICATE_NOT_TRUSTED", assertThrows(ApiException.class, () -> untrusted.install(pfx, "senha-teste")).code);
    assertArrayEquals(previous, Files.readAllBytes(dir.resolve("custody/active.enc")));
    assertEquals("CERTIFICATE_INVALID", assertThrows(ApiException.class, () -> store.install(new byte[0], "senha-teste")).code);
  }

  @Test void internalHttpRequiresTokenAndReportsMissingCertificate() throws Exception {
    ManagedCertificateStore store = new ManagedCertificateStore(env);
    var server = new Main(null, 2, store).start(0);
    try {
      HttpClient client = HttpClient.newHttpClient();
      String base = "http://127.0.0.1:" + server.getAddress().getPort();
      var health = client.send(HttpRequest.newBuilder(URI.create(base + "/health")).GET().build(), HttpResponse.BodyHandlers.ofString());
      assertTrue(health.body().contains("\"certificateReady\":false"));
      String json = "{\"pfxBase64\":\"" + Base64.getEncoder().encodeToString(pfx) + "\",\"password\":\"senha-teste\"}";
      var rejected = client.send(HttpRequest.newBuilder(URI.create(base + "/v1/certificate")).POST(HttpRequest.BodyPublishers.ofString(json)).build(), HttpResponse.BodyHandlers.ofString());
      assertEquals(403, rejected.statusCode());
      var installed = client.send(HttpRequest.newBuilder(URI.create(base + "/v1/certificate")).header("X-Pades-Admin-Token", authorization).POST(HttpRequest.BodyPublishers.ofString(json)).build(), HttpResponse.BodyHandlers.ofString());
      assertEquals(200, installed.statusCode(), installed.body());
      assertTrue(installed.body().contains("\"certificateReady\":true"));
      assertFalse(installed.body().contains("senha-teste"));
      assertFalse(installed.body().contains("pfxBase64"));
    } finally { server.stop(0); }
  }

  @Test void distinguishesExpiredFutureAndMissingPrivateKeyWithoutReplacingActiveCertificate() throws Exception {
    ManagedCertificateStore store = new ManagedCertificateStore(env);
    store.install(pfx, "senha-teste");
    byte[] previous = Files.readAllBytes(dir.resolve("custody/active.enc"));
    long now = System.currentTimeMillis(), day = 86_400_000L;
    assertEquals("CERTIFICATE_EXPIRED", assertThrows(ApiException.class,
        () -> store.install(validityPfx(now - 2 * day, now - day), "senha-teste")).code);
    assertEquals("CERTIFICATE_NOT_YET_VALID", assertThrows(ApiException.class,
        () -> store.install(validityPfx(now + day, now + 2 * day), "senha-teste")).code);
    KeyStore publicOnly = KeyStore.getInstance("PKCS12"); publicOnly.load(null, null);
    publicOnly.setCertificateEntry("public-only", PadesEngineTest.signer);
    ByteArrayOutputStream output = new ByteArrayOutputStream(); publicOnly.store(output, "senha-teste".toCharArray());
    assertEquals("CERTIFICATE_PRIVATE_KEY_MISSING", assertThrows(ApiException.class,
        () -> store.install(output.toByteArray(), "senha-teste")).code);
    assertArrayEquals(previous, Files.readAllBytes(dir.resolve("custody/active.enc")));
  }

  private byte[] validityPfx(long notBefore, long notAfter) throws Exception {
    KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA"); generator.initialize(2048);
    KeyPair key = generator.generateKeyPair();
    X500Name name = new X500Name("CN=Orvya TESTE de validade");
    var builder = new JcaX509v3CertificateBuilder(name, BigInteger.ONE, new Date(notBefore), new Date(notAfter), name, key.getPublic());
    builder.addExtension(Extension.basicConstraints, true, new BasicConstraints(false));
    builder.addExtension(Extension.keyUsage, true, new KeyUsage(KeyUsage.digitalSignature));
    X509Certificate certificate = new JcaX509CertificateConverter().getCertificate(builder.build(new JcaContentSignerBuilder("SHA256withRSA").build(key.getPrivate())));
    KeyStore store = KeyStore.getInstance("PKCS12"); store.load(null, null);
    store.setKeyEntry("selo", key.getPrivate(), "senha-teste".toCharArray(), new X509Certificate[] {certificate});
    ByteArrayOutputStream output = new ByteArrayOutputStream(); store.store(output, "senha-teste".toCharArray());
    return output.toByteArray();
  }
}
