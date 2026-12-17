package com.spd.mcp.api.drugremote;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component public class SupplierIdentityChangeWorker {
 private final SupplierIdentityChangeService service;private final boolean enabled;
 public SupplierIdentityChangeWorker(SupplierIdentityChangeService service,@Value("${app.identity-change.enabled:true}")boolean enabled){this.service=service;this.enabled=enabled;}
 @Scheduled(fixedDelayString="${app.identity-change.delay-ms:10000}",initialDelayString="${app.identity-change.initial-delay-ms:30000}") public void tick(){if(enabled)service.reconcile();}
}
