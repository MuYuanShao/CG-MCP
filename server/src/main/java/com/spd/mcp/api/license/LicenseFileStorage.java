package com.spd.mcp.api.license;

import com.spd.mcp.api.common.BusinessException;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

@Service
public class LicenseFileStorage {
  private static final long MAX_UPLOAD_SIZE = 10L * 1024L * 1024L;
  private static final Set<String> ALLOWED_FILE_TYPES = Set.of(
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
      "application/pdf"
  );

  private final Path licenseUploadDir;

  public LicenseFileStorage(@Value("${app.upload.license-dir:uploads/licenses}") String licenseUploadDir) {
    this.licenseUploadDir = Path.of(licenseUploadDir).toAbsolutePath().normalize();
  }

  public LicenseUploadResponse upload(MultipartFile file) {
    validateUploadFile(file);
    try {
      Files.createDirectories(licenseUploadDir);
      String extension = extension(file.getOriginalFilename(), file.getContentType());
      String filename = UUID.randomUUID() + extension;
      Path target = licenseUploadDir.resolve(filename).normalize();
      if (!target.startsWith(licenseUploadDir)) {
        throw new BusinessException("INVALID_FILE_NAME", "文件名不合法");
      }
      file.transferTo(target);
      return new LicenseUploadResponse(
          "/uploads/licenses/" + filename,
          file.getOriginalFilename(),
          file.getSize(),
          file.getContentType());
    } catch (IOException exception) {
      throw new BusinessException("UPLOAD_FAILED", "证照文件上传失败");
    }
  }

  private static void validateUploadFile(MultipartFile file) {
    if (file == null || file.isEmpty()) {
      throw new BusinessException("EMPTY_FILE", "请选择要上传的证照文件");
    }
    if (file.getSize() > MAX_UPLOAD_SIZE) {
      throw new BusinessException("FILE_TOO_LARGE", "文件大小不能超过 10 MB");
    }
    String contentType = file.getContentType();
    if (contentType == null || !ALLOWED_FILE_TYPES.contains(contentType.toLowerCase())) {
      throw new BusinessException("UNSUPPORTED_FILE_TYPE", "仅支持 JPG、PNG、WEBP、GIF 图片或 PDF 文件");
    }
  }

  private static String extension(String originalFilename, String contentType) {
    if (originalFilename != null) {
      int index = originalFilename.lastIndexOf('.');
      if (index >= 0 && index < originalFilename.length() - 1) {
        String suffix = originalFilename.substring(index).toLowerCase();
        if (Set.of(".jpg", ".jpeg", ".png", ".webp", ".gif", ".pdf").contains(suffix)) {
          return suffix;
        }
      }
    }
    return switch (contentType == null ? "" : contentType.toLowerCase()) {
      case "image/png" -> ".png";
      case "image/webp" -> ".webp";
      case "image/gif" -> ".gif";
      case "application/pdf" -> ".pdf";
      default -> ".jpg";
    };
  }
}
