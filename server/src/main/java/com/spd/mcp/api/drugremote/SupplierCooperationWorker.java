package com.spd.mcp.api.drugremote;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
/** 自动核实审批结果；可停用和调整间隔，不依赖浏览器持续打开。 */
@Component public class SupplierCooperationWorker {
 private final SupplierCooperationService service;private final boolean enabled;
 public SupplierCooperationWorker(SupplierCooperationService service,@Value("${app.cooperation.reconcile-enabled:true}")boolean enabled){this.service=service;this.enabled=enabled;}
 @Scheduled(fixedDelayString="${app.cooperation.reconcile-delay-ms:15000}") public void tick(){if(enabled)service.reconcile();}
}
