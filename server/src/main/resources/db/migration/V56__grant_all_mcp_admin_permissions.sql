-- Apply the full MCP permission catalog to active administrator roles in every tenant.
INSERT IGNORE INTO sys_role_permission (role_id, permission_id)
SELECT r.id, p.id
FROM sys_role r
CROSS JOIN sys_permission p
WHERE r.deleted = 0
  AND r.status = 1
  AND UPPER(r.role_code) IN ('ADMIN', 'ROLE_ADMIN', 'SPD_ADMIN', 'SYSTEM_ADMIN');
