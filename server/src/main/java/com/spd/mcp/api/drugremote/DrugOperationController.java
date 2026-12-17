package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.JsonNode;
import com.spd.mcp.api.auth.AuthContext;
import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.ApiResponse;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.tenant.TenantContext;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/spd-instances/{instanceId}/drug-operations")
@RequirePermission("drugs:read")
public class DrugOperationController {
  private final DrugOperationJournal journal;
  private final DrugSubmissionTransport submissions;
  private final DrugContractUploadTransport contracts;
  private final AuthContext auth;
  private final TenantContext tenant;

  public DrugOperationController(DrugOperationJournal journal, DrugSubmissionTransport submissions,
      DrugContractUploadTransport contracts, AuthContext auth, TenantContext tenant) {
    this.journal = journal;
    this.submissions = submissions;
    this.contracts = contracts;
    this.auth = auth;
    this.tenant = tenant;
  }

  @GetMapping
  public ResponseEntity<?> list(@PathVariable String instanceId, @RequestParam(defaultValue = "1") int page) {
    if (page < 1 || page > 100000) {
      throw new BusinessException("DRUG_OPERATION_PAGE_INVALID", "分页参数无效");
    }
    submissions.scope(instanceId,false);
    var rows = journal.find(tenant.currentTenantId(), instanceId, username(), null, (page - 1) * 20);
    var items = rows.stream().limit(20).map(DrugOperationJournal.OwnedOperation::item).toList();
    return ResponseEntity.ok().cacheControl(CacheControl.noStore())
        .body(ApiResponse.success(Map.of("items", items, "hasMore", rows.size() > 20 && page < 100000)));
  }

  public record Receipt(boolean accepted, String businessStatus, Boolean available, JsonNode editDetails) {}

  @PostMapping("/{id}/reconcile")
  public ResponseEntity<?> reconcile(@PathVariable String instanceId, @PathVariable UUID id) {
    var operation = journal.find(tenant.currentTenantId(), instanceId, username(), id.toString(), 0)
        .stream().findFirst().orElseThrow(() -> new BusinessException(
            "DRUG_OPERATION_NOT_FOUND", "未找到本人操作记录", HttpStatus.NOT_FOUND));
    var item = operation.item();
    JsonNode receipt;
    if(item.kind()==DrugOperationJournal.Kind.EDIT){
      receipt=submissions.exchange(instanceId,"/edits/by-key/"+item.requestKey(),null,null,operation.scope());
    } else if (item.kind() == DrugOperationJournal.Kind.SUBMISSION) {
      receipt = submissions.exchange(instanceId, "/by-key/" + item.requestKey(), null, null, operation.scope());
    } else {
      receipt = contracts.exchange(instanceId, item.drugId(), item.requestKey(), null, null, operation.scope());
    }
    String keyField = item.kind() != DrugOperationJournal.Kind.CONTRACT_UPLOAD ? "submissionKey" : "uploadKey";
    if (!item.requestKey().equals(receipt.path(keyField).asText()) || !receipt.path("accepted").isBoolean()) {
      throw new BusinessException("DRUG_OPERATION_RECEIPT_INVALID", "SPD回执无法核实", HttpStatus.BAD_GATEWAY);
    }
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ApiResponse.success(new Receipt(
        receipt.path("accepted").booleanValue(), receipt.path("businessStatus").asText(null),
        receipt.path("available").isBoolean() ? receipt.path("available").booleanValue() : null,
        item.kind()==DrugOperationJournal.Kind.EDIT?receipt:null)));
  }

  private String username() {
    var user = auth.currentUser().orElseThrow(() ->
        new BusinessException("AUTH_REQUIRED", "请先登录", HttpStatus.UNAUTHORIZED));
    if (!user.permissions().contains("drugs:read")) {
      throw new BusinessException("PERMISSION_DENIED", "无药品查询权限", HttpStatus.FORBIDDEN);
    }
    return user.username();
  }
}
