package com.zlspd.trace.integration.mcp;

import java.io.ByteArrayInputStream;
import java.util.*;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.apache.poi.ss.usermodel.CellType;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/** 导出范围参数、公式文本、授权拒绝和完整导出上限隔离测试。 */
class McpDrugExportServiceTest {
    private final McpDrugReadRepository repository=mock(McpDrugReadRepository.class);
    private final McpDrugExportService service=new McpDrugExportService(repository);
    private final McpSubmissionOwner owner=new McpSubmissionOwner("test-client",1,1003,23);
    private void allow(){when(repository.canExport("test-client",1,1003,23)).thenReturn(true);}
    @Test void readPermissionAloneCannotExport(){
        assertEquals(403,assertThrows(ResponseStatusException.class,()->service.export(owner,"","","")).getStatusCode().value());
        verify(repository,never()).list(anyLong(),anyString(),anyString(),anyString(),anyInt(),anyInt());
    }
    @Test void scopedFilteredRowsAreLiteralStrings() throws Exception {
        allow();when(repository.list(23,"测试&名称","片剂","TEST",0,5001)).thenReturn(Map.of("totalElements",1L,"content",List.of(Map.of("id",49,"genericName","=HYPERLINK(\"test\")","productCategoryLabel","真实字典名称"))));
        try(var book=new XSSFWorkbook(new ByteArrayInputStream(service.export(owner,"测试&名称","片剂","TEST")))){
            var sheet=book.getSheetAt(0);assertEquals(1,sheet.getLastRowNum());
            assertEquals(CellType.STRING,sheet.getRow(1).getCell(2).getCellType());assertEquals("=HYPERLINK(\"test\")",sheet.getRow(1).getCell(2).getStringCellValue());
            assertEquals("真实字典名称",sheet.getRow(1).getCell(9).getStringCellValue());assertEquals(12,sheet.getRow(0).getLastCellNum());
        }
    }
    @Test void tooManyRowsAreRejectedRatherThanTruncated(){
        allow();when(repository.list(23,"","","",0,5001)).thenReturn(Map.of("totalElements",5001L,"content",List.of()));
        assertEquals(413,assertThrows(ResponseStatusException.class,()->service.export(owner,"","","")).getStatusCode().value());
    }
    @Test void emptyScopeStillProducesValidHeaderOnlyWorkbook() throws Exception {
        allow();when(repository.list(23,"","","",0,5001)).thenReturn(Map.of("totalElements",0L,"content",List.of()));
        try(var book=new XSSFWorkbook(new ByteArrayInputStream(service.export(owner,"","","")))){assertEquals(0,book.getSheetAt(0).getLastRowNum());assertEquals("药品ID",book.getSheetAt(0).getRow(0).getCell(0).getStringCellValue());}
    }
    @Test void invalidFilterDoesNotQueryDrugs(){allow();assertEquals(400,assertThrows(ResponseStatusException.class,()->service.export(owner,"x".repeat(101),"","")).getStatusCode().value());verify(repository,never()).list(anyLong(),anyString(),anyString(),anyString(),anyInt(),anyInt());}
}
