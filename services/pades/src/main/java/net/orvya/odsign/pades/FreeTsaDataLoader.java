package net.orvya.odsign.pades;

import eu.europa.esig.dss.model.http.ResponseEnvelope;
import eu.europa.esig.dss.service.http.commons.TimestampDataLoader;
import java.util.concurrent.TimeUnit;
import org.apache.hc.client5.http.impl.classic.HttpClientBuilder;

/** FreeTSA: no máximo uma requisição por segundo por IP, inclusive após falhas.
 * O serviço deve operar em uma única instância por IP; réplicas exigem limitador compartilhado.
 */
final class FreeTsaDataLoader extends TimestampDataLoader {
  private static final Object LOCK = new Object();
  private static final long INTERVAL_NANOS = TimeUnit.MILLISECONDS.toNanos(1100);
  private static boolean requested;
  private static long lastFinished;

  FreeTsaDataLoader() {
    setRedirectsEnabled(false);
  }

  @Override
  protected synchronized HttpClientBuilder getHttpClientBuilder(String url) {
    return super.getHttpClientBuilder(url).disableAutomaticRetries();
  }

  @Override
  public ResponseEnvelope requestPost(String url, byte[] content, boolean includeResponseDetails,
                                      boolean includeResponseBody) {
    synchronized (LOCK) {
      while (requested) {
        long remaining = INTERVAL_NANOS - (System.nanoTime() - lastFinished);
        if (remaining <= 0) break;
        try {
          TimeUnit.NANOSECONDS.sleep(remaining);
        } catch (InterruptedException e) {
          Thread.currentThread().interrupt();
          throw new IllegalStateException("Espera pelo carimbo do tempo interrompida.", e);
        }
      }
      try {
        return super.requestPost(url, content, includeResponseDetails, includeResponseBody);
      } finally {
        requested = true;
        lastFinished = System.nanoTime();
      }
    }
  }
}
