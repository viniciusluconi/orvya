package net.orvya.odsign.pades;

import java.io.*;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.cert.CertificateExpiredException;
import java.security.cert.CertificateNotYetValidException;
import java.util.*;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/** Custódia local cifrada do PFX e senha. Somente o processo PAdES possui o arquivo persistente. */
final class ManagedCertificateStore {
  private static final Logger LOG = LoggerFactory.getLogger(ManagedCertificateStore.class);
  static final int MAX_PFX_BYTES = 2 * 1024 * 1024;
  private final Map<String, String> env;
  private final Path directory;
  private final byte[] authorization;
  private final SecretKeySpec storageKey;

  ManagedCertificateStore(Map<String, String> env) throws Exception {
    this.env = Map.copyOf(env);
    directory = Path.of(Objects.requireNonNull(env.get("PADES_MANAGED_CERT_DIR")));
    String token = env.get("PADES_ADMIN_TOKEN");
    if (env.containsKey("PADES_ADMIN_TOKEN_FILE")) token = Files.readString(Path.of(env.get("PADES_ADMIN_TOKEN_FILE"))).strip();
    if (token == null || token.length() < 32) throw new IllegalStateException("Chave de gestão do certificado ausente.");
    authorization = token.getBytes(StandardCharsets.UTF_8);
    storageKey = new SecretKeySpec(MessageDigest.getInstance("SHA-256").digest(authorization), "AES");
    Files.createDirectories(directory);
    Files.setPosixFilePermissions(directory, PosixFilePermissions.fromString("rwx------"));
  }

  boolean authorized(String token) {
    return token != null && MessageDigest.isEqual(authorization, token.getBytes(StandardCharsets.UTF_8));
  }

  boolean hasTsa() { return env.get("TSA_URL") != null && !env.get("TSA_URL").isBlank(); }
  boolean isTest() { return Boolean.parseBoolean(env.getOrDefault("PADES_CERT_IS_TEST", "true")); }

  PadesEngine load() throws Exception {
    Path file = directory.resolve("active.enc");
    if (!Files.exists(file)) {
      String legacy = env.get("PADES_P12_PATH");
      return legacy != null && Files.isRegularFile(Path.of(legacy)) ? new PadesEngine(Config.fromEnv(env)) : null;
    }
    if (Files.size(file) > MAX_PFX_BYTES + 16384) throw new IOException("Custódia de certificado inválida.");
    byte[] encrypted = Files.readAllBytes(file);
    if (encrypted.length < 29 || encrypted[0] != 1) throw new IOException("Custódia de certificado inválida.");
    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
    cipher.init(Cipher.DECRYPT_MODE, storageKey, new GCMParameterSpec(128, encrypted, 1, 12));
    byte[] plain = cipher.doFinal(encrypted, 13, encrypted.length - 13);
    try (DataInputStream input = new DataInputStream(new ByteArrayInputStream(plain))) {
      String password = input.readUTF();
      int size = input.readInt();
      if (size <= 0 || size > MAX_PFX_BYTES) throw new IOException("Custódia de certificado inválida.");
      byte[] pfx = input.readNBytes(size);
      try {
        if (pfx.length != size || input.read() != -1) throw new IOException("Custódia de certificado inválida.");
        return new PadesEngine(config(password), pfx);
      } finally { Arrays.fill(pfx, (byte) 0); }
    } finally { Arrays.fill(plain, (byte) 0); }
  }

  private Config config(String password) throws IOException {
    Map<String, String> current = new HashMap<>(env);
    current.put("PADES_P12_PATH", directory.resolve("managed.p12").toString());
    current.remove("PADES_P12_PASSWORD_FILE");
    current.put("PADES_P12_PASSWORD", password);
    return Config.fromEnv(current);
  }

  synchronized PadesEngine install(byte[] pfx, String password) throws Exception {
    if (pfx == null || pfx.length == 0 || pfx.length > MAX_PFX_BYTES || password == null || password.length() > 1024)
      throw new ApiException(422, "CERTIFICATE_INVALID", "Envie um arquivo PFX/P12 de até 2 MB e sua senha.");
    PadesEngine candidate = null;
    String stage = "OPENING_PKCS12";
    try {
      candidate = new PadesEngine(config(password), pfx);
      stage = "CHECKING_CERTIFICATE";
      candidate.assertUploadSuitable();
      byte[] pdf;
      try (PDDocument document = new PDDocument(); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
        document.addPage(new PDPage()); document.save(output); pdf = output.toByteArray();
      }
      // Confere chave privada, cadeia, validade e política de revogação antes de substituir o selo.
      stage = "SIGNING_PROBE";
      var signed = candidate.sign(pdf, "B-B");
      stage = "VALIDATING_CHAIN";
      var validation = candidate.validate(signed.pdf());
      if (!validation.indication().equals("TOTAL_PASSED"))
        throw new ApiException(422, "CERTIFICATE_NOT_TRUSTED", "Não foi possível validar a cadeia e a revogação do certificado. Confira a cadeia ICP-Brasil e a conexão do serviço. O certificado anterior foi preservado.");
      stage = "PERSISTING";
      try { save(pfx, password); }
      catch (Exception e) { throw new ApiException(503, "CERTIFICATE_STORAGE_UNAVAILABLE", "Não foi possível guardar o certificado com segurança. O certificado anterior foi preservado."); }
      return candidate;
    } catch (ApiException e) {
      if (candidate != null) candidate.close();
      LOG.warn("certificado recusado: etapa={} codigo={}", stage, e.code);
      throw e;
    } catch (CertificateExpiredException e) {
      if (candidate != null) candidate.close();
      LOG.warn("certificado recusado: etapa={} codigo=CERTIFICATE_EXPIRED", stage);
      throw new ApiException(422, "CERTIFICATE_EXPIRED", "A validade deste certificado terminou em " + candidate.certificateNotAfter() + ". Confira se selecionou o arquivo renovado.");
    } catch (CertificateNotYetValidException e) {
      if (candidate != null) candidate.close();
      LOG.warn("certificado recusado: etapa={} codigo=CERTIFICATE_NOT_YET_VALID", stage);
      throw new ApiException(422, "CERTIFICATE_NOT_YET_VALID", "A validade deste certificado ainda não começou. Confira a data de emissão do arquivo e o relógio do servidor.");
    } catch (Exception e) {
      if (candidate != null) candidate.close();
      // Somente classes: mensagens de bibliotecas podem conter dados do PFX ou da senha.
      LOG.warn("certificado recusado: etapa={} causas={}", stage, causeTypes(e));
      if (stage.equals("OPENING_PKCS12"))
        throw new ApiException(422, "CERTIFICATE_OPEN_FAILED", "Não foi possível abrir o arquivo PFX/P12 com a senha informada. Confira a senha original ou exporte novamente em PKCS#12. Isso não indica que o certificado esteja vencido.");
      if (stage.equals("SIGNING_PROBE"))
        throw new ApiException(422, "CERTIFICATE_SIGNING_FAILED", "O certificado foi aberto, mas o teste de assinatura não foi concluído. A plataforma precisa verificar a cadeia e o acesso aos serviços de revogação.");
      throw new ApiException(422, "CERTIFICATE_VALIDATION_FAILED", "O certificado foi aberto, mas sua validação não foi concluída. A plataforma precisa verificar o serviço de assinatura. O certificado anterior foi preservado.");
    }
  }

  private static String causeTypes(Throwable error) {
    List<String> types = new ArrayList<>();
    for (Throwable cause = error; cause != null && types.size() < 8; cause = cause.getCause())
      types.add(cause.getClass().getSimpleName());
    return String.join(" > ", types);
  }

  private void save(byte[] pfx, String password) throws Exception {
    ByteArrayOutputStream buffer = new ByteArrayOutputStream();
    try (DataOutputStream output = new DataOutputStream(buffer)) {
      output.writeUTF(password); output.writeInt(pfx.length); output.write(pfx);
    }
    byte[] plain = buffer.toByteArray();
    byte[] iv = new byte[12]; new SecureRandom().nextBytes(iv);
    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
    cipher.init(Cipher.ENCRYPT_MODE, storageKey, new GCMParameterSpec(128, iv));
    byte[] encrypted;
    try { encrypted = cipher.doFinal(plain); } finally { Arrays.fill(plain, (byte) 0); }
    Path temporary = Files.createTempFile(directory, ".certificate-", ".enc");
    try {
      try (FileChannel channel = FileChannel.open(temporary, StandardOpenOption.WRITE)) {
        ByteBuffer data = ByteBuffer.allocate(13 + encrypted.length).put((byte) 1).put(iv).put(encrypted);
        data.flip(); while (data.hasRemaining()) channel.write(data); channel.force(true);
      }
      Path active = directory.resolve("active.enc");
      if (Files.exists(active)) Files.copy(active, directory.resolve("previous.enc"), StandardCopyOption.REPLACE_EXISTING);
      Files.move(temporary, active, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
    } finally { Files.deleteIfExists(temporary); }
  }
}
