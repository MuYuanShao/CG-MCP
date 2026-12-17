package com.spd.mcp.api.integration;

import java.time.Instant;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

class HxOpenApiSignatureTest {
  @Test
  void formatsGatewayTimeAtUtcPlusEightAndSignsDocumentHeaders() {
    String timestamp = HxOpenApiSignature.timestamp(Instant.parse("2026-12-01T02:30:00Z"));
    assertEquals("20261201103000", timestamp);
    assertEquals("69d546d68656c7393fc89f79d15fef267f397bba16642e783adccf6106508bbc",
        HxOpenApiSignature.sign("example-key", "example-secret", timestamp));
  }
}
