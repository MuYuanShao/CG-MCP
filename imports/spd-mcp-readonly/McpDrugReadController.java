package com.zlspd.trace.integration.mcp;

import com.zlspd.shared.common.Result;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** 供应商范围的只读门面；每个入口独立执行签名和绑定校验。 */
@RestController
@RequestMapping("/api/v1/integration/mcp/drugs")
public class McpDrugReadController {
    private final McpRequestAuthorization authorization;
    private final McpDrugReadRepository repository;
    public McpDrugReadController(McpRequestAuthorization authorization,McpDrugReadRepository repository){this.authorization=authorization;this.repository=repository;}

    /** 保留授权和资源错误的HTTP语义，避免全局处理器将其改为500。 */
    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Result<Object>> statusError(ResponseStatusException exception){
        return ResponseEntity.status(exception.getStatusCode()).body(new Result<>(false,
            "MCP_"+exception.getStatusCode().value(),exception.getReason(),null));
    }

    /** 目录按服务端绑定的供应商分页，浏览器不能指定供应商身份。 */
    @GetMapping
    public Object list(HttpServletRequest request,@RequestParam(defaultValue="") String keyword,
        @RequestParam(defaultValue="") String dosageForm,@RequestParam(defaultValue="") String productCategory,
        @RequestParam(defaultValue="0") int page,@RequestParam(defaultValue="20") int size){
        long supplier=authorization.authorize(request);
        if(page<0||page>100000||size<1||size>100||keyword.length()>100||dosageForm.length()>64||productCategory.length()>32)throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"分页或搜索条件无效");
        return Result.ok(repository.list(supplier,keyword,dosageForm,productCategory,page,size));
    }

    /** 字典筛选项仅来自可见药品目录。 */
    @GetMapping("/metadata")
    public Object metadata(HttpServletRequest request){return Result.ok(repository.metadata(authorization.authorize(request)));}

    /** 只读能力提示不能代替业务接口逐次授权。 */
    @GetMapping("/capabilities")
    public ResponseEntity<Object> capabilities(HttpServletRequest request){
        long supplier=authorization.authorize(request);
        return ResponseEntity.ok().header("Cache-Control","no-store").body(Result.ok(repository.capabilities(
            request.getHeader("x-mcp-client"),Long.parseLong(request.getHeader("x-mcp-tenant")),Long.parseLong(request.getHeader("x-mcp-user")),supplier)));
    }

    /** 未授权药品与不存在的药品均返回404，防止枚举目录。 */
    @GetMapping("/{id}")
    public Object detail(HttpServletRequest request,@PathVariable long id){
        return Result.ok(repository.detail(authorization.authorize(request),id)
            .orElseThrow(()->new ResponseStatusException(HttpStatus.NOT_FOUND,"药品不存在或未授权")));
    }

    /** 编码入口单独校验药品可见性；无编码返回空数组，未授权返回404。 */
    @GetMapping("/{id}/code-mappings")
    public Object codeMappings(HttpServletRequest request,@PathVariable long id){
        long supplier=authorization.authorize(request);
        if(repository.detail(supplier,id).isEmpty())throw new ResponseStatusException(HttpStatus.NOT_FOUND,"药品不存在或未授权");
        return Result.ok(repository.codeMappings(supplier,id));
    }
}
