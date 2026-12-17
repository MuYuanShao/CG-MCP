package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.ApiResponse;
import com.spd.mcp.api.common.BusinessException;
import java.util.Set;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/spd-instances/{instance}/drugs/{drugId}/supplier-confirmation")
@RequirePermission("drugs:read")
public class DrugConfirmationController {
    private final DrugSubmissionTransport transport;
    private final ObjectMapper mapper;

    public DrugConfirmationController(DrugSubmissionTransport transport,ObjectMapper mapper){
        this.transport=transport;this.mapper=mapper;
    }

    public record Confirmation(String action){}

    @GetMapping
    public Object state(@PathVariable String instance,@PathVariable long drugId){
        return ApiResponse.success(transport.exchangeCooperation(instance,path(drugId),null,null));
    }

    @PostMapping
    @RequirePermission("drugs:submit")
    public Object confirm(@PathVariable String instance,@PathVariable long drugId,
        @RequestHeader("Idempotency-Key") String key,@RequestBody Confirmation command){
        if(command==null||command.action()==null||!Set.of("DETAILS","SUPPLY").contains(command.action()))
            throw new BusinessException("DRUG_CONFIRMATION_INVALID","确认动作无效");
        return ApiResponse.success(transport.exchangeCooperation(instance,path(drugId),key,mapper.valueToTree(command)));
    }

    private String path(long drugId){
        if(drugId<1)throw new BusinessException("DRUG_ID_INVALID","药品编号无效");
        return "/drug-confirmation/"+drugId;
    }
}
