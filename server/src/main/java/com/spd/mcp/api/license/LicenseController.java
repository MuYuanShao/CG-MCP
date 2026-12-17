package com.spd.mcp.api.license;

import com.spd.mcp.api.auth.AuthContext;
import com.spd.mcp.api.common.ApiResponse;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.common.TextWorkbook;
import java.nio.charset.StandardCharsets;
import java.util.Objects;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import jakarta.validation.Valid;
import java.io.IOException;
import java.time.LocalDate;
import java.util.List;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Positive;
import java.util.Map;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/licenses")
public class LicenseController {
  private final LicenseService licenseService;
  private final AuthContext auth;
  private final LicenseFileStorage uploads;

  public LicenseController(
      LicenseService licenseService,
      AuthContext auth,
      LicenseFileStorage uploads
  ) {
    this.licenseService = licenseService;
    this.auth = auth;
    this.uploads = uploads;
  }

  @GetMapping
  public ApiResponse<List<LicenseDto>> search(
      @RequestParam(required = false) String licenseType,
      @RequestParam(required = false) String productName,
      @RequestParam(required = false) String manufacturer,
      @RequestParam(required = false) String registrationNo,
      @RequestParam(required = false) String contractCode,
      @RequestParam(required = false) String licenseCode
  ) {
    LegacyLicenseAccess.require(auth, "licenses:view");
    return ApiResponse.success(licenseService.search(new LicenseSearchRequest(
        licenseType,
        productName,
        manufacturer,
        registrationNo,
        contractCode,
        licenseCode)));
  }

  @GetMapping("/export")
  public ResponseEntity<byte[]> export(
      @RequestParam(required = false) String licenseType,
      @RequestParam(required = false) String productName,
      @RequestParam(required = false) String manufacturer,
      @RequestParam(required = false) String registrationNo,
      @RequestParam(required = false) String contractCode,
      @RequestParam(required = false) String licenseCode
  ) throws IOException {
    LegacyLicenseAccess.require(auth, "licenses:view");
    var records = licenseService.search(new LicenseSearchRequest(
        licenseType, productName, manufacturer, registrationNo, contractCode, licenseCode));
    var rows = records.stream().map(record -> List.of(
        Objects.toString(record.licenseCode(), ""), Objects.toString(record.licenseName(), ""),
        Objects.toString(record.licenseType(), ""), Objects.toString(record.relatedProduct(), ""),
        Objects.toString(record.hospitalName(), ""), Objects.toString(record.issueDate(), ""),
        Objects.toString(record.expiryDate(), ""), Objects.toString(record.remark(), ""))).toList();
    var bytes = TextWorkbook.write("证照",
        List.of("证照编码", "证照名称", "证照分类", "关联商品", "医院名称", "开始日期", "结束日期", "备注"), rows);
    return ResponseEntity.ok()
        .contentType(MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
        .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
            .filename("证照查询结果.xlsx", StandardCharsets.UTF_8).build().toString())
        .header(HttpHeaders.CACHE_CONTROL, "no-store").body(bytes);
  }

  @PostMapping
  public ApiResponse<LicenseDto> create(@Valid @RequestBody LicenseRequest request) {
    LegacyLicenseAccess.require(auth, "licenses:create");
    return ApiResponse.success(licenseService.create(request));
  }

  @PutMapping("/{id}")
  public ApiResponse<LicenseDto> update(@PathVariable long id, @Valid @RequestBody LicenseRequest request) {
    LegacyLicenseAccess.require(auth, "licenses:edit");
    return ApiResponse.success(licenseService.update(id, request));
  }

  public record BatchUpdate(@NotEmpty List<@Positive Long> ids, LocalDate expiryDate, String remark) {}

  @PutMapping("/batch")
  public ApiResponse<List<LicenseDto>> updateBatch(@Valid @RequestBody BatchUpdate request) {
    LegacyLicenseAccess.require(auth, "licenses:edit");
    return ApiResponse.success(licenseService.updateBatch(request.ids(), request.expiryDate(), request.remark()));
  }

  @DeleteMapping
  public ApiResponse<Map<String, Object>> delete(@RequestBody Map<String, List<Long>> request) {
    LegacyLicenseAccess.require(auth, "licenses:delete");
    List<Long> ids = request.getOrDefault("ids", List.of());
    licenseService.delete(ids);
    return ApiResponse.success(Map.of("deleted", ids.size()));
  }

  @PostMapping(value = "/upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
  public ApiResponse<LicenseUploadResponse> upload(@RequestParam("file") MultipartFile file) {
    LegacyLicenseAccess.require(auth, "licenses:upload");
    return ApiResponse.success(uploads.upload(file));
  }
}
