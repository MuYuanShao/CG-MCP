-- 仅供本机负向验收：目标必须是当前脚本通过正常接口创建、带随机标记的测试单/实码。
-- 每次注入后由finally恢复；不创建业务种子，不操作其他药品或实码。
-- case: trace-inject
UPDATE trace_code_lifecycle SET drug_id={{injectedDrugId}}
WHERE trace_code={{traceCode}} AND drug_id=55 AND status='IN_STOCK'
AND EXISTS(SELECT 1 FROM trace_verification_record v JOIN inbound_receipt r ON r.id=v.receipt_id
  JOIN purchase_order p ON p.id=r.source_id AND r.source_type='PURCHASE'
  WHERE v.trace_code=trace_code_lifecycle.trace_code AND r.status='CONFIRMED' AND p.platform_order_no={{marker}});
SELECT ROW_COUNT();
-- case: trace-restore
UPDATE trace_code_lifecycle SET drug_id=55
WHERE trace_code={{traceCode}} AND drug_id <=> {{injectedDrugId}};
SELECT ROW_COUNT();
-- case: order-inject
UPDATE return_order SET drug_id=NULL
WHERE id={{returnId}} AND notes={{marker}} AND drug_id=55 AND status='APPROVED';
SELECT ROW_COUNT();
-- case: order-restore
UPDATE return_order SET drug_id=55
WHERE id={{returnId}} AND notes={{marker}} AND drug_id IS NULL;
SELECT ROW_COUNT();
