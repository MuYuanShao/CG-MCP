-- 独立合同维护权限，不自动授予现有只读或资料提交角色。
INSERT INTO sys_permission(id,permission_code,permission_name,resource_type)
SELECT next_id,'drugs:contracts:upload','药品合同上传','ACTION' FROM sys_id_sequence WHERE table_name='sys_permission';
UPDATE sys_id_sequence SET next_id=next_id+1 WHERE table_name='sys_permission';
