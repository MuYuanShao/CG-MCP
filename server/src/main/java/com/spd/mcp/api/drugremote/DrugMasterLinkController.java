package com.spd.mcp.api.drugremote;

import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.ApiResponse;
import com.spd.mcp.api.integration.IntegrationRepository;
import com.spd.mcp.api.tenant.TenantContext;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Positive;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/spd-instances/{instanceId}/drug-master-links")
@RequirePermission("integration:manage")
public class DrugMasterLinkController {
  private final DrugMasterLinks links;
  private final IntegrationRepository instances;
  private final TenantContext tenant;
  public DrugMasterLinkController(DrugMasterLinks links,IntegrationRepository instances,TenantContext tenant) {
    this.links=links;this.instances=instances;this.tenant=tenant;
  }
  public record Save(@Positive long hospitalId,@Positive long localSupplierId,@Positive long remoteSupplierId) {}
  private long authorize(String instance) {
    long id=tenant.currentTenantId();instances.instance(id,instance,false);return id;
  }
  @GetMapping public Object read(@PathVariable String instanceId) {
    return ApiResponse.success(links.read(authorize(instanceId),instanceId));
  }
  @PutMapping public Object save(@PathVariable String instanceId,@Valid @RequestBody Save request) {
    return ApiResponse.success(links.save(authorize(instanceId),instanceId,request.hospitalId(),request.localSupplierId(),request.remoteSupplierId()));
  }
  @DeleteMapping("/suppliers/{supplierId}")
  public Object unlinkSupplier(@PathVariable String instanceId,@PathVariable long supplierId,@RequestParam long remoteSupplierId) {
    return ApiResponse.success(links.unlinkSupplier(authorize(instanceId),instanceId,supplierId,remoteSupplierId));
  }
  @DeleteMapping("/hospital/{hospitalId}")
  public Object unlinkHospital(@PathVariable String instanceId,@PathVariable long hospitalId) {
    return ApiResponse.success(links.unlinkHospital(authorize(instanceId),instanceId,hospitalId));
  }
}
