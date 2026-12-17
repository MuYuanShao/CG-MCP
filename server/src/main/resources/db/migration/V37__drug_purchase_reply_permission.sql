-- 药品订单回复单独授权，和通用商品订单确认权限独立。
INSERT INTO sys_permission(id,permission_code,permission_name,resource_type)
SELECT next_id,'drugs:purchase:reply','药品采购单回复','ACTION' FROM sys_id_sequence WHERE table_name='sys_permission';
UPDATE sys_id_sequence SET next_id=next_id+1 WHERE table_name='sys_permission';
