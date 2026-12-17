package com.zlspd.trace.integration.mcp;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import jakarta.validation.Validation;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

class McpDrugBatchPreviewTest {
    @Test
    void returnsOnlyValidDraftsAndDoesNotSubmit() throws Exception {
        var submissions = mock(McpDrugSubmissionService.class);
        when(submissions.options()).thenReturn(Map.of("productCategories", List.of(Map.of("code", "CHEMICAL"))));
        try (var validation = Validation.buildDefaultValidatorFactory();
             var workbook = new XSSFWorkbook(); var output = new ByteArrayOutputStream()) {
            var sheet = workbook.createSheet();
            var header = sheet.createRow(0);
            String[] labels = {"通用名", "商品名", "规格", "生产企业", "剂型", "批准文号", "产品类别代码", "采购价"};
            for (int i = 0; i < labels.length; i++) header.createCell(i).setCellValue(labels[i]);
            fixture(sheet.createRow(1), "CHEMICAL");
            fixture(sheet.createRow(2), "DISABLED_CATEGORY");
            var formula = sheet.createRow(3);
            fixture(formula, "CHEMICAL");
            formula.getCell(7).setCellFormula("1+1");
            var emptyPrice = sheet.createRow(4);
            fixture(emptyPrice, "CHEMICAL");
            emptyPrice.removeCell(emptyPrice.getCell(7));
            var extra = sheet.createRow(5);
            fixture(extra, "CHEMICAL");
            extra.createCell(8).setCellValue("外部身份");
            workbook.write(output);
            var rows = new McpDrugBatchPreview(submissions, validation.getValidator()).preview(output.toByteArray());
            assertEquals(5, rows.size());
            assertEquals(2, rows.get(0).rowNumber());
            assertEquals(new BigDecimal("1.25"), rows.get(0).draft().purchasePrice());
            assertTrue(rows.get(0).errors().isEmpty());
            assertTrue(rows.get(1).errors().get(0).contains("启用字典"));
            assertTrue(rows.get(2).errors().get(0).contains("纯文本"));
            assertFalse(rows.get(3).errors().isEmpty());
            assertTrue(rows.get(4).errors().get(0).contains("表头之外"));
            for (var row : rows.subList(1, 5)) assertNull(row.draft());
            verify(submissions).options();
            verifyNoMoreInteractions(submissions);
        }
    }

    @Test
    void rejectsInvalidOrExcessivelyExpandedArchivesBeforeDictionaryAccess() throws Exception {
        var submissions = mock(McpDrugSubmissionService.class);
        try (var validation = Validation.buildDefaultValidatorFactory();
             var output = new ByteArrayOutputStream()) {
            var preview = new McpDrugBatchPreview(submissions, validation.getValidator());
            assertEquals(400, assertThrows(ResponseStatusException.class,
                    () -> preview.preview(new byte[] {1, 2, 3})).getStatusCode().value());
            try (var zip = new ZipOutputStream(output)) {
                zip.putNextEntry(new ZipEntry("oversized.xml"));
                byte[] chunk = new byte[8192];
                for (int i = 0; i < 513; i++) zip.write(chunk);
            }
            assertEquals(413, assertThrows(ResponseStatusException.class,
                    () -> preview.preview(output.toByteArray())).getStatusCode().value());
            verifyNoInteractions(submissions);
        }
    }

    private static void fixture(Row row, String category) {
        row.createCell(0).setCellValue("TEST ONLY");
        row.createCell(2).setCellValue("TEST SPEC");
        row.createCell(3).setCellValue("TEST MANUFACTURER");
        row.createCell(6).setCellValue(category);
        row.createCell(7).setCellValue(1.25);
    }
}
