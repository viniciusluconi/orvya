package net.orvya.odsign.pades;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;

/**
 * Configuração do serviço PAdES (§13.9) lida do ambiente. Segredos chegam por arquivo (Docker secrets).
 *
 * <ul>
 *   <li>PADES_P12_PATH — PKCS#12 do selo da plataforma (a chave nunca sai deste processo)</li>
 *   <li>PADES_P12_PASSWORD_FILE (ou PADES_P12_PASSWORD) — senha do PKCS#12</li>
 *   <li>PADES_TRUST_CERT — certificado (PEM/DER) de raiz confiável para a validação (CA de teste em homologação)</li>
 *   <li>PADES_CERT_IS_TEST — true quando o certificado é de TESTE (sem validade jurídica)</li>
 *   <li>PADES_SIGNER_NAME — razão social gravada em /Name (padrão: "Orvya TESTE" em teste; CN do certificado em produção)</li>
 *   <li>PADES_LOCATION — /Location (opcional)</li>
 *   <li>PADES_REQUIRE_REVOCATION — exige dados de revogação na validação (padrão: false com certificado de teste, true com certificado real)</li>
 *   <li>PADES_ONLINE_REVOCATION — busca CRL/OCSP/AIA na rede (padrão: false; a rede do serviço é interna)</li>
 *   <li>TSA_URL, TSA_USER, TSA_PASSWORD_FILE/TSA_PASSWORD — carimbo do tempo RFC 3161 (B-T/B-LT/B-LTA)</li>
 *   <li>PADES_SERVICE_TOKEN_FILE (ou PADES_SERVICE_TOKEN) — exige o cabeçalho X-Pades-Service-Token nas operações /v1 (opcional; lido em Main)</li>
 *   <li>PADES_PORT — porta HTTP (padrão 8090)</li>
 * </ul>
 */
public record Config(
    Path p12Path,
    char[] p12Password,
    Path trustCertPath,
    boolean certIsTest,
    String signerName,
    String location,
    boolean requireRevocation,
    boolean onlineRevocation,
    String tsaUrl,
    String tsaUser,
    char[] tsaPassword,
    int port,
    int maxConcurrency) {

  public boolean hasTsa() { return tsaUrl != null && !tsaUrl.isBlank(); }

  public static Config fromEnv(Map<String, String> env) throws IOException {
    String p12 = req(env, "PADES_P12_PATH");
    char[] pass = secret(env, "PADES_P12_PASSWORD");
    if (pass == null) throw new IllegalStateException("PADES_P12_PASSWORD_FILE ou PADES_P12_PASSWORD é obrigatório");
    String trust = env.get("PADES_TRUST_CERT");
    boolean isTest = bool(env.get("PADES_CERT_IS_TEST"), true);
    String name = blankToNull(env.get("PADES_SIGNER_NAME"));
    if (name == null && isTest) name = "Orvya TESTE";
    boolean requireRev = bool(env.get("PADES_REQUIRE_REVOCATION"), !isTest);
    boolean online = bool(env.get("PADES_ONLINE_REVOCATION"), false);
    char[] tsaPass = secret(env, "TSA_PASSWORD");
    int port = Integer.parseInt(env.getOrDefault("PADES_PORT", "8090"));
    int conc = Integer.parseInt(env.getOrDefault("PADES_MAX_CONCURRENCY", "2"));
    return new Config(Path.of(p12), pass, trust == null || trust.isBlank() ? null : Path.of(trust), isTest, name,
        blankToNull(env.get("PADES_LOCATION")), requireRev, online, blankToNull(env.get("TSA_URL")), blankToNull(env.get("TSA_USER")), tsaPass, port, Math.max(1, conc));
  }

  private static String req(Map<String, String> env, String k) {
    String v = env.get(k);
    if (v == null || v.isBlank()) throw new IllegalStateException(k + " é obrigatório");
    return v;
  }

  private static char[] secret(Map<String, String> env, String k) throws IOException {
    String file = env.get(k + "_FILE");
    if (file != null && !file.isBlank() && Files.exists(Path.of(file))) {
      return Files.readString(Path.of(file), StandardCharsets.UTF_8).strip().toCharArray();
    }
    String v = env.get(k);
    return v == null || v.isEmpty() ? null : v.toCharArray();
  }

  private static boolean bool(String v, boolean def) {
    if (v == null || v.isBlank()) return def;
    return v.equalsIgnoreCase("true") || v.equals("1");
  }

  private static String blankToNull(String v) { return v == null || v.isBlank() ? null : v; }
}
