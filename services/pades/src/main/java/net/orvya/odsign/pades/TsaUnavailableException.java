package net.orvya.odsign.pades;

import eu.europa.esig.dss.model.DSSException;

/** Marks the timestamp acquisition boundary, including when DSS wraps its failure. */
final class TsaUnavailableException extends DSSException {
  TsaUnavailableException(DSSException cause) {
    super("Falha ao obter carimbo do tempo.", cause);
  }

  static boolean causedBy(Throwable error) {
    for (int depth = 0; error != null && depth < 32; depth++, error = error.getCause())
      if (error instanceof TsaUnavailableException) return true;
    return false;
  }
}
