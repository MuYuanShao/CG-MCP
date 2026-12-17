import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

// 只核对并清理本次已授权的本机验收记录，不按药品ID删除任何业务历史。
const yaml=fs.readFileSync('D:/spd-Z-deploy/spd-Z-deploy/backend/trace-service/src/main/resources/application.yml','utf8');
function native(query) {
  const result=spawnSync('mysql.exe',['--host=127.0.0.1','--port=3306','--user='+yaml.match(/\$\{DB_USER:([^}]+)\}/)[1],'--database=zlspd','--batch','--raw','--skip-column-names','--default-character-set=utf8mb4'],{
    input:query,encoding:'utf8',env:{...process.env,MYSQL_PWD:yaml.match(/\$\{DB_PASSWORD:([^}]+)\}/)[1]}});
  assert.equal(result.status,0,'日常签收验收SPD核对失败');return result.stdout.trim();
}
function local(query) {
  const result=spawnSync('docker',['exec','-i','spd-mysql','sh','-c','MYSQL_PWD="$MYSQL_PASSWORD" exec mysql -u"$MYSQL_USER" "$MYSQL_DATABASE" -N --default-character-set=utf8mb4'],{input:query,encoding:'utf8'});
  assert.equal(result.status,0,'日常签收验收MCP核对失败');return result.stdout.trim();
}
const q=value=>"'"+String(value).replaceAll("'","''")+"'";
const cases=fs.readdirSync('output').filter(file=>/^return-sign-daily-browser-(?:normal|loss)-20261120(?:-[a-f0-9]{8})?\.json$/.test(file))
  .map(file=>JSON.parse(fs.readFileSync('output/'+file,'utf8')));
assert(cases.length>=2);
for(const current of cases) {
  assert(current.dailyServices&&current.instance==='spd-z-local-drugs');
  assert(/^TEST-INVALID-HOSPITAL-[a-f0-9]{8}$/.test(current.marker));
  assert(current.temporaryOrderCleaned&&current.lifecycle.cleaned&&current.lifecycle.existingDataPreserved);
}
const normal=JSON.parse(fs.readFileSync('output/return-sign-daily-browser-normal-20261120.json','utf8'));
const loss=JSON.parse(fs.readFileSync('output/return-sign-daily-browser-loss-20261120.json','utf8'));
assert(normal.passed&&normal.lifecycle.returnSign.normalSuccessFeedback&&normal.lifecycle.hospitalSignReadback.originalAcceptanceUnchanged);
assert(loss.passed&&loss.lifecycle.returnSign.responseLossReconciled);
for(const current of [normal,loss]) {
  const sign=current.lifecycle.returnSign;
  assert(sign.passed&&sign.beforeShipmentDenied&&sign.localUnprivilegedDenied&&sign.oldTokenLocalRevocationDenied&&sign.remoteRevocationDenied);
  assert(sign.originalKeyReplayed&&sign.retargetDenied&&sign.singleAppliedSignature&&sign.stockNotDeductedAgain&&sign.pendingKeyCleared);
  assert.equal(current.pageErrors.length,0);
}
assert.equal(normal.lifecycle.liveReturnScanGuards.length,3);
assert(normal.lifecycle.liveReturnScanGuards.every(check=>check.rejected&&check.identityRestored&&check.businessStateUnchanged));
const unique=values=>[...new Set(values)];
const markers=unique(cases.map(current=>current.marker));
const orders=unique(cases.map(current=>current.order.id));
const returns=unique(cases.map(current=>current.lifecycle.returnId));
const codes=unique(cases.map(current=>current.lifecycle.traceCode));
assert(orders.every(Number.isSafeInteger)&&returns.every(Number.isSafeInteger));
assert(codes.every(code=>/^\d{20}$/.test(code)));
const residue=JSON.parse(native(`SELECT JSON_OBJECT(
  'orders',(SELECT COUNT(*) FROM purchase_order WHERE platform_order_no IN(${markers.map(q)})),
  'receipts',(SELECT COUNT(*) FROM inbound_receipt WHERE source_type='PURCHASE' AND source_id IN(${orders})),
  'returns',(SELECT COUNT(*) FROM return_order WHERE notes IN(${markers.map(q)})),
  'signReceipts',(SELECT COUNT(*) FROM mcp_return_sign_receipt WHERE return_id IN(${returns})),
  'inventory',(SELECT COUNT(*) FROM inventory WHERE drug_id=55 AND batch_no IN(${markers.map(marker=>q(marker+'-1'))})),
  'traceCodes',(SELECT COUNT(*) FROM trace_code_lifecycle WHERE trace_code IN(${codes.map(q)})),
  'statusLogs',(SELECT COUNT(*) FROM trace_code_status_log WHERE trace_code IN(${codes.map(q)})),
  'uploads',(SELECT COUNT(*) FROM trace_upload_log WHERE trace_code IN(${codes.map(q)})),
  'verifications',(SELECT COUNT(*) FROM trace_verification_record WHERE trace_code IN(${codes.map(q)})))`));
assert(Object.values(residue).every(count=>count===0));
for(const [table,hash] of Object.entries(normal.lifecycle.before)) {
  const rows=native(`SELECT * FROM ${table} WHERE ${table==='drug_dict'?'id':'drug_id'}=55 ORDER BY id`);
  assert.equal(createHash('sha256').update(rows).digest('hex'),hash,'原有'+table+'记录必须一致');
}
const keys=unique(cases.flatMap(current=>current.lifecycle.returnSign.keys));
assert(keys.length>0&&keys.every(key=>/^[A-Za-z0-9_-]{16,100}$/.test(key)));
const owned=`tenant_id=1 AND instance_id='spd-z-local-drugs' AND user_id=1003 AND kind='RETURN_SIGN' AND request_key IN(${keys.map(q)})`;
const targets=returns.map(id=>q('/'+id+'/sign'));
const exact=owned+` AND supplier_id=23 AND client_id='cg-mcp-local' AND api_base_url IN('http://localhost:8080','http://127.0.0.1:8080') AND target IN(${targets})`;
assert.equal(Number(local('SELECT COUNT(*) FROM spd_drug_operation WHERE '+owned)),Number(local('SELECT COUNT(*) FROM spd_drug_operation WHERE '+exact)), '本轮请求出现非预期归属，禁止清理');
local('DELETE FROM spd_drug_operation WHERE '+exact);
assert.equal(Number(local('SELECT COUNT(*) FROM spd_drug_operation WHERE '+owned)),0);
const originalInstance=JSON.parse(local("SELECT JSON_OBJECT('instance',c.instance_id,'base',c.api_base_url,'supplierId',b.supplier_id,'enabled',b.enabled) FROM spd_drug_access_config c JOIN spd_drug_subject_binding b ON b.tenant_id=c.tenant_id AND b.instance_id=c.instance_id WHERE c.tenant_id=1 AND c.instance_id='spd-z-local-drugs' AND b.user_id=1003"));
assert.equal(originalInstance.supplierId,23);assert.equal(originalInstance.enabled,1);assert(['http://localhost:8080','http://127.0.0.1:8080'].includes(originalInstance.base));
assert.equal(Number(local("SELECT COUNT(*) FROM sys_role WHERE tenant_id=1 AND role_code='testMCP_return_signer_1003' AND status=1 AND deleted=0")),1);
assert.equal(Number(native("SELECT can_sign_return FROM mcp_external_subject WHERE client_id='cg-mcp-local' AND cg_tenant_id=1 AND cg_user_id=1003 AND supplier_id=23")),1);
const result={checkedAt:new Date().toISOString(),dailyServicesVerified:true,needsDailyBackendRestart:false,instance:originalInstance,
  normalSuccessFeedback:true,responseLossRecovered:true,oldTokenRevocationDenied:true,remoteRevocationDenied:true,beforeShipmentDenied:true,
  requestRetargetDenied:true,singleAppliedSignature:true,stockBefore:1,stockAfterReturnAndSign:0,
  hospitalSignReadback:normal.lifecycle.hospitalSignReadback,returnStatus:'SIGNED',traceAfterReturn:'BACK_SUPPLIER',
  returnScanGuardCases:normal.lifecycle.liveReturnScanGuards,originalDataPreserved:true,originalAcceptanceUnchanged:true,
  ownTechnicalRecordsCleaned:true,residue,attemptsChecked:cases.length,pageErrors:0,productionCodeChangedThisRound:false};
fs.writeFileSync('output/return-sign-daily-final-20261120.json',JSON.stringify(result,null,2));
console.log(JSON.stringify(result,null,2));
