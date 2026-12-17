package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.JsonNode;
import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.ApiResponse;
import com.spd.mcp.api.common.BusinessException;
import java.io.IOException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

/** MCP本人资料提交入口；不接受上游地址、申请人或供应商身份参数。 */
@RestController
@RequestMapping("/api/spd-instances/{instanceId}/drug-submissions")
@RequirePermission("drugs:read")
public class DrugSubmissionController {
  private final DrugSubmissionTransport transport;
  public DrugSubmissionController(DrugSubmissionTransport transport){this.transport=transport;}
  @GetMapping("/edits/{drugId}") public Object editForm(@PathVariable String instanceId,@PathVariable long drugId){if(drugId<1)throw new BusinessException("DRUG_ID_INVALID","药品编号无效");return ApiResponse.success(transport.exchange(instanceId,"/edits/"+drugId,null,null));}
  @PostMapping("/edits/{drugId}") @RequirePermission("drugs:submit") public Object edit(@PathVariable String instanceId,@PathVariable long drugId,@RequestHeader(value="Idempotency-Key",required=false)String key,@RequestBody byte[] body){if(drugId<1)throw new BusinessException("DRUG_EDIT_INVALID","修改申请无效");return ApiResponse.success(transport.exchange(instanceId,"/edits/"+drugId,key,DrugJsonBody.read(body)));}
  @GetMapping("/edits/by-key/{key}") public Object editByKey(@PathVariable String instanceId,@PathVariable String key){if(!key.matches("[A-Za-z0-9_-]{16,100}"))throw new BusinessException("SUBMISSION_KEY_INVALID","提交号无效");return ApiResponse.success(transport.exchange(instanceId,"/edits/by-key/"+key,null,null));}
  @PostMapping @RequirePermission("drugs:submit")
  public Object submit(@PathVariable String instanceId,@RequestHeader(value="Idempotency-Key",required=false) String key,@RequestBody(required=false) byte[] draft){
    return ApiResponse.success(transport.exchange(instanceId,"",key,DrugJsonBody.read(draft)));
  }
  @PostMapping(value="/with-contract", consumes="multipart/form-data") @RequirePermission("drugs:submit")
  public Object submitWithContract(@PathVariable String instanceId,
      @RequestHeader("Idempotency-Key") String key, @RequestParam("draft") String draft,
      @RequestParam("file") MultipartFile file, @RequestParam String expiryDate,
      @RequestParam(defaultValue="") String returnDeadline, @RequestParam(required=false) Integer nearExpiryReturnMonths) throws IOException {
    return contractSubmission(instanceId, key, draft, file, expiryDate, returnDeadline, nearExpiryReturnMonths, "/with-contract");
  }

  @PostMapping(value="/{id}/resubmissions/with-contract", consumes="multipart/form-data") @RequirePermission("drugs:submit")
  public Object resubmitWithContract(@PathVariable String instanceId, @PathVariable String id,
      @RequestHeader("Idempotency-Key") String key, @RequestParam("draft") String draft,
      @RequestParam("file") MultipartFile file, @RequestParam String expiryDate,
      @RequestParam(defaultValue="") String returnDeadline, @RequestParam(required=false) Integer nearExpiryReturnMonths) throws IOException {
    validateId(id);
    return contractSubmission(instanceId, key, draft, file, expiryDate, returnDeadline, nearExpiryReturnMonths, "/" + id + "/resubmissions/with-contract");
  }

  private Object contractSubmission(String instanceId, String key, String draft, MultipartFile file,
      String expiryDate, String returnDeadline, Integer nearExpiryReturnMonths, String path) throws IOException {
    // 与独立合同上传入口共用同一套门禁，避免同一功能出现两种强度的校验。
    DrugContractRules.requireSize(file);
    String fileName = DrugContractRules.requireName(file);
    String contentType = DrugContractRules.requireType(file);
    String expiry = DrugContractRules.requireExpiry(expiryDate);
    DrugContractRules.requireDeadline(returnDeadline);
    DrugContractRules.requireNearExpiryMonths(nearExpiryReturnMonths);
    byte[] bytes = file.getBytes();
    DrugContractRules.requireDecodedSize(bytes);
    DrugContractRules.requireContent(bytes, contentType);
    // 合同字节以 multipart 原样转发，MCP 不再做 Base64 封装。
    return ApiResponse.success(transport.exchangeContractMultipart(instanceId, path, key,
        draft.getBytes(java.nio.charset.StandardCharsets.UTF_8), bytes, fileName, contentType,
        expiry, returnDeadline, nearExpiryReturnMonths, null));
  }

  @GetMapping public Object list(@PathVariable String instanceId,@RequestParam(defaultValue="1") int current,@RequestParam(defaultValue="20") int pageSize,@RequestParam(defaultValue="") String status){
    if(current<1||current>100001||pageSize<1||pageSize>100)throw new BusinessException("SUBMISSION_PAGE_INVALID","分页参数无效");
    if(!status.isEmpty()&&!java.util.Set.of("PENDING","APPROVED","IMPORTED","REJECTED","TEMPORARY_PROFILE").contains(status))throw new BusinessException("SUBMISSION_STATUS_INVALID","业务状态无效");
    return ApiResponse.success(transport.exchange(instanceId,"?page="+(current-1)+"&size="+pageSize+(status.isEmpty()?"":"&status="+status),null,null));
  }
  @GetMapping("/form-options") public Object options(@PathVariable String instanceId){return ApiResponse.success(transport.exchange(instanceId,"/form-options",null,null));}
  @PostMapping(value="/batch-preview", consumes="multipart/form-data")
  @RequirePermission("drugs:submit")
  public ResponseEntity<?> preview(@PathVariable String instanceId, @RequestParam("file") MultipartFile file) {
    int limit = 128 * 1024;
    if (file.getSize() > limit) throw new BusinessException("DRUG_PREVIEW_TOO_LARGE", "工作簿超过128KiB", HttpStatus.PAYLOAD_TOO_LARGE);
    byte[] bytes;
    try (var input = file.getInputStream()) {
      bytes = input.readNBytes(limit + 1);
    } catch (IOException exception) {
      throw new BusinessException("DRUG_PREVIEW_FILE_INVALID", "无法读取工作簿");
    }
    if (bytes.length > limit) throw new BusinessException("DRUG_PREVIEW_TOO_LARGE", "工作簿超过128KiB", HttpStatus.PAYLOAD_TOO_LARGE);
    if (bytes.length == 0) throw new BusinessException("DRUG_PREVIEW_FILE_INVALID", "工作簿为空");
    return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
        .body(ApiResponse.success(transport.preview(instanceId, bytes)));
  }
  @GetMapping("/by-key/{key}") public Object byKey(@PathVariable String instanceId,@PathVariable String key){
    if(!key.matches("[A-Za-z0-9_-]{16,100}"))throw new BusinessException("SUBMISSION_KEY_INVALID","提交号格式无效");
    return ApiResponse.success(transport.exchange(instanceId,"/by-key/"+key,null,null));
  }
  @GetMapping("/{id}") public Object get(@PathVariable String instanceId,@PathVariable String id){
    if(!id.matches("[A-Za-z0-9-]{1,36}"))throw new BusinessException("SUBMISSION_ID_INVALID","资料编号无效");
    return ApiResponse.success(transport.exchange(instanceId,"/"+id,null,null));
  }
  private void validateId(String id){if(!id.matches("[A-Za-z0-9-]{1,36}"))throw new BusinessException("SUBMISSION_ID_INVALID","资料编号无效");}
  @GetMapping("/{id}/draft") public Object draft(@PathVariable String instanceId,@PathVariable String id){validateId(id);return ApiResponse.success(transport.exchange(instanceId,"/"+id+"/draft",null,null));}
  @GetMapping("/{id}/history") public Object history(@PathVariable String instanceId,@PathVariable String id){validateId(id);return ApiResponse.success(transport.exchange(instanceId,"/"+id+"/history",null,null));}
  @PostMapping("/{id}/resubmissions") @RequirePermission("drugs:submit")
  public Object resubmit(@PathVariable String instanceId,@PathVariable String id,@RequestHeader(value="Idempotency-Key",required=false) String key,@RequestBody(required=false) byte[] body){
    validateId(id);
    return ApiResponse.success(transport.exchange(instanceId,"/"+id+"/resubmissions",key,DrugJsonBody.read(body)));
  }
}
