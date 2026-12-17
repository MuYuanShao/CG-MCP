package com.zlspd.trace.common;

import lombok.extern.slf4j.Slf4j;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.io.InputStream;
import java.time.Instant;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

/**
 * MinIO 熔断器 — 当 MinIO 连续失败达到阈值时自动切换到本地文件存储兜底。
 *
 * <p>三态模型：
 * <ul>
 *   <li>CLOSED — 正常，请求直通 MinIO</li>
 *   <li>OPEN — 熔断打开，所有请求短路到本地文件存储</li>
 *   <li>HALF_OPEN — 冷却期后尝试一次 MinIO 探测，成功则闭合，失败则重新打开</li>
 * </ul>
 *
 * <p>未实现 HALF_OPEN → OPEN 半开失败计数，因并发探测极低，避免过度设计。</p>
 */
@Slf4j
public class MinioCircuitBreaker implements FileStorageService {

    private enum State { CLOSED, OPEN, HALF_OPEN }

    private final FileStorageService minio;
    private final FileStorageService localFallback;

    /** 连续失败多少次后打开熔断 */
    private final int failureThreshold;
    /** 熔断打开后多少秒进入半开探测 */
    private final long cooldownSeconds;

    private final AtomicReference<State> state = new AtomicReference<>(State.CLOSED);
    private final AtomicInteger consecutiveFailures = new AtomicInteger(0);
    private volatile Instant openedAt = Instant.EPOCH;

    public MinioCircuitBreaker(FileStorageService minio,
                                FileStorageService localFallback,
                                int failureThreshold,
                                long cooldownSeconds) {
        this.minio = minio;
        this.localFallback = localFallback;
        this.failureThreshold = failureThreshold;
        this.cooldownSeconds = cooldownSeconds;
    }

    /** 默认：5 次失败熔断，60 秒冷却 */
    public MinioCircuitBreaker(FileStorageService minio, FileStorageService localFallback) {
        this(minio, localFallback, 5, 60);
    }

    // ---- 状态机 ----

    private FileStorageService target() {
        State s = state.get();
        if (s == State.CLOSED) {
            return minio;
        }
        if (s == State.OPEN) {
            if (Instant.now().isAfter(openedAt.plusSeconds(cooldownSeconds))) {
                // 进入半开探测
                if (state.compareAndSet(State.OPEN, State.HALF_OPEN)) {
                    log.info("MinIO 熔断器进入 HALF_OPEN，尝试探测...");
                    return minio; // 探测请求走 MinIO
                }
                // CAS 失败，其他线程已抢先，走 fallback
                return localFallback;
            }
            return localFallback;
        }
        // HALF_OPEN — 只允许一个探测请求，其他走 fallback
        return minio;
    }

    private void onSuccess() {
        consecutiveFailures.set(0);
        State prev = state.getAndSet(State.CLOSED);
        if (prev != State.CLOSED) {
            log.info("MinIO 探测成功，熔断器 CLOSED（恢复正常）");
        }
    }

    private void onFailure(Exception e) {
        State s = state.get();
        if (s == State.HALF_OPEN) {
            // 探测失败，重新打开
            state.set(State.OPEN);
            openedAt = Instant.now();
            log.warn("MinIO 探测失败，熔断器重新 OPEN（{}秒后再次探测）: {}", cooldownSeconds, e.getMessage());
            return;
        }
        int failures = consecutiveFailures.incrementAndGet();
        if (failures >= failureThreshold && state.compareAndSet(State.CLOSED, State.OPEN)) {
            openedAt = Instant.now();
            log.error("MinIO 连续失败 {} 次，熔断器 OPEN（冷却 {} 秒）", failures, cooldownSeconds);
        }
    }

    // ---- FileStorageService 实现 ----

    @Override
    public String upload(String bucket, String objectKey, MultipartFile file) throws IOException {
        FileStorageService svc = target();
        try {
            String result = svc.upload(bucket, objectKey, file);
            if (svc == minio) onSuccess();
            return result;
        } catch (IOException e) {
            if (svc == minio) {
                onFailure(e);
                // 重试到本地 fallback
                log.warn("MinIO 上传失败，降级到本地存储: {}/{}", bucket, objectKey);
                return localFallback.upload(bucket, objectKey, file);
            }
            throw e;
        }
    }

    @Override
    public InputStream download(String bucket, String objectKey) throws IOException {
        FileStorageService svc = target();
        try {
            InputStream result = svc.download(bucket, objectKey);
            if (svc == minio) onSuccess();
            return result;
        } catch (IOException e) {
            if (svc == minio) {
                onFailure(e);
                log.warn("MinIO 下载失败，降级到本地存储: {}/{}", bucket, objectKey);
                return localFallback.download(bucket, objectKey);
            }
            throw e;
        }
    }

    @Override
    public void delete(String bucket, String objectKey) throws IOException {
        FileStorageService svc = target();
        try {
            svc.delete(bucket, objectKey);
            if (svc == minio) onSuccess();
        } catch (IOException e) {
            if (svc == minio) {
                onFailure(e);
                log.warn("MinIO 删除失败，降级到本地存储: {}/{}", bucket, objectKey);
                localFallback.delete(bucket, objectKey);
                return;
            }
            throw e;
        }
    }

    /** 清理不能因熔断或本地无同名文件就宣告远端删除成功，失败留给持久任务重试。 */
    @Override
    public void deleteForCleanup(String bucket, String objectKey) throws IOException {
        IOException failure = null;
        try { minio.deleteForCleanup(bucket, objectKey); }
        catch (Exception exception) { failure = new IOException("远端文件清理未确认", exception); }
        try { localFallback.deleteForCleanup(bucket, objectKey); }
        catch (Exception exception) {
            if (failure == null) failure = new IOException("本地文件清理未确认", exception);
            else failure.addSuppressed(exception);
        }
        if (failure != null) throw failure;
    }

    @Override
    public String presignedUrl(String bucket, String objectKey, long expirySeconds) {
        FileStorageService svc = target();
        try {
            String url = svc.presignedUrl(bucket, objectKey, expirySeconds);
            if (svc == minio) onSuccess();
            return url;
        } catch (Exception e) {
            if (svc == minio) {
                onFailure((e instanceof Exception) ? (Exception) e : new RuntimeException(e));
                log.warn("MinIO 预签名 URL 失败，降级到本地存储: {}/{}", bucket, objectKey);
                return localFallback.presignedUrl(bucket, objectKey, expirySeconds);
            }
            throw e;
        }
    }

    @Override
    public boolean exists(String bucket, String objectKey) {
        FileStorageService svc = target();
        try {
            boolean result = svc.exists(bucket, objectKey);
            if (svc == minio) onSuccess();
            return result;
        } catch (Exception e) {
            if (svc == minio) {
                onFailure((e instanceof Exception) ? (Exception) e : new RuntimeException(e));
                return localFallback.exists(bucket, objectKey);
            }
            throw e;
        }
    }

    @Override
    public Long getSize(String bucket, String objectKey) {
        FileStorageService svc = target();
        try {
            Long size = svc.getSize(bucket, objectKey);
            if (svc == minio) onSuccess();
            return size;
        } catch (Exception e) {
            if (svc == minio) {
                onFailure((e instanceof Exception) ? (Exception) e : new RuntimeException(e));
                return localFallback.getSize(bucket, objectKey);
            }
            throw e;
        }
    }

    @Override
    public String getContentType(String bucket, String objectKey) {
        FileStorageService svc = target();
        try {
            String ct = svc.getContentType(bucket, objectKey);
            if (svc == minio) onSuccess();
            return ct;
        } catch (Exception e) {
            if (svc == minio) {
                onFailure((e instanceof Exception) ? (Exception) e : new RuntimeException(e));
                return localFallback.getContentType(bucket, objectKey);
            }
            throw e;
        }
    }
}
