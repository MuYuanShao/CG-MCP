package com.spd.mcp.api.supplier;

import com.spd.mcp.api.common.ApiResponse;
import jakarta.validation.Valid;
import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/suppliers")
public class SupplierController {
  private final SupplierService supplierService;
  private final com.spd.mcp.api.masterdata.MasterDataController master;

  public SupplierController(SupplierService supplierService,com.spd.mcp.api.masterdata.MasterDataController master) {
    this.master=master;
    this.supplierService = supplierService;
  }

  @GetMapping
  public Object list() {
    return master.suppliers();
  }

  @com.spd.mcp.api.auth.RequirePermission("integration:manage")
  @PostMapping
  public Object create(@RequestBody com.fasterxml.jackson.databind.JsonNode request) {
    return master.createSupplier(request);
  }

  @com.spd.mcp.api.auth.RequirePermission("integration:manage")
  @PutMapping("/{id}")
  public Object update(@PathVariable long id, @RequestBody com.fasterxml.jackson.databind.JsonNode request) {
    return master.updateSupplier(id, request);
  }

  @com.spd.mcp.api.auth.RequirePermission("suppliers:delete")
  @DeleteMapping
  public ApiResponse<Map<String, Object>> delete(@RequestBody Map<String, List<Long>> request) {
    master.requireAdmin();
    List<Long> ids = request.getOrDefault("ids", List.of());
    supplierService.delete(ids);
    return ApiResponse.success(Map.of("deleted", ids.size()));
  }
}
