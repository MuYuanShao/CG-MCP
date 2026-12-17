package com.zlspd.trace.integration.mcp;

import jakarta.validation.Validator;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.zip.ZipInputStream;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.ss.usermodel.DateUtil;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.xssf.usermodel.XSSFCell;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** 将供应商工作簿转换成单条申请草稿，只检查字段和现行产品类别。 */
@Service
public class McpDrugBatchPreview {
    static final int MAX_FILE_BYTES = 128 * 1024;
    private static final int MAX_EXPANDED_BYTES = 4 * 1024 * 1024;
    private static final List<String> HEADERS = List.of(
            "通用名", "商品名", "规格", "生产企业", "剂型", "批准文号", "产品类别代码", "采购价");
    private final McpDrugSubmissionService submissions;
    private final Validator validator;

    public McpDrugBatchPreview(McpDrugSubmissionService submissions, Validator validator) {
        this.submissions = submissions;
        this.validator = validator;
    }

    public record PreviewRow(int rowNumber, List<String> errors, McpDrugSubmissionService.Draft draft) {}

    public List<PreviewRow> preview(byte[] bytes) {
        if (bytes.length > MAX_FILE_BYTES) {
            throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE, "工作簿超过128KiB");
        }
        try {
            checkArchive(bytes);
            try (var workbook = openWorkbook(bytes)) {
                if (workbook.getNumberOfSheets() != 1) throw invalid("工作簿应只有一个工作表");
                var sheet = workbook.getSheetAt(0);
                if (sheet.getLastRowNum() > 100) throw invalid("最多支持100行药品资料");
                if (sheet.getNumMergedRegions() > 0) throw invalid("请取消工作表中的合并单元格");
                Row header = sheet.getRow(0);
                if (header == null || header.getLastCellNum() != HEADERS.size()) throw invalid("请使用页面提供的八列表头");
                for (int i = 0; i < HEADERS.size(); i++) {
                    if (!HEADERS.get(i).equals(text(header, i))) throw invalid("请使用页面提供的八列表头");
                }
                Set<String> categories = ((List<?>) submissions.options().get("productCategories")).stream()
                        .map(row -> ((Map<?, ?>) row).get("code").toString())
                        .collect(java.util.stream.Collectors.toUnmodifiableSet());
                List<PreviewRow> rows = new ArrayList<>();
                for (int index = 1; index <= sheet.getLastRowNum(); index++) {
                    Row row = sheet.getRow(index);
                    if (row == null || !hasValues(row)) continue;
                    rows.add(previewRow(row, categories));
                }
                if (rows.isEmpty()) throw invalid("工作表没有药品资料");
                return rows;
            }
        } catch (ResponseStatusException exception) {
            throw exception;
        } catch (IOException | IllegalArgumentException exception) {
            throw invalid("无法读取工作簿，请保存为标准 XLSX");
        }
    }

    private PreviewRow previewRow(Row row, Set<String> categories) {
        try {
            for (var cell : row) {
                if (cell.getColumnIndex() >= HEADERS.size() && cell.getCellType() != CellType.BLANK) {
                    throw new IllegalArgumentException("存在表头之外的资料列");
                }
            }
            var draft = new McpDrugSubmissionService.Draft(text(row, 0), text(row, 1), text(row, 2),
                    text(row, 3), text(row, 4), text(row, 5), text(row, 6), null, null, price(row));
            List<String> errors = new ArrayList<>();
            if (!validator.validate(draft).isEmpty()) errors.add("请检查通用名、规格、生产企业及采购价，并确认字段长度");
            if (!draft.productCategory().isEmpty() && !categories.contains(draft.productCategory())) {
                errors.add("产品类别代码不在当前启用字典中");
            }
            return new PreviewRow(row.getRowNum() + 1, errors, errors.isEmpty() ? draft : null);
        } catch (IllegalArgumentException exception) {
            return new PreviewRow(row.getRowNum() + 1, List.of(exception.getMessage()), null);
        }
    }

    private static String text(Row row, int column) {
        var cell = row.getCell(column, Row.MissingCellPolicy.RETURN_BLANK_AS_NULL);
        if (cell == null) return "";
        if (cell.getCellType() != CellType.STRING) throw new IllegalArgumentException(HEADERS.get(column) + "请填写纯文本");
        return cell.getStringCellValue().strip();
    }

    private static BigDecimal price(Row row) {
        var cell = row.getCell(7, Row.MissingCellPolicy.RETURN_BLANK_AS_NULL);
        if (cell == null) return null;
        if (cell.getCellType() == CellType.NUMERIC && DateUtil.isCellDateFormatted(cell)) {
            throw new IllegalArgumentException("采购价不能使用日期格式");
        }
        String value = cell.getCellType() == CellType.NUMERIC ? ((XSSFCell) cell).getRawValue() : text(row, 7);
        if (value == null || value.isEmpty()) return null;
        try {
            if (value.length() > 32) throw new NumberFormatException();
            BigDecimal result = new BigDecimal(value);
            if (result.scale() < -10 || result.scale() > 16) throw new NumberFormatException();
            return result.stripTrailingZeros();
        } catch (NumberFormatException exception) {
            throw new IllegalArgumentException("采购价格式无效");
        }
    }

    private static boolean hasValues(Row row) {
        for (var cell : row) {
            if (cell.getCellType() != CellType.BLANK
                    && (cell.getCellType() != CellType.STRING || !cell.getStringCellValue().isBlank())) return true;
        }
        return false;
    }

    private static XSSFWorkbook openWorkbook(byte[] bytes) {
        try {
            return new XSSFWorkbook(new ByteArrayInputStream(bytes));
        } catch (IOException | RuntimeException exception) {
            throw invalid("无法读取工作簿，请保存为标准 XLSX");
        }
    }

    /** 在打开工作簿前限制压缩包条目数量和总解压体积。 */
    private static void checkArchive(byte[] bytes) throws IOException {
        try (var zip = new ZipInputStream(new ByteArrayInputStream(bytes))) {
            int entries = 0;
            int expanded = 0;
            byte[] buffer = new byte[4096];
            for (var entry = zip.getNextEntry(); entry != null; entry = zip.getNextEntry()) {
                if (++entries > 64) throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE, "工作簿条目过多");
                if (entry.getName().startsWith("xl/externalLinks/") || entry.getName().endsWith("vbaProject.bin")) {
                    throw invalid("请移除工作簿中的外部链接和宏");
                }
                for (int read; (read = zip.read(buffer)) != -1;) {
                    expanded += read;
                    if (expanded > MAX_EXPANDED_BYTES) {
                        throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE, "工作簿解压后超过4MiB");
                    }
                }
            }
            if (entries == 0) throw invalid("请选择 XLSX 工作簿");
        }
    }

    private static ResponseStatusException invalid(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }
}
