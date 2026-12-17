INSERT INTO sys_permission(id,permission_code,permission_name,resource_type)
SELECT next_id,'drugs:finance:read','药品结算查询','ACTION' FROM sys_id_sequence WHERE table_name='sys_permission';
UPDATE sys_id_sequence SET next_id=next_id+1 WHERE table_name='sys_permission';
INSERT INTO sys_permission(id,permission_code,permission_name,resource_type)
SELECT next_id,'drugs:finance:confirm','药品对账反馈','ACTION' FROM sys_id_sequence WHERE table_name='sys_permission';
UPDATE sys_id_sequence SET next_id=next_id+1 WHERE table_name='sys_permission';
INSERT INTO sys_permission(id,permission_code,permission_name,resource_type)
SELECT next_id,'drugs:finance:invoice','药品发票提交','ACTION' FROM sys_id_sequence WHERE table_name='sys_permission';
UPDATE sys_id_sequence SET next_id=next_id+1 WHERE table_name='sys_permission';