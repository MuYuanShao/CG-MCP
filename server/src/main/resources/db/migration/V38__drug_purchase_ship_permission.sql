-- 药品发货单独授权，目录查看与采购单回复权限不包含发货。
INSERT INTO sys_permission(id,permission_code,permission_name,resource_type)
SELECT next_id,'drugs:purchase:ship','药品采购单发货','ACTION' FROM sys_id_sequence WHERE table_name='sys_permission';
UPDATE sys_id_sequence SET next_id=next_id+1 WHERE table_name='sys_permission';
