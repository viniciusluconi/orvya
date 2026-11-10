package net.orvya.odsign.pades;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Map;
import org.junit.jupiter.api.Test;

class ServiceTokenTest {
  @Test
  void semTokenConfiguradoMantemOComportamentoAtual() {
    assertNull(Main.serviceToken(Map.of("PADES_SERVICE_TOKEN", "  ")));
    assertTrue(Main.serviceAuthorized(null, null));
  }

  @Test
  void comTokenConfiguradoExigeOValorExato() {
    assertEquals("segredo", Main.serviceToken(Map.of("PADES_SERVICE_TOKEN", " segredo\n")));
    assertTrue(Main.serviceAuthorized("segredo", "segredo"));
    assertFalse(Main.serviceAuthorized("segredo", null));
    assertFalse(Main.serviceAuthorized("segredo", "outro"));
  }
}
