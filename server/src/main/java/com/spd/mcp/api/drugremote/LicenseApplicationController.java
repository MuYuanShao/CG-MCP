package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.ApiResponse;
import com.spd.mcp.api.common.BusinessException;
import java.io.IOException;
import java.util.Base64;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/spd-instances/{instance}/license-applications")
@RequirePermission("drugs:read")
public class LicenseApplicationController {
    private final DrugSubmissionTransport transport;
    private final ObjectMapper mapper;

    public LicenseApplicationController(DrugSubmissionTransport transport,ObjectMapper mapper) {
        this.transport=transport;
        this.mapper=mapper;
    }

    public record Application(String drugId,String licenseType,String licenseNo,String issueDate,String expiryDate) {}

    @GetMapping
    public Object list(@PathVariable String instance) {
        transport.cooperationScope(instance,false);
        return ApiResponse.success(transport.exchangeCooperation(instance,"/license-submissions",null,null));
    }

    @PostMapping(consumes=MediaType.MULTIPART_FORM_DATA_VALUE)
    @RequirePermission("drugs:submit")
    public Object submit(@PathVariable String instance,@RequestHeader("Idempotency-Key") String key,
        @RequestPart Application application,@RequestPart MultipartFile file) throws IOException {
        transport.cooperationScope(instance,true);
        if(file.isEmpty()||file.getSize()>10*1024*1024)
            throw new BusinessException("LICENSE_FILE_INVALID","请上传不超过 10 MiB 的 PDF 文件");
        var body=mapper.valueToTree(application);
        if(!(body instanceof com.fasterxml.jackson.databind.node.ObjectNode object))
            throw new BusinessException("LICENSE_APPLICATION_INVALID","请填写证照资料");
        object.put("fileName",file.getOriginalFilename());
        object.put("content",Base64.getEncoder().encodeToString(file.getBytes()));
        return ApiResponse.success(transport.exchangeCooperation(instance,"/license-submissions",key,object));
    }
}
