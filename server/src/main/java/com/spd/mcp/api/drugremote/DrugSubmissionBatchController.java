package com.spd.mcp.api.drugremote;

import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.ApiResponse;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/spd-instances/{instanceId}/drug-submission-batch")
@RequirePermission("drugs:read")
public class DrugSubmissionBatchController {
  private final DrugSubmissionBatch batches;

  DrugSubmissionBatchController(DrugSubmissionBatch batches) {
    this.batches = batches;
  }

  @GetMapping
  public ResponseEntity<?> get(@PathVariable String instanceId) {
    return response(batches.get(instanceId));
  }

  @PostMapping
  @RequirePermission("drugs:submit")
  public ResponseEntity<?> prepare(@PathVariable String instanceId,
      @RequestBody List<DrugSubmissionBatch.Draft> drafts) {
    return response(batches.prepare(instanceId, drafts));
  }

  @PostMapping("/advance")
  @RequirePermission("drugs:submit")
  public ResponseEntity<?> advance(@PathVariable String instanceId, @RequestHeader("If-Match") String revision) {
    return response(batches.step(instanceId, revision, false));
  }

  @PostMapping("/reconcile")
  public ResponseEntity<?> reconcile(@PathVariable String instanceId, @RequestHeader("If-Match") String revision) {
    return response(batches.step(instanceId, revision, true));
  }

  @PostMapping("/cancel")
  public ResponseEntity<?> cancel(@PathVariable String instanceId, @RequestHeader("If-Match") String revision) {
    return response(batches.cancel(instanceId, revision));
  }

  @DeleteMapping
  public ResponseEntity<?> clear(@PathVariable String instanceId, @RequestHeader("If-Match") String revision) {
    return response(batches.clear(instanceId, revision));
  }

  private ResponseEntity<?> response(DrugSubmissionBatch.Batch batch) {
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ApiResponse.success(batch));
  }
}
