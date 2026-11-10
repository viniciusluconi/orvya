package net.orvya.odsign.pades;

import eu.europa.esig.dss.alert.LogOnStatusAlert;
import eu.europa.esig.dss.cades.CAdESSignatureParameters;
import eu.europa.esig.dss.cades.signature.CAdESService;
import eu.europa.esig.dss.diagnostic.CertificateWrapper;
import eu.europa.esig.dss.diagnostic.DiagnosticData;
import eu.europa.esig.dss.diagnostic.PDFRevisionWrapper;
import eu.europa.esig.dss.diagnostic.SignatureWrapper;
import eu.europa.esig.dss.diagnostic.TimestampWrapper;
import eu.europa.esig.dss.enumerations.DigestAlgorithm;
import eu.europa.esig.dss.enumerations.Indication;
import eu.europa.esig.dss.enumerations.SignatureLevel;
import eu.europa.esig.dss.enumerations.SignaturePackaging;
import eu.europa.esig.dss.enumerations.SubIndication;
import eu.europa.esig.dss.model.DSSDocument;
import eu.europa.esig.dss.model.InMemoryDocument;
import eu.europa.esig.dss.model.SignatureValue;
import eu.europa.esig.dss.model.ToBeSigned;
import eu.europa.esig.dss.model.policy.ValidationPolicy;
import eu.europa.esig.dss.model.x509.CertificateToken;
import eu.europa.esig.dss.pades.PAdESSignatureParameters;
import eu.europa.esig.dss.pades.signature.PAdESService;
import eu.europa.esig.dss.service.http.commons.TimestampDataLoader;
import eu.europa.esig.dss.service.SecureRandomNonceSource;
import eu.europa.esig.dss.service.tsp.OnlineTSPSource;
import eu.europa.esig.dss.simplereport.SimpleReport;
import eu.europa.esig.dss.spi.DSSUtils;
import eu.europa.esig.dss.spi.validation.CommonCertificateVerifier;
import eu.europa.esig.dss.spi.x509.CommonTrustedCertificateSource;
import eu.europa.esig.dss.token.DSSPrivateKeyEntry;
import eu.europa.esig.dss.token.Pkcs12SignatureToken;
import eu.europa.esig.dss.validation.SignedDocumentValidator;
import eu.europa.esig.dss.validation.policy.ValidationPolicyLoader;
import eu.europa.esig.dss.validation.reports.Reports;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.math.BigInteger;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Date;
import java.util.HexFormat;
import java.util.List;
import java.util.TimeZone;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.event.Level;
import org.bouncycastle.jce.provider.BouncyCastleProvider;

/** Operações PAdES/CAdES com a EU DSS 6.5. Nenhuma criptografia própria: tudo via DSS/BouncyCastle/JCA. */
public final class PadesEngine {
  private static final Logger LOG = LoggerFactory.getLogger(PadesEngine.class);
  public static final String DSS_VERSION = "6.5";
  public static final String REASON = "Selo de integridade Orvya";
  public static final int MAX_PDF_BYTES = 50 * 1024 * 1024;

  private final Config cfg;
  private final Pkcs12SignatureToken token;
  private final DSSPrivateKeyEntry key;
  private final List<CertificateToken> trustCerts;
  private final ValidationPolicy policy;

  public PadesEngine(Config cfg) throws IOException {
    this(cfg, Files.readAllBytes(cfg.p12Path()));
  }

  public PadesEngine(Config cfg, byte[] pkcs12) throws IOException {
    this.cfg = cfg;
    this.token = new Pkcs12SignatureToken(pkcs12, new KeyStore.PasswordProtection(cfg.p12Password()));
    List<DSSPrivateKeyEntry> keys = token.getKeys();
    if (keys.isEmpty()) { token.close(); throw new ApiException(422, "CERTIFICATE_PRIVATE_KEY_MISSING", "O arquivo não contém uma chave privada de assinatura. Exporte o certificado A1 completo em PFX/P12."); }
    this.key = keys.get(0);
    this.trustCerts = loadTrustCertificates(cfg);
    this.policy = loadPolicy(cfg.requireRevocation());
    LOG.info("selo carregado: subject='{}' validoAte={} teste={} tsa={} exigeRevogacao={}", certificateSubject(), certificateNotAfter(), cfg.certIsTest(), cfg.hasTsa(), cfg.requireRevocation());
  }

  // ───────────────────────── Informações ─────────────────────────

  public String certificateSubject() { return key.getCertificate().getSubject().getPrincipal().getName(); }
  public Instant certificateNotAfter() { return key.getCertificate().getNotAfter().toInstant(); }
  public boolean certificateIsTest() { return cfg.certIsTest(); }
  public boolean hasTsa() { return cfg.hasTsa(); }
  public void close() { token.close(); }

  void assertUploadSuitable() throws CertificateException {
    if (token.getKeys().size() != 1) throw new ApiException(422, "CERTIFICATE_MULTIPLE_KEYS", "O arquivo contém mais de uma chave privada. Exporte somente o certificado A1 que será usado no selo.");
    X509Certificate certificate = key.getCertificate().getCertificate();
    certificate.checkValidity();
    boolean[] usage = certificate.getKeyUsage();
    if (certificate.getBasicConstraints() >= 0 || (usage != null && !usage[0] && !usage[1]))
      throw new ApiException(422, "CERTIFICATE_USAGE_INVALID", "O certificado não permite assinatura digital de documentos. Envie um certificado A1 de assinatura.");
  }
  public String signerName() {
    if (cfg.signerName() != null) return cfg.signerName();
    try {
      for (javax.naming.ldap.Rdn rdn : new javax.naming.ldap.LdapName(key.getCertificate().getCertificate().getSubjectX500Principal().getName()).getRdns())
        if (rdn.getType().equalsIgnoreCase("CN")) return String.valueOf(rdn.getValue());
    } catch (javax.naming.InvalidNameException ignored) { /* usa o padrão */ }
    return "Orvya";
  }

  // ───────────────────────── Selo PAdES ─────────────────────────

  public record SignResult(byte[] pdf, String sha256, Instant signingTime, Instant timestampTime, String certificateSubject, String level, String requestedLevel, boolean degraded, String degradedReason) {}

  /** Selo da plataforma em atualização incremental (ByteRange cobrindo o arquivo inteiro), SubFilter ETSI.CAdES.detached. */
  public SignResult sign(byte[] pdf, String requestedLevel) {
    assertPdf(pdf);
    String req = normalizeLevel(requestedLevel);
    String effective = req;
    boolean degraded = false;
    String reason = null;
    if (!cfg.hasTsa() && !req.equals("B-B")) {
      effective = "B-B"; degraded = true;
      reason = "Sem carimbo do tempo (TSA) configurado: documento selado em PAdES B-B.";
    }
    PAdESService service = new PAdESService(signingVerifier());
    if (cfg.hasTsa()) service.setTspSource(tspSource());
    PAdESSignatureParameters p = new PAdESSignatureParameters();
    p.setSignatureLevel(toPadesLevel(effective));
    p.setDigestAlgorithm(DigestAlgorithm.SHA256);
    p.setSigningCertificate(key.getCertificate());
    p.setCertificateChain(key.getCertificateChain());
    p.setReason(REASON);
    p.setSignerName(signerName());
    if (cfg.location() != null) p.setLocation(cfg.location());
    p.setAppName("Orvya");
    p.setFilter("Adobe.PPKLite");
    p.setSubFilter("ETSI.CAdES.detached");
    p.setSigningTimeZone(TimeZone.getTimeZone("UTC"));
    Date now = new Date();
    p.bLevel().setSigningDate(now);
    if (!effective.equals("B-B")) p.setContentSize(32_768);
    DSSDocument doc = new InMemoryDocument(pdf, "documento.pdf");
    ToBeSigned tbs = service.getDataToSign(doc, p);
    SignatureValue sv = token.sign(tbs, p.getDigestAlgorithm(), key);
    DSSDocument signed = service.signDocument(doc, p, sv);
    byte[] out = DSSUtils.toByteArray(signed);
    Instant ts = effective.equals("B-B") ? null : firstSignatureTimestamp(out);
    return new SignResult(out, sha256(out), now.toInstant(), ts, certificateSubject(), effective, req, degraded, reason);
  }

  /** Aumento para B-T/B-LT/B-LTA (exige TSA). */
  public SignResult extend(byte[] pdf, String targetLevel) {
    assertPdf(pdf);
    String lvl = normalizeLevel(targetLevel);
    if (lvl.equals("B-B")) throw new ApiException(422, "VALIDATION_FAILED", "Nível de destino inválido para aumento: informe B-T, B-LT ou B-LTA.");
    if (!cfg.hasTsa()) throw new ApiException(409, "TSA_NOT_CONFIGURED", "Carimbo do tempo (TSA) não configurado: não é possível estender a assinatura para " + lvl + ".");
    PAdESService service = new PAdESService(signingVerifier());
    service.setTspSource(tspSource());
    PAdESSignatureParameters p = new PAdESSignatureParameters();
    p.setSignatureLevel(toPadesLevel(lvl));
    p.setDigestAlgorithm(DigestAlgorithm.SHA256);
    DSSDocument out = service.extendDocument(new InMemoryDocument(pdf, "documento.pdf"), p);
    byte[] bytes = DSSUtils.toByteArray(out);
    return new SignResult(bytes, sha256(bytes), null, firstSignatureTimestamp(bytes), certificateSubject(), lvl, lvl, false, null);
  }

  // ───────────────────────── CAdES destacado (.p7s) ─────────────────────────

  public record CadesResult(byte[] p7s, String contentSha256, Instant signingTime, String certificateSubject, String level) {}

  public CadesResult cades(byte[] content) {
    if (content.length == 0) throw new ApiException(422, "VALIDATION_FAILED", "Conteúdo vazio.");
    CAdESService service = new CAdESService(signingVerifier());
    boolean t = cfg.hasTsa();
    if (t) service.setTspSource(tspSource());
    CAdESSignatureParameters p = new CAdESSignatureParameters();
    p.setSignatureLevel(t ? SignatureLevel.CAdES_BASELINE_T : SignatureLevel.CAdES_BASELINE_B);
    p.setSignaturePackaging(SignaturePackaging.DETACHED);
    p.setDigestAlgorithm(DigestAlgorithm.SHA256);
    p.setSigningCertificate(key.getCertificate());
    p.setCertificateChain(key.getCertificateChain());
    Date now = new Date();
    p.bLevel().setSigningDate(now);
    DSSDocument doc = new InMemoryDocument(content, "manifesto.json");
    ToBeSigned tbs = service.getDataToSign(doc, p);
    SignatureValue sv = token.sign(tbs, p.getDigestAlgorithm(), key);
    byte[] p7s = DSSUtils.toByteArray(service.signDocument(doc, p, sv));
    return new CadesResult(p7s, sha256(content), now.toInstant(), certificateSubject(), t ? "CAdES-B-T" : "CAdES-B-B");
  }

  // ───────────────────────── Carimbo do tempo avulso (âncora diária JOB-430) ─────────────────────────

  public record TimestampResult(byte[] token, Instant genTime) {}

  public TimestampResult timestamp(byte[] sha256Digest) {
    if (sha256Digest.length != 32) throw new ApiException(422, "VALIDATION_FAILED", "Informe o SHA-256 (64 caracteres hexadecimais).");
    if (!cfg.hasTsa()) throw new ApiException(409, "TSA_NOT_CONFIGURED", "Carimbo do tempo (TSA) não configurado.");
    eu.europa.esig.dss.model.TimestampBinary tb = tspSource().getTimeStampResponse(DigestAlgorithm.SHA256, sha256Digest);
    byte[] token = tb.getBytes();
    Instant gen = null;
    try {
      eu.europa.esig.dss.spi.x509.tsp.TimestampToken tt = new eu.europa.esig.dss.spi.x509.tsp.TimestampToken(token, eu.europa.esig.dss.enumerations.TimestampType.CONTENT_TIMESTAMP);
      gen = tt.getGenerationTime().toInstant();
    } catch (Exception e) { LOG.warn("não foi possível ler genTime do carimbo: {}", e.getClass().getSimpleName()); }
    return new TimestampResult(token, gen);
  }

  // ───────────────────────── Validação ─────────────────────────

  public record SignatureInfo(String id, String signerSubject, String signerName, Instant signingTime, Instant timestamp, String level, boolean coversWholeDocument,
                              boolean chainTrusted, boolean revocationChecked, String indication, String subIndication, String reason, String filter, String subFilter) {}
  public record ValidationResult(String indication, String subIndication, List<SignatureInfo> signatures, String reportXml, List<String> errors, String sha256) {}

  public ValidationResult validate(byte[] pdf) {
    String hash = sha256(pdf);
    if (!isPdf(pdf)) return new ValidationResult("TOTAL_FAILED", "FORMAT_FAILURE", List.of(), null, List.of("O arquivo não é um PDF."), hash);
    SignedDocumentValidator validator;
    try {
      validator = SignedDocumentValidator.fromDocument(new InMemoryDocument(pdf, "documento.pdf"));
    } catch (RuntimeException e) {
      return new ValidationResult("TOTAL_FAILED", "FORMAT_FAILURE", List.of(), null, List.of("Formato de documento não suportado para validação."), hash);
    }
    validator.setCertificateVerifier(validationVerifier());
    Reports reports;
    try {
      reports = validator.validateDocument(policy);
    } catch (RuntimeException e) {
      LOG.warn("falha ao validar documento: {}", e.getClass().getSimpleName());
      return new ValidationResult("TOTAL_FAILED", "FORMAT_FAILURE", List.of(), null, List.of("Não foi possível ler as assinaturas do PDF."), hash);
    }
    SimpleReport sr = reports.getSimpleReport();
    DiagnosticData dd = reports.getDiagnosticData();
    List<SignatureInfo> sigs = new ArrayList<>();
    List<String> errors = new ArrayList<>();
    String overall = null;
    String overallSub = null;
    for (String id : sr.getSignatureIdList()) {
      SignatureWrapper sw = dd.getSignatureById(id);
      Indication ind = sr.getIndication(id);
      SubIndication sub = sr.getSubIndication(id);
      CertificateWrapper signing = sw == null ? null : sw.getSigningCertificate();
      boolean trusted = false;
      if (sw != null) for (CertificateWrapper c : sw.getCertificateChain()) if (c.isTrusted()) { trusted = true; break; }
      boolean revChecked = signing != null && signing.isRevocationDataAvailable();
      Instant ts = null;
      if (sw != null) for (TimestampWrapper t : sw.getTimestampList()) { if (t.getProductionTime() != null) { ts = t.getProductionTime().toInstant(); break; } }
      boolean covers = false;
      String reason = null, filter = null, subFilter = null, name = null;
      PDFRevisionWrapper rev = sw == null ? null : sw.getPDFRevision();
      if (rev != null) {
        List<BigInteger> br = rev.getSignatureByteRange();
        if (br != null && br.size() == 4) covers = br.get(2).add(br.get(3)).longValue() == pdf.length && br.get(0).longValue() == 0;
        reason = rev.getReason(); filter = rev.getFilter(); subFilter = rev.getSubFilter(); name = rev.getSignerName();
      }
      SignatureLevel fmt = sr.getSignatureFormat(id);
      Date st = sr.getSigningTime(id);
      sigs.add(new SignatureInfo(id, signing == null ? null : signing.getCertificateDN(), name, st == null ? null : st.toInstant(), ts, fromPadesLevel(fmt), covers, trusted, revChecked,
          ind == null ? null : ind.name(), sub == null ? null : sub.name(), reason, filter, subFilter));
      sr.getAdESValidationErrors(id).forEach(m -> errors.add(m.getValue()));
      String i = ind == null ? "INDETERMINATE" : ind.name();
      if (overall == null || rank(i) > rank(overall)) { overall = i; overallSub = sub == null ? null : sub.name(); }
    }
    if (sigs.isEmpty()) return new ValidationResult("TOTAL_FAILED", "NO_SIGNATURE_FOUND", List.of(), reports.getXmlSimpleReport(), List.of("Nenhuma assinatura encontrada no PDF."), hash);
    return new ValidationResult(overall, overallSub, sigs, reports.getXmlSimpleReport(), errors, hash);
  }

  private static int rank(String ind) {
    return switch (ind) { case "TOTAL_PASSED", "PASSED" -> 0; case "INDETERMINATE" -> 1; default -> 2; };
  }

  // ───────────────────────── Infra DSS ─────────────────────────

  /** Aceita a raiz DER existente ou um bundle PEM de autoridades explicitamente confiadas pelo operador. */
  private static List<CertificateToken> loadTrustCertificates(Config cfg) throws IOException {
    if (cfg.trustCertPath() == null) return List.of();
    try (InputStream in = Files.newInputStream(cfg.trustCertPath())) {
      // Algumas raízes ICP-Brasil usam parâmetros EC explícitos, recusados pelo parser SUN.
      // O BouncyCastle já usado pela DSS lê essas raízes sem alterar as âncoras de confiança.
      var certificates = CertificateFactory.getInstance("X.509", new BouncyCastleProvider()).generateCertificates(in);
      if (certificates.isEmpty()) throw new IOException("Bundle de confiança sem certificados.");
      List<CertificateToken> trusted = new ArrayList<>();
      for (var certificate : certificates) {
        X509Certificate ca = (X509Certificate) certificate;
        if (ca.getBasicConstraints() < 0) throw new IOException("O bundle de confiança deve conter somente autoridades certificadoras.");
        trusted.add(new CertificateToken(ca));
      }
      return List.copyOf(trusted);
    } catch (CertificateException e) {
      throw new IOException("Não foi possível carregar as autoridades de confiança.", e);
    }
  }

  private void configureTrust(CommonCertificateVerifier cv) {
    if (!trustCerts.isEmpty()) {
      CommonTrustedCertificateSource source = new CommonTrustedCertificateSource();
      trustCerts.forEach(source::addCertificate);
      cv.setTrustedCertSources(source);
    }
  }

  private CommonCertificateVerifier signingVerifier() {
    CommonCertificateVerifier cv = new CommonCertificateVerifier();
    configureTrust(cv);
    configureRevocation(cv);
    // Certificado de teste (sem CRL/OCSP): B-LT registra o fato em log em vez de abortar.
    if (!cfg.requireRevocation()) cv.setAlertOnMissingRevocationData(new LogOnStatusAlert(Level.WARN));
    cv.setAlertOnExpiredCertificate(new LogOnStatusAlert(Level.WARN));
    return cv;
  }

  private CommonCertificateVerifier validationVerifier() {
    CommonCertificateVerifier cv = new CommonCertificateVerifier();
    configureTrust(cv);
    configureRevocation(cv);
    return cv;
  }

  private void configureRevocation(CommonCertificateVerifier cv) {
    if (cfg.onlineRevocation()) {
      // O OCSP público da FreeTSA pode não responder; usa primeiro a CRL assinada,
      // mantendo as mesmas exigências de validade, atualização e revogação da DSS.
      if (usesFreeTsa()) cv.setRevocationDataLoadingStrategyFactory(
          new eu.europa.esig.dss.spi.validation.CRLFirstRevocationDataLoadingStrategyFactory());
      cv.setCrlSource(new eu.europa.esig.dss.service.crl.OnlineCRLSource());
      cv.setOcspSource(new eu.europa.esig.dss.service.ocsp.OnlineOCSPSource());
      cv.setAIASource(new eu.europa.esig.dss.spi.x509.aia.DefaultAIASource());
    } else {
      cv.setCrlSource(null);
      cv.setOcspSource(null);
      cv.setAIASource(null);
    }
  }

  private boolean usesFreeTsa() {
    if (!cfg.hasTsa()) return false;
    String host = URI.create(cfg.tsaUrl()).getHost();
    return "freetsa.org".equalsIgnoreCase(host) || "www.freetsa.org".equalsIgnoreCase(host);
  }

  private OnlineTSPSource tspSource() {
    TimestampDataLoader dl = usesFreeTsa() ? new FreeTsaDataLoader() : new TimestampDataLoader();
    dl.setTimeoutConnection(10_000);
    dl.setTimeoutResponse(20_000);
    if (cfg.tsaUser() != null && cfg.tsaPassword() != null) {
      URI u = URI.create(cfg.tsaUrl());
      int port = u.getPort() > 0 ? u.getPort() : ("https".equals(u.getScheme()) ? 443 : 80);
      dl.addAuthentication(u.getHost(), port, u.getScheme(), cfg.tsaUser(), cfg.tsaPassword());
      dl.setPreemptiveAuthentication(true);
    }
    OnlineTSPSource source = new OnlineTSPSource(cfg.tsaUrl(), dl) {
      @Override
      public eu.europa.esig.dss.model.TimestampBinary getTimeStampResponse(DigestAlgorithm algorithm, byte[] digest) {
        try { return super.getTimeStampResponse(algorithm, digest); }
        catch (eu.europa.esig.dss.model.DSSException error) { throw new TsaUnavailableException(error); }
      }
    };
    source.setNonceSource(new SecureRandomNonceSource());
    return source;
  }

  /** Política padrão da DSS; sem exigir dados de revogação quando configurado (certificado de teste, rede interna). */
  private static ValidationPolicy loadPolicy(boolean requireRevocation) throws IOException {
    if (requireRevocation) return ValidationPolicyLoader.fromDefaultValidationPolicy().withDefaultCryptographicSuite().create();
    try (InputStream in = PadesEngine.class.getResourceAsStream("/policy/constraint.xml")) {
      if (in == null) throw new IllegalStateException("política padrão da DSS não encontrada");
      String xml = new String(in.readAllBytes(), StandardCharsets.UTF_8)
          .replace("<RevocationDataAvailable Level=\"FAIL\" />", "<RevocationDataAvailable Level=\"WARN\" />")
          .replace("<AcceptableRevocationDataFound Level=\"FAIL\" />", "<AcceptableRevocationDataFound Level=\"WARN\" />");
      return ValidationPolicyLoader.fromValidationPolicy(new ByteArrayInputStream(xml.getBytes(StandardCharsets.UTF_8))).withDefaultCryptographicSuite().create();
    }
  }

  private Instant firstSignatureTimestamp(byte[] pdf) {
    try {
      SignedDocumentValidator v = SignedDocumentValidator.fromDocument(new InMemoryDocument(pdf));
      v.setCertificateVerifier(validationVerifier());
      DiagnosticData dd = v.validateDocument(policy).getDiagnosticData();
      Instant best = null;
      for (SignatureWrapper s : dd.getSignatures()) for (TimestampWrapper t : s.getTimestampList()) {
        Instant i = t.getProductionTime().toInstant();
        if (best == null || i.isAfter(best)) best = i;
      }
      return best;
    } catch (RuntimeException e) { return null; }
  }

  // ───────────────────────── Utilitários ─────────────────────────

  static String normalizeLevel(String l) {
    if (l == null || l.isBlank()) return "B-B";
    String u = l.trim().toUpperCase().replace("PADES-", "").replace("PADES_BASELINE_", "B-");
    return switch (u) {
      case "B-B", "B-T", "B-LT", "B-LTA" -> u;
      default -> throw new ApiException(422, "VALIDATION_FAILED", "Nível inválido: use B-B, B-T, B-LT ou B-LTA.");
    };
  }

  private static SignatureLevel toPadesLevel(String l) {
    return switch (l) {
      case "B-T" -> SignatureLevel.PAdES_BASELINE_T;
      case "B-LT" -> SignatureLevel.PAdES_BASELINE_LT;
      case "B-LTA" -> SignatureLevel.PAdES_BASELINE_LTA;
      default -> SignatureLevel.PAdES_BASELINE_B;
    };
  }

  static String fromPadesLevel(SignatureLevel l) {
    if (l == null) return null;
    return switch (l) {
      case PAdES_BASELINE_B -> "B-B";
      case PAdES_BASELINE_T -> "B-T";
      case PAdES_BASELINE_LT -> "B-LT";
      case PAdES_BASELINE_LTA -> "B-LTA";
      default -> l.name();
    };
  }

  static boolean isPdf(byte[] b) {
    if (b.length < 5) return false;
    int lim = Math.min(b.length - 4, 1024);
    for (int i = 0; i < lim; i++) if (b[i] == '%' && b[i + 1] == 'P' && b[i + 2] == 'D' && b[i + 3] == 'F' && b[i + 4] == '-') return true;
    return false;
  }

  private static void assertPdf(byte[] pdf) {
    if (pdf.length > MAX_PDF_BYTES) throw new ApiException(413, "FILE_TOO_LARGE", "PDF acima de 50 MB.");
    if (!isPdf(pdf)) throw new ApiException(422, "VALIDATION_FAILED", "O conteúdo informado não é um PDF.");
  }

  public static String sha256(byte[] b) {
    try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(b)); }
    catch (Exception e) { throw new IllegalStateException(e); }
  }
}
