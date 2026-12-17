package com.spd.mcp.api.drugremote;

import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.integration.IntegrationRepository;
import com.spd.mcp.api.tenant.TenantContext;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;

class DrugAccessControllerTest {
  @Test
  void rejectsUnapprovedRemoteAddressBeforeWriting() {
    JdbcTemplate db = mock(JdbcTemplate.class);
    IntegrationRepository instances = mock(IntegrationRepository.class);
    TenantContext tenant = mock(TenantContext.class);
    when(tenant.currentTenantId()).thenReturn(1L);
    var controller = new DrugAccessController(db, instances, tenant, "http://localhost:8080");
    assertThatThrownBy(() -> controller.saveConfig("hospital", new DrugAccessController.AccessConfig(
        "http://169.254.169.254", "mcp", "SPD_DRUG_TEST_SECRET", true)))
        .isInstanceOf(BusinessException.class).hasMessage("药品接口地址不在部署白名单中");
    verify(instances).instance(1L, "hospital", false);
    verifyNoInteractions(db);
  }

  @Test
  void rejectsUnknownTenantUserBeforeBinding() {
    JdbcTemplate db = mock(JdbcTemplate.class);
    IntegrationRepository instances = mock(IntegrationRepository.class);
    TenantContext tenant = mock(TenantContext.class);
    when(tenant.currentTenantId()).thenReturn(1L);
    when(db.queryForObject(anyString(), eq(Integer.class), eq(1L), eq(42L))).thenReturn(0);
    var controller = new DrugAccessController(db, instances, tenant, "http://localhost:8080");
    assertThatThrownBy(() -> controller.saveBinding("hospital", 42L,
        new DrugAccessController.SubjectBinding(12L, true)))
        .isInstanceOf(BusinessException.class).hasMessage("当前租户中不存在该用户");
    verify(db, never()).update(anyString(), any(Object[].class));
  }
}
