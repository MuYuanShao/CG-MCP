package com.zlspd.trace.integration.mcp;

import java.io.*;
import java.util.*;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.apache.poi.ss.util.CellRangeAddress;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/** 仅导出当前授权目录白名单，Excel生成及供应范围查询均留在SPD。 */
@Service
public class McpDrugExportService {
    private final McpDrugReadRepository repository;
    public McpDrugExportService(McpDrugReadRepository repository){this.repository=repository;}
    @Transactional(readOnly=true)
    public byte[] export(McpSubmissionOwner owner,String keyword,String dosage,String category) throws IOException {
        if(!repository.canExport(owner.client(),owner.tenant(),owner.user(),owner.supplier()))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN,"未获药品目录导出授权");
        if(keyword==null||dosage==null||category==null||keyword.length()>100||dosage.length()>64||category.length()>32)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"导出筛选条件无效");
        var page=repository.list(owner.supplier(),keyword,dosage,category,0,5001);
        var rows=(List<?>)page.get("content");
        if(((Number)page.get("totalElements")).longValue()>5000||rows.size()>5000)
            throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE,"导出超过5000条，请缩小筛选范围");
        String[] fields={"id","hospitalDrugCode","genericName","tradeName","dosageForm","specification","manufacturer","approvalNo","productCategory","productCategoryLabel","specialFlags","enabled"};
        String[] labels={"药品ID","院内编码","通用名","商品名","剂型","规格","生产企业","批准文号","产品类别代码","产品类别名称","特殊标识","启用标记"};
        try(var workbook=new XSSFWorkbook();var output=new ByteArrayOutputStream()){
            var sheet=workbook.createSheet("授权药品目录");var header=sheet.createRow(0);
            for(int i=0;i<labels.length;i++){header.createCell(i).setCellValue(labels[i]);sheet.setColumnWidth(i,(i==2||i==6?32:20)*256);}
            int index=1;
            for(Object raw:rows){var data=(Map<?,?>)raw;var row=sheet.createRow(index++);
                // 使用字符串单元格，不能让以等号开头的真实名称被解释成可执行公式。
                for(int i=0;i<fields.length;i++)row.createCell(i).setCellValue(Objects.toString(data.get(fields[i]),""));
            }
            sheet.createFreezePane(0,1);sheet.setAutoFilter(new CellRangeAddress(0,index-1,0,fields.length-1));
            workbook.write(output);
            if(output.size()>10*1024*1024)throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE,"导出文件超过10MiB，请缩小筛选范围");
            return output.toByteArray();
        }
    }
}
