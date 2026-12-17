package com.spd.mcp.api.auth;

import java.time.Instant;
import java.util.Optional;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class SessionRepository {
  public record RefreshSession(long userId, long authVersion) {}

  private final JdbcTemplate jdbcTemplate;

  public SessionRepository(JdbcTemplate jdbcTemplate) {
    this.jdbcTemplate = jdbcTemplate;
  }

  public void create(long sessionId, long tenantId, long userId, long authVersion, String refreshTokenHash, Instant expiresAt) {
    jdbcTemplate.update("""
        INSERT INTO sys_user_session (id, tenant_id, user_id, auth_version, refresh_token_hash, expires_at)
        VALUES (?, ?, ?, ?, ?, FROM_UNIXTIME(?))
        """,
        sessionId,
        tenantId,
        userId,
        authVersion,
        refreshTokenHash,
        expiresAt.getEpochSecond());
  }

  public Optional<RefreshSession> consumeActiveSession(long tenantId, String refreshTokenHash, String expectedAccountId) {
    int updated = jdbcTemplate.update("""
        UPDATE sys_user_session
        SET revoked = 1, updated_time = CURRENT_TIMESTAMP
        WHERE tenant_id = ? AND refresh_token_hash = ? AND revoked = 0 AND expires_at > CURRENT_TIMESTAMP
          AND (? IS NULL OR CAST(user_id AS CHAR) = ?)
        """,
        tenantId,
        refreshTokenHash,
        expectedAccountId,
        expectedAccountId);
    if (updated != 1) {
      return Optional.empty();
    }
    return jdbcTemplate.query("""
        SELECT user_id, auth_version
        FROM sys_user_session
        WHERE tenant_id = ? AND refresh_token_hash = ?
        LIMIT 1
        """,
        (rs, row) -> new RefreshSession(rs.getLong("user_id"), rs.getLong("auth_version")),
        tenantId,
        refreshTokenHash).stream().findFirst();
  }

  public void revoke(long tenantId, String refreshTokenHash) {
    jdbcTemplate.update("""
        UPDATE sys_user_session
        SET revoked = 1, updated_time = CURRENT_TIMESTAMP
        WHERE tenant_id = ? AND refresh_token_hash = ?
        """,
        tenantId,
        refreshTokenHash);
  }

  public void revokeUserSessions(long tenantId, long userId) {
    jdbcTemplate.update("""
        UPDATE sys_user_session
        SET revoked = 1, updated_time = CURRENT_TIMESTAMP
        WHERE tenant_id = ? AND user_id = ? AND revoked = 0
        """,
        tenantId,
        userId);
  }
}
