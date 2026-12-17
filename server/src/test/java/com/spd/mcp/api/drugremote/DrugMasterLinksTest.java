package com.spd.mcp.api.drugremote;

import com.spd.mcp.api.auth.*;
import com.spd.mcp.api.common.BusinessException;
import java.util.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class DrugMasterLinksTest {
  JdbcTemplate db=mock(JdbcTemplate.class);
  AuthContext auth=mock(AuthContext.class);
  DrugMasterLinks links=new DrugMasterLinks(db,auth);
  @BeforeEach void validMasters() {
    when(db.queryForList(startsWith("SELECT id FROM"),eq(7L),any())).thenReturn(List.of(Map.of("id",10L)));
    when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(7L,"reviewer","admin",Set.of())));
  }
  @Test void addsOnlyConfirmedMappingAndPreservesOtherHospitalRelations() {
    links.save(7,"instance-a",10,20,30);
    verify(db).update(contains("INSERT INTO spd_drug_hospital_mapping"),eq(7L),eq("instance-a"),eq(10L),eq("reviewer"));
    verify(db).update(contains("INSERT INTO spd_drug_supplier_mapping"),eq(7L),eq("instance-a"),eq(20L),eq(30L),eq("reviewer"));
    verify(db,never()).update(startsWith("INSERT IGNORE INTO biz_supplier_hospital"),any(Object[].class));
    verify(db,never()).update(startsWith("DELETE"),any(Object[].class));
    verify(db).update(contains("INSERT IGNORE INTO spd_drug_subject_binding"),eq(7L),eq(20L),eq("instance-a"),eq("instance-a"),isNull(),isNull());
  }
  @Test void repeatSaveDoesNotRewriteOwnershipOrCreateDuplicateMappings() {
    when(db.queryForList(startsWith("SELECT hospital_id"),eq(7L),eq("instance-a"))).thenReturn(List.of(Map.of("hospital_id",10L)));
    when(db.queryForList(contains("SELECT local_supplier_id,remote_supplier_id"),eq(7L),eq("instance-a"),eq(20L),eq(30L)))
        .thenReturn(List.of(Map.of("local_supplier_id",20L,"remote_supplier_id",30L)));
    links.save(7,"instance-a",10,20,30);
    verify(db,never()).update(contains("INSERT INTO spd_drug_hospital_mapping"),any(Object[].class));
    verify(db,never()).update(contains("INSERT INTO spd_drug_supplier_mapping"),any(Object[].class));
    verify(db,never()).update(startsWith("INSERT IGNORE INTO biz_supplier_hospital"),any(Object[].class));
  }
  @Test void cannotRelabelAnExistingHospital() {
    when(db.queryForList(startsWith("SELECT hospital_id"),eq(7L),eq("instance-a"))).thenReturn(List.of(Map.of("hospital_id",11L)));
    assertThatThrownBy(()->links.save(7,"instance-a",10,20,30)).isInstanceOf(BusinessException.class).hasMessageContaining("不能直接改绑");
    verify(db,never()).update(anyString(),any(Object[].class));
  }
  @Test void cannotAssignOneRemoteSupplierToAnotherLocalSupplier() {
    when(db.queryForList(contains("SELECT local_supplier_id,remote_supplier_id"),eq(7L),eq("instance-a"),eq(20L),eq(30L)))
        .thenReturn(List.of(Map.of("local_supplier_id",21L,"remote_supplier_id",30L)));
    assertThatThrownBy(()->links.save(7,"instance-a",10,20,30)).isInstanceOf(BusinessException.class).hasMessageContaining("不能直接覆盖");
    verify(db,never()).update(anyString(),any(Object[].class));
  }
  @Test void rejectsInactiveOrOtherTenantHospitalBeforeAnyWrite() {
    when(db.queryForList(startsWith("SELECT id FROM biz_hospital"),eq(7L),eq(10L))).thenReturn(List.of());
    assertThatThrownBy(()->links.save(7,"instance-a",10,20,30)).isInstanceOf(BusinessException.class).hasMessageContaining("有效的医院");
    verify(db,never()).update(anyString(),any(Object[].class));
  }
  @Test void rejectsInactiveOrOtherTenantSupplierBeforeAnyWrite() {
    when(db.queryForList(startsWith("SELECT id FROM biz_supplier"),eq(7L),eq(20L))).thenReturn(List.of());
    assertThatThrownBy(()->links.save(7,"instance-a",10,20,30)).isInstanceOf(BusinessException.class).hasMessageContaining("有效的供应商");
    verify(db,never()).update(anyString(),any(Object[].class));
  }
  @Test void rejectsOtherTenantInstanceBeforeReadingMasters() {
    when(db.queryForList(startsWith("SELECT id FROM spd_instance"),eq(7L),eq("instance-a"))).thenReturn(List.of());
    assertThatThrownBy(()->links.save(7,"instance-a",10,20,30)).isInstanceOf(BusinessException.class).hasMessage("医院实例不存在");
    verify(db,never()).queryForList(startsWith("SELECT id FROM biz_hospital"),any(Object[].class));
    verify(db,never()).update(anyString(),any(Object[].class));
  }
  @Test void unlinksExpectedSupplierAndDisablesOnlyItsInstanceBindings(){
    when(db.queryForList(contains("SELECT remote_supplier_id"),eq(Long.class),eq(7L),eq("instance-a"),eq(20L)))
      .thenReturn(List.of(30L));
    when(db.queryForObject(contains("FROM supplier_cooperation_request"),eq(Integer.class),eq(7L),eq("instance-a"),eq(20L)))
      .thenReturn(0);
    when(db.queryForObject(contains("FROM supplier_identity_change"),eq(Integer.class),eq(7L),eq(20L)))
      .thenReturn(0);
    links.unlinkSupplier(7,"instance-a",20,30);
    verify(db).update(startsWith("UPDATE spd_drug_subject_binding"),eq(7L),eq("instance-a"),eq(30L));
    verify(db).update(startsWith("DELETE FROM spd_drug_supplier_mapping"),eq(7L),eq("instance-a"),eq(20L),eq(30L));
    verify(db,never()).update(contains("biz_supplier_hospital"),any(Object[].class));
  }

  @Test void hospitalCannotBeUnlinkedWhileSupplierMappingsRemain(){
    when(db.queryForList(startsWith("SELECT hospital_id"),eq(Long.class),eq(7L),eq("instance-a"))).thenReturn(List.of(10L));
    when(db.queryForObject(startsWith("SELECT COUNT(*) FROM spd_drug_supplier_mapping"),eq(Integer.class),eq(7L),eq("instance-a"))).thenReturn(1);
    assertThatThrownBy(()->links.unlinkHospital(7,"instance-a",10)).hasMessageContaining("请先解除");
    verify(db,never()).update(anyString(),any(Object[].class));
  }
}
