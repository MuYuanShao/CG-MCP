package com.spd.mcp.api.drugremote;

import jakarta.annotation.PreDestroy;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;

@Configuration(proxyBeanMethods = false)
@EnableScheduling
@ConditionalOnProperty(name = "app.license-submission.worker-enabled", havingValue = "true", matchIfMissing = true)
class LicenseSubmissionWorker {
  private static final Logger log = LoggerFactory.getLogger(LicenseSubmissionWorker.class);
  private final LicenseSubmissionWorkflow workflow;
  private final AtomicBoolean running = new AtomicBoolean();
  private final ExecutorService executor = Executors.newSingleThreadExecutor(task -> {
    Thread thread = new Thread(task, "mcp-license-submission");
    thread.setDaemon(true);
    return thread;
  });

  LicenseSubmissionWorker(LicenseSubmissionWorkflow workflow) {
    this.workflow = workflow;
  }

  @Scheduled(fixedDelayString = "${app.license-submission.poll-delay-ms:10000}")
  void checkDueJobs() {
    if (!running.compareAndSet(false, true) || executor.isShutdown()) return;
    executor.execute(() -> {
      try {
        workflow.tick();
      } catch (RuntimeException error) {
        log.warn("证照任务扫描失败，后续会自动重试", error);
      } finally {
        running.set(false);
      }
    });
  }

  @PreDestroy
  void close() {
    executor.shutdownNow();
  }
}
