import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';

function local(query) {
  const response=spawnSync('docker',['exec','-i','spd-mysql','sh','-c','MYSQL_PWD="$MYSQL_PASSWORD" exec mysql -u"$MYSQL_USER" "$MYSQL_DATABASE" -N --default-character-set=utf8mb4'],{input:query,encoding:'utf8'});
  assert.equal(response.status,0,'本轮签收角色核对失败');return response.stdout.trim();
}

const flagWhere="client_id='cg-mcp-local' AND cg_tenant_id=1 AND cg_user_id=1003 AND supplier_id=23";
export async function signBeforeShipmentIsDenied({sc,supplierToken,origin,instance,returnOrder,state,save}) {
  state.returnSign={keys:[],beforeShipmentDenied:false};const key=randomUUID();state.returnSign.keys.push(key);save();
  const response=await sc.request.post(`${origin}/api/spd-instances/${instance}/drugs/returns/${returnOrder.id}/sign`,{
    headers:{Authorization:'Bearer '+supplierToken,'Idempotency-Key':key},data:{confirm:true}});
  assert.equal(response.status(),409);state.returnSign.beforeShipmentDenied=true;save();
}
export async function runReturnSignBrowser({supplier,sc,supplierToken,adminHeaders,origin,instance,returnOrder,state,sql,save,pass}) {
  const prefix=`${origin}/api/spd-instances/${instance}/drugs/returns/`,url=prefix+returnOrder.id+'/sign';
  const remember=()=>{const key=randomUUID();state.returnSign.keys.push(key);save();return key;};
  async function post(key,id=returnOrder.id,headers={Authorization:'Bearer '+supplierToken}) {
    const response=await sc.request.post(prefix+id+'/sign',{headers:{...headers,'Idempotency-Key':key},data:{confirm:true}});
    return {status:response.status(),body:await response.json()};
  }
  async function open() {
    await supplier.getByRole('button',{name:'退货管理',exact:true}).click();await supplier.getByRole('combobox',{name:'医院',exact:true}).selectOption(instance);
    const list=supplier.getByRole('region',{name:'院方药品退货单',exact:true});await list.getByPlaceholder('退货单号、药品编码或名称').fill(returnOrder.returnNumber);
    await expect(list.getByRole('button',{name:'查询',exact:true})).toBeEnabled();await list.getByRole('button',{name:'查询',exact:true}).click();await list.getByRole('button',{name:'查看退货详情',exact:true}).click();
    const detail=supplier.getByRole('region',{name:'院方药品退货详情',exact:true});await expect(detail).toContainText(returnOrder.returnNumber);return detail;
  }
  const rootDenied=await post(remember(),returnOrder.id,adminHeaders);assert.equal(rootDenied.status,403);state.returnSign.localUnprivilegedDenied=true;
  const roleWhere="tenant_id=1 AND role_code='testMCP_return_signer_1003' AND deleted=0";
  assert.equal(Number(local(`SELECT COUNT(*) FROM sys_role WHERE ${roleWhere} AND status=1`)),1);
  assert.equal(Number(local("SELECT COUNT(*) FROM sys_role r JOIN sys_user_role ur ON ur.role_id=r.id WHERE r.tenant_id=1 AND r.role_code='testMCP_return_signer_1003' AND ur.user_id<>1003")),0);
  local(`UPDATE sys_role SET status=0 WHERE ${roleWhere} AND status=1`);
  try {
    const denied=await post(remember());assert.equal(denied.status,403);assert.equal(denied.body.code,'DRUG_ACCESS_DENIED');
    const caps=await sc.request.get(`${origin}/api/spd-instances/${instance}/drug-capabilities`,{headers:{Authorization:'Bearer '+supplierToken}});
    assert.equal(caps.status(),200);assert.equal((await caps.json()).data.returnSign,false);
    state.returnSign.oldTokenLocalRevocationDenied=true;save();
  }finally{local(`UPDATE sys_role SET status=1 WHERE ${roleWhere} AND status=0`);}
  assert.equal(Number(sql(`SELECT can_sign_return FROM mcp_external_subject WHERE ${flagWhere}`)),1);
  sql(`UPDATE mcp_external_subject SET can_sign_return=0 WHERE ${flagWhere} AND can_sign_return=1`);
  try {
    const denied=await post(remember());assert.equal(denied.status,403);assert.equal(denied.body.code,'SPD_RETURN_SIGN_403');
    await supplier.reload();const detail=await open();await expect(detail).toContainText('当前账号未获本医院的退货签收授权');assert.equal(await detail.getByRole('button',{name:'签收退货',exact:true}).count(),0);
    state.returnSign.remoteRevocationDenied=true;save();
  }finally{sql(`UPDATE mcp_external_subject SET can_sign_return=1 WHERE ${flagWhere} AND can_sign_return=0`);}
  assert.equal(sql(`SELECT status FROM return_order WHERE id=${returnOrder.id}`),'SHIPPED');
  assert.equal(Number(sql(`SELECT COUNT(*) FROM mcp_return_sign_receipt WHERE return_id=${returnOrder.id}`)),0);
  await supplier.reload();let detail=await open();await detail.getByRole('button',{name:'签收退货',exact:true}).click();
  const confirm=detail.getByRole('button',{name:'确认签收',exact:true});assert(await confirm.isDisabled());await detail.getByRole('checkbox',{name:'我已核对实际收到的退货品规和数量'}).check();
  // 先完成真实签收提交；分别覆盖正常响应与响应丢失，不伪造成功数据。
  const simulateLoss=!process.argv.includes('--return-sign-normal');
  let receipt,key;
  await supplier.route(url,async route=>{
    key=route.request().headers()['idempotency-key'];state.returnSign.keys.push(key);save();
    const response=await route.fetch();const envelope=await response.json();state.returnSign.firstResponse={status:response.status(),data:envelope.data};save();
    if(!response.ok()){await route.fulfill({response});return;}
    receipt=envelope.data;if(simulateLoss)await route.abort('failed');else await route.fulfill({response});
  });
  await confirm.click();
  if(simulateLoss)await expect(detail.getByRole('alert')).toContainText('签收结果待核实');
  else await expect(detail).toContainText('签收已确认，院方状态为已签收。');
  await supplier.unroute(url);
  assert(receipt?.accepted&&receipt.returnId===returnOrder.id&&receipt.status==='SIGNED'&&receipt.requestKey===key);
  const readPending=()=>supplier.evaluate(({id,instance})=>Object.keys(sessionStorage).filter(k=>k.startsWith('spd-return-sign:')).map(k=>({k,value:sessionStorage.getItem(k),scope:JSON.parse(k.slice('spd-return-sign:'.length))})).find(v=>v.scope[1]===instance&&v.scope[2]===id),{id:returnOrder.id,instance});
  const pending=await readPending();if(simulateLoss)assert.equal(pending?.value,key);else assert.equal(pending,undefined);
  const shotPrefix=process.argv.includes('--daily')?`output/return-sign-daily-${simulateLoss?'loss':'normal'}`:'output/return-sign';
  await supplier.screenshot({path:shotPrefix+(simulateLoss?'-result-uncertain.png':'-result-confirmed.png'),fullPage:true});
  assert.equal(sql(`SELECT status FROM return_order WHERE id=${returnOrder.id}`),'SIGNED');
  const retry=await post(key);assert.equal(retry.status,200);assert.deepEqual(retry.body.data,receipt);
  const retarget=await post(key,9007199254740000);assert.equal(retarget.status,409);assert.equal(retarget.body.code,'DRUG_OPERATION_SCOPE_CHANGED');
  const secondKey=await post(remember());assert.equal(secondKey.status,200);assert.equal(secondKey.body.data.signedAt,receipt.signedAt);
  assert.equal(Number(sql(`SELECT COUNT(*) FROM mcp_return_sign_receipt WHERE return_id=${returnOrder.id} AND applied=1`)),1);
  assert.equal(Number(sql(`SELECT COUNT(*) FROM return_order_item WHERE return_id=${returnOrder.id} AND status='SIGNED'`)),1);
  assert.equal(Number(sql(`SELECT COUNT(*) FROM trace_code_status_log WHERE trace_code='${state.traceCode}' AND to_status='BACK_SUPPLIER'`)),1);
  assert.equal(Number(sql(`SELECT quantity FROM inventory WHERE drug_id=55 AND batch_no='${state.batch}'`)),0);
  await supplier.reload();detail=await open();await expect(detail).toContainText('已签收');await expect(detail).not.toContainText('尚未签收');assert.equal(await detail.getByRole('button',{name:'签收退货',exact:true}).count(),0);
  await expect.poll(async()=>(await readPending())?.value??null).toBeNull();
  await supplier.screenshot({path:shotPrefix+'-signed.png',fullPage:true});
  state.returnSign={...state.returnSign,receipt,responseLossReconciled:simulateLoss,normalSuccessFeedback:!simulateLoss,originalKeyReplayed:true,retargetDenied:true,singleAppliedSignature:true,stockNotDeductedAgain:true,pendingKeyCleared:true,passed:true};save();
  pass(`供应商页面签收写回成功；${simulateLoss?'丢失响应后原请求核实':'正常响应显示成功提示'}，重复请求和新请求均不重复签收，库存仍为0`);
}
