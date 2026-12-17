package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.spd.mcp.api.auth.AuthContext;
import com.spd.mcp.api.auth.AuthenticatedUser;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.license.LicenseController;
import com.spd.mcp.api.license.LicenseFileStorage;
import com.spd.mcp.api.tenant.TenantContext;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class TypedLicenseUploadPermissionTest {
  @TempDir Path directory;

  @Test
  void supplierCanSavePackageInsertWithoutLegacyAdministratorAccess() throws Exception {
    var db = mock(JdbcTemplate.class);
    var auth = mock(AuthContext.class);
    var remote = mock(DrugRemoteQueryController.class);
    var mapper = new ObjectMapper();
    when(auth.currentUser()).thenReturn(Optional.of(
        new AuthenticatedUser(1L, "supplier-user", "supplier", Set.of("drugs:read", "drugs:submit"))));
    when(db.queryForList(anyString(), eq(Long.class), eq(1L), eq("supplier-user"), anyString()))
        .thenReturn(List.of(10L));
    var binding = Map.<String, Object>of("user_id", 10L, "supplier_id", 12L);
    when(remote.subjectConfig("hospital")).thenReturn(binding);
    when(remote.snapshotSourceKey(binding)).thenReturn("a".repeat(64));
    when(remote.licenseDrug("hospital", 153L, binding)).thenReturn(mapper.createObjectNode().put("genericName", "Test"));
    var storage = new LicenseFileStorage(directory.toString());
    var controller = new TypedLicenseDraftController(db, new TenantContext(1L), auth, remote, null, null,
        mapper, storage, directory.toString());
    var file = new MockMultipartFile("file", "insert.pdf", "application/pdf", "%PDF-test".getBytes());
    controller.create("PACKAGE_INSERT", new TypedLicenseDraftController.Draft(
        "hospital", 153L, "TEST-INSERT", null, LocalDate.of(2030, 1, 1), null), file);
    verify(remote).licenseDrug("hospital", 153L, binding);
    try (var files = Files.list(directory)) {
      assertEquals(1, files.count());
    }
    assertThrows(BusinessException.class, () -> new LicenseController(null, auth, storage).upload(file));
  }
}
