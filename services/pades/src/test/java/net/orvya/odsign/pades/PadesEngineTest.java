package net.orvya.odsign.pades;

import static org.junit.jupiter.api.Assertions.*;

import java.io.ByteArrayOutputStream;
import java.io.OutputStream;
import java.math.BigInteger;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.cert.X509Certificate;
import java.util.Date;
import java.util.HashMap;
import java.util.Map;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.bouncycastle.asn1.x500.X500Name;
import org.bouncycastle.asn1.x509.BasicConstraints;
import org.bouncycastle.asn1.x509.Extension;
import org.bouncycastle.asn1.x509.KeyUsage;
import org.bouncycastle.cert.jcajce.JcaX509CertificateConverter;
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder;
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** Teste mínimo do motor (TEST-240/243 no nível do serviço): CA e selo de teste gerados na hora. */
class PadesEngineTest {
  @TempDir static Path dir;
  static PadesEngine engine;
  static Map<String, String> testEnv;
  static X509Certificate root, signer;

  @BeforeAll
  static void setup() throws Exception {
    KeyPairGenerator kpg = KeyPairGenerator.getInstance("RSA");
    kpg.initialize(2048);
    KeyPair caKp = kpg.generateKeyPair(), leafKp = kpg.generateKeyPair();
    Date nb = new Date(System.currentTimeMillis() - 3_600_000), na = new Date(System.currentTimeMillis() + 86_400_000L * 365);
    X500Name caName = new X500Name("CN=Orvya TESTE Raiz de Teste,O=Orvya TESTE,C=BR");
    var caB = new JcaX509v3CertificateBuilder(caName, BigInteger.ONE, nb, na, caName, caKp.getPublic());
    caB.addExtension(Extension.basicConstraints, true, new BasicConstraints(true));
    caB.addExtension(Extension.keyUsage, true, new KeyUsage(KeyUsage.keyCertSign | KeyUsage.cRLSign));
    X509Certificate ca = new JcaX509CertificateConverter().getCertificate(caB.build(new JcaContentSignerBuilder("SHA256withRSA").build(caKp.getPrivate())));
    var lB = new JcaX509v3CertificateBuilder(caName, BigInteger.TWO, nb, na, new X500Name("CN=Orvya TESTE,O=Orvya TESTE,C=BR"), leafKp.getPublic());
    lB.addExtension(Extension.basicConstraints, true, new BasicConstraints(false));
    lB.addExtension(Extension.keyUsage, true, new KeyUsage(KeyUsage.digitalSignature | KeyUsage.nonRepudiation));
    X509Certificate leaf = new JcaX509CertificateConverter().getCertificate(lB.build(new JcaContentSignerBuilder("SHA256withRSA").build(caKp.getPrivate())));
    KeyStore ks = KeyStore.getInstance("PKCS12");
    ks.load(null, null);
    ks.setKeyEntry("selo", leafKp.getPrivate(), "senha-teste".toCharArray(), new X509Certificate[] { leaf, ca });
    Path p12 = dir.resolve("selo.p12");
    try (OutputStream os = Files.newOutputStream(p12)) { ks.store(os, "senha-teste".toCharArray()); }
    Path caFile = dir.resolve("ca.crt");
    Files.write(caFile, ca.getEncoded());
    Map<String, String> env = new HashMap<>();
    env.put("PADES_P12_PATH", p12.toString());
    env.put("PADES_P12_PASSWORD", "senha-teste");
    env.put("PADES_TRUST_CERT", caFile.toString());
    env.put("PADES_CERT_IS_TEST", "true");
    testEnv = Map.copyOf(env);
    root = ca;
    signer = leaf;
    engine = new PadesEngine(Config.fromEnv(env));
  }

  static byte[] pdf() throws Exception {
    try (PDDocument d = new PDDocument()) {
      d.addPage(new PDPage());
      ByteArrayOutputStream bos = new ByteArrayOutputStream();
      d.save(bos);
      return bos.toByteArray();
    }
  }

  @Test
  void bundlePemComDuasRaizesMantemCadeiaERejeitaCertificadoFinalComoRaiz() throws Exception {
    String pemRoot = pem(root);
    Path bundle = dir.resolve("bundle.pem");
    // A raiz de confiança em segundo lugar também deve ser carregada.
    KeyPair otherKey = KeyPairGenerator.getInstance("RSA").generateKeyPair();
    String unrelated = pem(new JcaX509CertificateConverter().getCertificate(
        new JcaX509v3CertificateBuilder(new X500Name("CN=Outra Raiz"), BigInteger.TEN,
            root.getNotBefore(), root.getNotAfter(), new X500Name("CN=Outra Raiz"),
            otherKey.getPublic()).addExtension(Extension.basicConstraints, true, new BasicConstraints(true))
            .build(new JcaContentSignerBuilder("SHA256withRSA").build(otherKey.getPrivate()))));
    Files.writeString(bundle, unrelated + pemRoot);
    Map<String, String> env = new HashMap<>(testEnv);
    env.put("PADES_TRUST_CERT", bundle.toString());
    PadesEngine withBundle = new PadesEngine(Config.fromEnv(env));
    assertEquals("TOTAL_PASSED", withBundle.validate(withBundle.sign(pdf(), "B-B").pdf()).indication());
    Path invalid = dir.resolve("leaf-as-root.pem");
    Files.writeString(invalid, unrelated);
    env.put("PADES_TRUST_CERT", invalid.toString());
    PadesEngine withoutSignerRoot = new PadesEngine(Config.fromEnv(env));
    assertNotEquals("TOTAL_PASSED", withoutSignerRoot.validate(engine.sign(pdf(), "B-B").pdf()).indication());
    Files.writeString(invalid, pem(signer));
    assertThrows(java.io.IOException.class, () -> new PadesEngine(Config.fromEnv(env)));
    Files.writeString(invalid, "");
    assertThrows(java.io.IOException.class, () -> new PadesEngine(Config.fromEnv(env)));
  }

  private static String pem(X509Certificate certificate) throws Exception {
    return "-----BEGIN CERTIFICATE-----\n" + java.util.Base64.getMimeEncoder(64, new byte[] { '\n' })
        .encodeToString(certificate.getEncoded()) + "\n-----END CERTIFICATE-----\n";
  }

  @Test
  void loadsIcpBrasilRootWithExplicitEcParametersAlongsideExistingTrust() throws Exception {
    byte[] icpRoot;
    try (var input = getClass().getResourceAsStream("/icp-brasil-explicit-ec.crt")) {
      assertNotNull(input);
      icpRoot = input.readAllBytes();
    }
    // Regressão real: o parser padrão do Java 21 recusa esta raiz válida.
    assertThrows(java.security.cert.CertificateException.class, () ->
        java.security.cert.CertificateFactory.getInstance("X.509", "SUN")
            .generateCertificates(new java.io.ByteArrayInputStream(icpRoot)));
    Path bundle = dir.resolve("icp-and-fixture.pem");
    Files.write(bundle, icpRoot);
    Files.writeString(bundle, pem(root), java.nio.file.StandardOpenOption.APPEND);
    Map<String, String> env = new HashMap<>(testEnv);
    env.put("PADES_TRUST_CERT", bundle.toString());
    PadesEngine withIcp = new PadesEngine(Config.fromEnv(env));
    assertEquals("TOTAL_PASSED", withIcp.validate(withIcp.sign(pdf(), "B-B").pdf()).indication());
  }

  @Test
  void selaEValida() throws Exception {
    byte[] original = pdf();
    PadesEngine.SignResult r = engine.sign(original, "B-B");
    assertEquals("B-B", r.level());
    assertFalse(r.degraded());
    // atualização incremental: o original é prefixo do selado
    assertArrayEquals(original, java.util.Arrays.copyOf(r.pdf(), original.length));
    PadesEngine.ValidationResult v = engine.validate(r.pdf());
    assertEquals("TOTAL_PASSED", v.indication(), String.valueOf(v.errors()));
    assertEquals(1, v.signatures().size());
    PadesEngine.SignatureInfo s = v.signatures().get(0);
    assertTrue(s.coversWholeDocument());
    assertTrue(s.chainTrusted());
    assertEquals("B-B", s.level());
    assertEquals("Selo de integridade Orvya", s.reason());
    assertEquals("ETSI.CAdES.detached", s.subFilter());
    assertEquals("Orvya TESTE", s.signerName());
  }

  @Test
  void alteradoEm1ByteFalha() throws Exception {
    byte[] signed = engine.sign(pdf(), "B-B").pdf().clone();
    int i = 20; // dentro do conteúdo coberto pelo ByteRange
    signed[i] = (byte) (signed[i] ^ 0x01);
    PadesEngine.ValidationResult v = engine.validate(signed);
    assertEquals("TOTAL_FAILED", v.indication());
  }

  @Test
  void semTsaDegradaParaBB() throws Exception {
    PadesEngine.SignResult r = engine.sign(pdf(), "B-T");
    assertEquals("B-B", r.level());
    assertTrue(r.degraded());
    ApiException e = assertThrows(ApiException.class, () -> engine.extend(r.pdf(), "B-LT"));
    assertEquals(409, e.status);
  }

  @Test
  void cadesDestacado() {
    PadesEngine.CadesResult r = engine.cades("{\"manifesto\":true}".getBytes());
    assertTrue(r.p7s().length > 500);
    assertEquals("CAdES-B-B", r.level());
  }

  @Test
  void pdfSemAssinatura() throws Exception {
    PadesEngine.ValidationResult v = engine.validate(pdf());
    assertEquals("TOTAL_FAILED", v.indication());
    assertEquals("NO_SIGNATURE_FOUND", v.subIndication());
  }
}
