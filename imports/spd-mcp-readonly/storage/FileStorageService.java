package com.zlspd.trace.common;

import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.io.InputStream;

/**
 * 文件存储服务抽象接口。
 * <p>提供统一的上传/下载/删除/预签名 URL 操作，
 * 实现类可以是 MinIO（生产）或本地文件系统（开发兜底）。</p>
 */
public interface FileStorageService {

    /**
     * 上传文件到指定 bucket。
     *
     * @param bucket    bucket 名称
     * @param objectKey 对象键（路径）
     * @param file      Spring MultipartFile
     * @return 实际存储的 objectKey
     * @throws IOException 上传失败
     */
    String upload(String bucket, String objectKey, MultipartFile file) throws IOException;

    /**
     * 下载文件为输入流。
     *
     * @param bucket    bucket 名称
     * @param objectKey 对象键
     * @return 文件输入流（调用方负责关闭）
     * @throws IOException 下载失败
     */
    InputStream download(String bucket, String objectKey) throws IOException;

    /**
     * 删除文件。
     *
     * @param bucket    bucket 名称
     * @param objectKey 对象键
     * @throws IOException 删除失败
     */
    void delete(String bucket, String objectKey) throws IOException;

    /** 清理任务使用严格删除；多后端实现必须确认所有可能写入位置均已删除。 */
    default void deleteForCleanup(String bucket, String objectKey) throws IOException {
        delete(bucket, objectKey);
    }

    /**
     * 生成预签名 URL（限时访问链接）。
     *
     * @param bucket        bucket 名称
     * @param objectKey     对象键
     * @param expirySeconds 有效期（秒）
     * @return 预签名 URL
     */
    String presignedUrl(String bucket, String objectKey, long expirySeconds);

    /**
     * 检查对象是否存在。
     *
     * @param bucket    bucket 名称
     * @param objectKey 对象键
     * @return true 表示存在
     */
    boolean exists(String bucket, String objectKey);

    /**
     * 获取文件大小（字节）。
     *
     * @param bucket    bucket 名称
     * @param objectKey 对象键
     * @return 文件大小，null 表示未找到
     */
    Long getSize(String bucket, String objectKey);

    /**
     * 获取内容类型（MIME）。
     *
     * @param bucket    bucket 名称
     * @param objectKey 对象键
     * @return MIME 类型字符串
     */
    String getContentType(String bucket, String objectKey);

    /**
     * 生成规范化的对象键。
     * <p>格式：{prefix}/{entityType}/{entityId}/{uuid8}_{sanitizedFilename}</p>
     *
     * @param prefix     业务前缀（如 lic、ctr、att）
     * @param entityId   实体 ID
     * @param originalFilename 原始文件名
     * @return 规范化的对象键
     */
    default String generateKey(String prefix, Long entityId, String originalFilename) {
        String uuid = java.util.UUID.randomUUID().toString().substring(0, 8);
        String safeName = originalFilename != null
                ? originalFilename.replaceAll("[^a-zA-Z0-9._\\-\\u4e00-\\u9fff]", "_")
                : "file";
        return String.format("%s/%d/%s_%s", prefix, entityId, uuid, safeName);
    }
}
