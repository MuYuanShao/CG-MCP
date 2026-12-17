-- 只登记权限定义；不自动授予只读角色或现有用户。
INSERT INTO sys_permission(id,permission_code,permission_name,resource_type)
SELECT next_id,'drugs:submit','药品资料提交','ACTION' FROM sys_id_sequence WHERE table_name='sys_permission';
UPDATE sys_id_sequence SET next_id=next_id+1 WHERE table_name='sys_permission';
