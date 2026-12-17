package com.zlspd.trace.integration.mcp;

import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** 只处理本接入创建的对象清理任务，不扫描或删除其他合同文件。 */
@Component
public class McpContractCleanupWorker {
    private final McpContractCleanupQueue queue;
    public McpContractCleanupWorker(McpContractCleanupQueue queue){this.queue=queue;}
    @Scheduled(fixedDelayString="${mcp.contract-cleanup.delay-ms:60000}",initialDelayString="${mcp.contract-cleanup.initial-delay-ms:60000}")
    public void retry(){for(String upload:queue.pending()){try{queue.resolve(upload);}catch(RuntimeException ignored){/* 数据库暂不可用时保留持久任务，下轮重试。 */}}}
}
