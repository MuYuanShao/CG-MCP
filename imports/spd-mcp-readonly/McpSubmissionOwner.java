package com.zlspd.trace.integration.mcp;

/** 经服务间签名验证的提交归属；不以供应商相同代替用户本人归属。 */
public record McpSubmissionOwner(String client,long tenant,long user,long supplier) {
    public static McpSubmissionOwner from(McpWriteAuthorization.Subject subject){
        return new McpSubmissionOwner(subject.clientId(),subject.tenantId(),subject.userId(),subject.supplierId());
    }
}
