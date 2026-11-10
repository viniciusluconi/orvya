package net.orvya.odsign.pades;

/** Erro HTTP com corpo padronizado { error: { code, message } } (§19.6). */
public final class ApiException extends RuntimeException {
  public final int status;
  public final String code;

  public ApiException(int status, String code, String message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
