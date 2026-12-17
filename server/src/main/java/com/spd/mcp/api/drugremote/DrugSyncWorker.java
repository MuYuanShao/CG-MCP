package com.spd.mcp.api.drugremote;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
/** 不改启动类；后台任务使用持久化租约及原请求号，不依赖浏览器在线。 */
@Configuration @EnableScheduling
@ConditionalOnProperty(name="app.drug-sync.worker-enabled",havingValue="true",matchIfMissing=true)
public class DrugSyncWorker {
  private static final Logger LOG=LoggerFactory.getLogger(DrugSyncWorker.class);
  private final DrugSyncSchedule sync;
  private final HunanDrugSource source;
  public DrugSyncWorker(DrugSyncSchedule sync,HunanDrugSource source){this.sync=sync;this.source=source;}
  @Scheduled(fixedDelayString="${app.drug-sync.scan-delay-ms:5000}",initialDelayString="${app.drug-sync.initial-delay-ms:10000}")
  public void tick(){try{sync.tick();}catch(Exception e){LOG.warn("Drug sync scan failed: {}",e.getClass().getSimpleName());}}
  @Scheduled(fixedDelayString="${app.drug-source.page-delay-ms:1000}",initialDelayString="${app.drug-source.initial-delay-ms:15000}")
  public void sourceTick(){try{source.tick();}catch(Exception e){LOG.warn("Drug source scan failed: {}",e.getClass().getSimpleName());}}
}
