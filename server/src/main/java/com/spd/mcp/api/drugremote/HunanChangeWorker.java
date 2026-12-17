package com.spd.mcp.api.drugremote;
import org.springframework.context.annotation.Configuration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
@Configuration @ConditionalOnProperty(name="app.drug-sync.worker-enabled",havingValue="true",matchIfMissing=true)
public class HunanChangeWorker {
 private final HunanChangePublisher publisher;
 public HunanChangeWorker(HunanChangePublisher publisher){this.publisher=publisher;}
 @Scheduled(fixedDelayString="${app.drug-source.change-delay-ms:5000}",initialDelayString="${app.drug-source.change-initial-delay-ms:20000}")
 public void tick(){publisher.tick();}
}
