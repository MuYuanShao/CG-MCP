package com.spd.mcp.api.drugremote;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
/** 供货投递不依赖浏览器，租约与冻结原号存数据库；测试可关闭独立任务。 */
@Component public class DrugSupplyWorker {
 private final DrugSupplyService service;private final boolean enabled;
 public DrugSupplyWorker(DrugSupplyService service,@Value("${app.supply.worker-enabled:true}")boolean enabled){this.service=service;this.enabled=enabled;}
 @Scheduled(fixedDelayString="${app.supply.worker-delay-ms:2000}") public void tick(){if(enabled)service.reconcile();}
 @Scheduled(fixedDelayString="${app.supply.inbound-worker-delay-ms:15000}")
 public void inboundResults(){if(enabled)service.reconcileInboundResults();}
}
