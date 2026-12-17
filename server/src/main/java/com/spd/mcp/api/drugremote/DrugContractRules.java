package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.JsonNode;
import com.spd.mcp.api.common.BusinessException;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.Objects;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.web.multipart.MultipartFile;

/** 合同附件的共用门禁：独立上传与随申报上传必须给出同一套结论，不能各自漂移。 */
final class DrugContractRules {
  static final long MAX_BYTES = 10L * 1024 * 1024;
  private static final Set<String> TYPES = Set.of("application/pdf", "image/png", "image/jpeg");
  /** SPD 只给错误码时的“未查到”判定；文案仅作为旧版本兼容的兜底。 */
  private static final Set<String> NOT_FOUND_CODES = Set.of("CONTRACT_UPLOAD_NOT_FOUND", "UPLOAD_RESULT_NOT_FOUND");
  private DrugContractRules() {}

  static void requireSize(MultipartFile file) {
    if (file == null || file.isEmpty() || file.getSize() > MAX_BYTES)
      throw new BusinessException("CONTRACT_SIZE_INVALID", "合同文件为空或超过10MiB", HttpStatus.PAYLOAD_TOO_LARGE);
  }

  static String requireName(MultipartFile file) {
    String name = Objects.requireNonNullElse(file.getOriginalFilename(), "");
    if (name.isBlank() || name.length() > 200 || name.matches(".*[\\p{Cntrl}/\\\\].*"))
      throw new BusinessException("CONTRACT_FILE_INVALID", "仅支持PDF、PNG、JPEG及有效文件名");
    return name;
  }

  static String requireType(MultipartFile file) {
    String type = Objects.requireNonNullElse(file.getContentType(), "");
    if (!TYPES.contains(type)) throw new BusinessException("CONTRACT_FILE_INVALID", "仅支持PDF、PNG、JPEG及有效文件名");
    return type;
  }

  static String requireExpiry(String expiry) {
    String value = Objects.requireNonNullElse(expiry, "");
    try {
      if (!value.matches("\\d{4}-\\d{2}-\\d{2}")) throw new IllegalArgumentException();
      LocalDate date = LocalDate.parse(value);
      if (!date.toString().equals(value) || date.isBefore(LocalDate.now())) throw new IllegalArgumentException();
      return value;
    } catch (RuntimeException exception) {
      throw new BusinessException("CONTRACT_EXPIRY_INVALID", "请填写有效且未到期的合同有效期");
    }
  }

  static void requireDeadline(String returnDeadline) {
    if (returnDeadline == null || returnDeadline.isEmpty()) return;
    try {
      if (!returnDeadline.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")) throw new IllegalArgumentException();
      LocalDate.parse(returnDeadline);
    } catch (RuntimeException exception) {
      throw new BusinessException("CONTRACT_RETURN_DEADLINE_INVALID", "请填写有效的合同退换货截止日期");
    }
  }

  static void requireNearExpiryMonths(Integer months) {
    if (months != null && (months < 1 || months > 120))
      throw new BusinessException("CONTRACT_RETURN_MONTHS_INVALID", "近效期提前申请月数须为 1 到 120 的整数");
  }

  /** 已声明的类型必须与文件头一致，避免把网页或脚本当作合同存档。 */
  static void requireContent(byte[] bytes, String type) {
    if (!matches(bytes, type)) throw new BusinessException("CONTRACT_FILE_INVALID", "文件内容与声明的类型不符");
  }

  static void requireDecodedSize(byte[] bytes) {
    if (bytes == null || bytes.length == 0 || bytes.length > MAX_BYTES)
      throw new BusinessException("CONTRACT_SIZE_INVALID", "合同文件为空或超过10MiB", HttpStatus.PAYLOAD_TOO_LARGE);
  }

  private static boolean matches(byte[] bytes, String type) {
    if (bytes == null) return false;
    return switch (type) {
      case "application/pdf" -> startsWith(bytes, "%PDF-".getBytes(StandardCharsets.US_ASCII));
      case "image/png" -> startsWith(bytes, new byte[]{(byte) 0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a});
      case "image/jpeg" -> bytes.length > 2 && (bytes[0] & 0xff) == 0xff && (bytes[1] & 0xff) == 0xd8 && (bytes[2] & 0xff) == 0xff;
      default -> false;
    };
  }

  private static boolean startsWith(byte[] bytes, byte[] prefix) {
    if (bytes.length < prefix.length) return false;
    for (int index = 0; index < prefix.length; index++) if (bytes[index] != prefix[index]) return false;
    return true;
  }

  static boolean notFound(JsonNode error, String legacyMessage, String message) {
    if (error != null && NOT_FOUND_CODES.contains(error.path("code").asText(""))) return true;
    return legacyMessage.equals(message);
  }
}
