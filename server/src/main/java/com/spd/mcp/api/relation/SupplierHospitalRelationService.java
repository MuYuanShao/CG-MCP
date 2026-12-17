package com.spd.mcp.api.relation;

import com.spd.mcp.api.tenant.TenantContext;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class SupplierHospitalRelationService {
  private final SupplierHospitalRelationRepository repository;
  private final TenantContext tenantContext;

  public SupplierHospitalRelationService(SupplierHospitalRelationRepository repository, TenantContext tenantContext) {
    this.repository = repository;
    this.tenantContext = tenantContext;
  }

  public List<Long> findSupplierIdsByHospital(long hospitalId) {
    return repository.findSupplierIdsByHospital(tenantContext.currentTenantId(), hospitalId);
  }

  public List<Long> findHospitalIdsBySupplier(long supplierId) {
    return repository.findHospitalIdsBySupplier(tenantContext.currentTenantId(), supplierId);
  }

  public Map<Long, List<Long>> findHospitalIdsBySuppliers() {
    return repository.findHospitalIdsBySuppliers(tenantContext.currentTenantId());
  }

  @Transactional
  public List<Long> replaceSuppliersForHospital(long hospitalId, List<Long> supplierIds) {
    throw new com.spd.mcp.api.common.BusinessException("COOPERATION_APPROVAL_REQUIRED","请提交医院合作申请，由SPD-Z院方审核后生效");
  }

  @Transactional
  public List<Long> replaceHospitalsForSupplier(long supplierId, List<Long> hospitalIds) {
    throw new com.spd.mcp.api.common.BusinessException("COOPERATION_APPROVAL_REQUIRED","请提交医院合作申请，由SPD-Z院方审核后生效");
  }

  @Transactional
  public Map<Long, List<Long>> replaceHospitalsForSuppliers(List<Long> supplierIds, List<Long> hospitalIds) {
    throw new com.spd.mcp.api.common.BusinessException("COOPERATION_APPROVAL_REQUIRED","批量直接授权已停用，请逐医院提交合作申请并由院方审批");
  }
}
