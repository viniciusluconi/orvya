package net.orvya.odsign.pades;

import static org.junit.jupiter.api.Assertions.*;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;

class FreeTsaDataLoaderTest {
  @Test
  void serializaInstanciasConcorrentesEEsperaMesmoAposFalhaSemRetentativa() throws Exception {
    List<Long> received = java.util.Collections.synchronizedList(new ArrayList<>());
    HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext("/tsr", exchange -> {
      received.add(System.nanoTime());
      byte[] body = new byte[] { 1, 2, 3 };
      // 503 normalmente aciona retentativa HTTP; aqui deve contar uma única requisição.
      exchange.sendResponseHeaders(received.size() == 1 ? 503 : 200, body.length);
      exchange.getResponseBody().write(body);
      exchange.close();
    });
    server.start();
    try (var pool = Executors.newFixedThreadPool(3)) {
      String url = "http://127.0.0.1:" + server.getAddress().getPort() + "/tsr";
      var calls = new ArrayList<java.util.concurrent.Future<byte[]>>();
      for (int i = 0; i < 3; i++) calls.add(pool.submit(() -> new FreeTsaDataLoader().post(url, new byte[] { 0 })));
      int failures = 0;
      for (var call : calls) {
        try { assertArrayEquals(new byte[] { 1, 2, 3 }, call.get(15, TimeUnit.SECONDS)); }
        catch (java.util.concurrent.ExecutionException e) { failures++; }
      }
      assertEquals(1, failures);
      assertEquals(3, received.size(), "Falhas não podem provocar retentativas HTTP fora do limitador.");
      for (int i = 1; i < received.size(); i++)
        assertTrue(received.get(i) - received.get(i - 1) >= TimeUnit.SECONDS.toNanos(1), "Intervalo mínimo de um segundo entre chamadas.");
    } finally { server.stop(0); }
  }
}
