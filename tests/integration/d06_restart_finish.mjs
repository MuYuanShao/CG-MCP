import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spdRead} from './master_live_support.mjs';

// 页面检查结束后只读复核原采购/投递状态，不能用回写数据来制造验收通过。
const path='output/d06/restart-api-evidence.json';const evidence=JSON.parse(fs.readFileSync(path,'utf8'));
assert.equal(evidence.passed,true);
const snapshot=spdRead("SELECT JSON_OBJECT('id',p.id,'number',p.po_number,'state',p.logistics_status,'date',p.plan_date,'currency',p.currency_code,'tax',p.tax_basis,'amount',CAST(p.total_amount AS CHAR),'delivery',m.po_id,'published',m.published_at,'decision',m.decision,'reason',m.reason,'decided',m.decided_at,'shipped',m.shipped_at) FROM purchase_order p LEFT JOIN mcp_purchase_delivery m ON m.po_id=p.id ORDER BY p.id");
evidence.businessAfterBrowser=createHash('sha256').update(snapshot).digest('hex');
assert.equal(evidence.businessAfterBrowser,evidence.businessBefore,'页面验收期间采购/投递快照发生变化，请核对并发操作');
evidence.browserBusinessUnchanged=true;fs.writeFileSync(path,JSON.stringify(evidence,null,2));console.log('Confirmed: purchase headers and supplier delivery/decision facts unchanged after browser acceptance.');
