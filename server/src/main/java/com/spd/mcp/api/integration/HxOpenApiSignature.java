package com.spd.mcp.api.integration;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.HexFormat;
import java.util.Locale;

/** Signature for the HX OpenAPI document's SHA256 header example. */
final class HxOpenApiSignature {
  private static final DateTimeFormatter TIMESTAMP =
      DateTimeFormatter.ofPattern("yyyyMMddHHmmss", Locale.ROOT).withZone(ZoneOffset.ofHours(8));

  private HxOpenApiSignature() {}

  static String timestamp(Instant instant) {
    return TIMESTAMP.format(instant);
  }

  static String sign(String apiKey, String secretKey, String timestamp) {
    String canonical = "ApiKey=" + apiKey + "&SignType=SHA256&Timestamp=" + timestamp + "&SecretKey=" + secretKey;
    try {
      return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
          .digest(canonical.getBytes(StandardCharsets.UTF_8)));
    } catch (NoSuchAlgorithmException ex) {
      throw new IllegalStateException("SHA-256 unavailable", ex);
    }
  }
}
