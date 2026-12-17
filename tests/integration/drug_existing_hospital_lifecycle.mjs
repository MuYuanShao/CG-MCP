import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { expect } from '@playwright/test';
import { verifyLiveReturnScanGuards } from './drug_return_scan_live_guards.mjs';
import { signBeforeShipmentIsDenied, runReturnSignBrowser } from './drug_return_sign_browser.mjs';

const q=value=>"'"+String(value).replaceAll("'","''")+"'";
const statsFields=['min_purchase_price','max_purchase_price','last_purchase_price','last_purchase_date','avg_delivery_days','delivery_days_stddev','updated_at'];
function supplierStats(sql,drugId){return JSON.parse(sql(`SELECT COALESCE(JSON_ARRAYAGG(JSON_OBJECT('id',id,${statsFields.map(key=>q(key)+','+key).join(',')})),JSON_ARRAY()) FROM supplier_drug WHERE drug_id=${drugId}`));}
// 只对既有、已明确获准的本机测试品规验收。快照仅存指纹，不暴露附件存储位置。
function fingerprint(sql,drugId){
  return Object.fromEntries(['drug_dict','supplier_drug','drug_product_license','drug_contract','inventory','inventory_log','trace_code_lifecycle'].map(table=>{
    const rows=sql(`SELECT * FROM ${table} WHERE ${table==='drug_dict'?'id':'drug_id'}=${drugId} ORDER BY id`);
    return [table,createHash('sha256').update(rows).digest('hex')];
  }));
}
export function prepareExistingLifecycle({sql,drug,marker,evidence,save}){
  assert.equal(drug.id,55);assert.equal(drug.code,'YP00068');assert.equal(drug.name,'测试1');
  const traceCode='910'+Date.now()+String(Math.floor(Math.random()*10000)).padStart(4,'0');
  assert(/^\d{20}$/.test(traceCode));const batch=marker+'-1';assert(batch.length<=32);
  assert.equal(Number(sql(`SELECT COUNT(*) FROM inventory WHERE drug_id=${drug.id} AND batch_no=${q(batch)}`)),0);
  assert.equal(Number(sql(`SELECT COUNT(*) FROM trace_code_lifecycle WHERE trace_code=${q(traceCode)}`)),0);
  const state={drugId:drug.id,traceCode,batch,marker,before:fingerprint(sql,drug.id),supplierStatsBefore:supplierStats(sql,drug.id)};
  evidence.lifecycle=state;save();return state;
}
export async function runExistingLifecycle({browser,supplier,sc,supplierToken,adminHeaders,api,auth,sql,drug,order,marker,state,origin,instance,evidence,save,pass}){
  const hc=await browser.newContext({viewport:{width:1600,height:1100}});
  hc.setDefaultTimeout(20000);const hospital=await hc.newPage();hospital.on('pageerror',error=>evidence.pageErrors.push(error.message));
  state.console=[];hospital.on('console',message=>{if(['error','warning'].includes(message.type()))state.console.push(message.text());});
  await hospital.goto('http://127.0.0.1:5173/login');
  await hospital.getByPlaceholder('请输入用户名',{exact:true}).fill('admin');await hospital.getByPlaceholder('请输入密码',{exact:true}).fill('admin123');await hospital.getByPlaceholder('请输入密码',{exact:true}).press('Enter');await hospital.waitForURL(url=>!url.pathname.includes('login'));
  async function checked(response){const body=await response.json();assert(response.ok()&&(body.success===true||body.code==='SUCCESS'),`${response.status()} ${body.code??''}: ${body.message??'接口未成功'}`);return body.data;}
  async function click(locator,suffix){const wait=hospital.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes(suffix));const [response]=await Promise.all([wait,locator.click()]);return checked(response);}
  await hospital.goto('http://127.0.0.1:5173/purchase?purchaseId='+order.id);
  await hospital.getByRole('button',{name:'更新状态',exact:true}).click();const logistics=hospital.getByRole('dialog',{name:/物流状态/});await logistics.getByText('选择目标状态',{exact:true}).click();await hospital.getByRole('option',{name:'确认到货',exact:true}).click();
  await click(logistics.getByRole('button',{name:'确认',exact:true}),'/orders/'+order.id+'/logistics-status');
  await hospital.getByRole('button',{name:'进入验收入库',exact:true}).click();const arrival=hospital.getByRole('dialog',{name:'登记本次到货',exact:true});
  const receipt=await click(arrival.getByRole('button',{name:'登记并进入验收',exact:true}),'/receipts/generate/'+order.id+'/arrival');state.receiptId=receipt.id;save();
  await hospital.waitForURL(url=>url.pathname==='/inbound').catch(async error=>{state.navigationFailure={url:hospital.url(),body:(await hospital.locator('body').innerText()).slice(-4200)};await hospital.screenshot({path:'output/hospital-existing-navigation-failure.png',fullPage:true});save();throw error;});
  const drawer=hospital.locator('.el-drawer').filter({hasText:'入库单详情'});await drawer.getByRole('button',{name:'扫码验收',exact:true}).click();
  const scan=hospital.getByRole('dialog',{name:'扫码验收',exact:true});await scan.locator('.el-select__wrapper').click();await hospital.getByRole('option').filter({hasText:drug.name}).click();
  await scan.getByPlaceholder('扫码识别的实际到货批号（必填，PRD2 §8.3）').fill(state.batch);
  const expiry=scan.getByPlaceholder('选择实物标签有效期（必填）');await expiry.fill('2029-11-20');await expiry.press('Tab');
  await scan.getByPlaceholder('扫码枪扫入 20 位追溯码后回车（自动提交）').fill(state.traceCode);
  const verified=await click(scan.getByRole('button',{name:'扫码登记（1盒）',exact:true}),'/receipts/'+receipt.id+'/verify-code');assert(verified.passed);await scan.getByRole('button',{name:'取消',exact:true}).click();
  await drawer.getByRole('button',{name:'确认入库',exact:true}).click();const confirm=hospital.getByRole('dialog',{name:'确认入库',exact:true});await confirm.locator('.el-select__wrapper').click();await hospital.getByRole('option').filter({hasText:'中心药库'}).first().click();
  await click(confirm.getByRole('button',{name:'确认入库',exact:true}),'/receipts/'+receipt.id+'/confirm');
  state.supplierStatsAfter=supplierStats(sql,drug.id);state.supplierRowAfterHash=fingerprint(sql,drug.id).supplier_drug;save();
  const supplierHeaders={Authorization:'Bearer '+supplierToken};
  const purchaseBase='/api/spd-instances/'+instance+'/drug-purchase-orders/'+order.id;
  const read=async suffix=>checked(await sc.request.get(origin+'/api/spd-instances/'+instance+'/drugs/'+suffix,{headers:supplierHeaders}));
  const acceptance=await checked(await sc.request.get(origin+purchaseBase+'/acceptance',{headers:supplierHeaders}));
  assert.equal(acceptance.receipt.receivedQty,1);assert.equal(acceptance.receipt.rejectedQty,0);assert.equal(acceptance.receipt.remainingQty,0);assert.equal(acceptance.receipt.fulfillmentComplete,true);state.acceptance=acceptance;save();
  await supplier.getByRole('button',{name:'验收管理',exact:true}).click();await supplier.getByRole('combobox',{name:'医院',exact:true}).selectOption(instance);await expect(supplier.getByRole('combobox',{name:'医院',exact:true})).toHaveValue(instance);
  await supplier.getByRole('listitem').filter({hasText:order.poNumber}).getByRole('button',{name:'查看验收结果',exact:true}).click();const results=supplier.getByRole('region',{name:'院方验收结果',exact:true});await expect(results).toContainText('实收 1 · 拒收 0');await expect(results).toContainText(state.batch);
  await supplier.screenshot({path:'output/hospital-existing-acceptance.png',fullPage:true});pass('日常双端页面完成到货、扫码验收入库和MCP验收结果回查');
  const stock=await read('inventory?keyword='+encodeURIComponent(state.batch));assert.equal(stock.summary.wholeQuantity,1);assert.equal(stock.totalElements,1);state.inventoryBefore=stock;
  assert(!JSON.stringify(stock).includes(state.traceCode)&&!JSON.stringify(stock).includes('location'),'供应商库存响应不得暴露逐盒实码或院内库位');
  const trace=await api('/trace/'+state.traceCode);assert.equal(trace.status,'IN_STOCK');
  assert.equal(Number(sql(`SELECT COUNT(*) FROM trace_code_status_log WHERE trace_code=${q(state.traceCode)} AND to_status='IN_STOCK'`)),1);
  await supplier.getByRole('button',{name:'库存管理',exact:true}).click();await supplier.getByRole('combobox',{name:'医院',exact:true}).selectOption(instance);const panel=supplier.getByRole('region',{name:'本供应商院内药品库存',exact:true});await panel.getByPlaceholder('药品编码、名称或批号').fill(state.batch);await panel.getByRole('button',{name:'查询',exact:true}).click();await expect(panel).toContainText('整包装在库 1');await expect(panel).toContainText(state.batch);
  await supplier.screenshot({path:'output/hospital-existing-stock-before.png',fullPage:true});pass('YP00068本次新批次库存及追溯状态均为在库1盒');
  const returnOrder=await api('/return/orders','POST',{supplierId:23,supplierName:'testMCP',drugId:drug.id,drugCode:drug.code,drugName:drug.name,spec:drug.spec,unit:drug.unit,quantity:1,unitPrice:drug.price,totalAmount:drug.price,returnReason:'QUALITY',drugType:'NORMAL',location:trace.location||'中心药库',traceCode:state.traceCode,notes:marker,applicantName:auth.displayName||auth.username||'admin'});
  state.returnId=returnOrder.id;state.returnNumber=returnOrder.returnNumber;save();
  assert.equal((await sc.request.get(origin+'/api/spd-instances/'+instance+'/drugs/returns/'+returnOrder.id,{headers:supplierHeaders})).status(),404);
  const type=encodeURIComponent('退货管理');
  for(let i=0;i<returnOrder.totalSteps;i++){const context=await api('/approvals/'+returnOrder.id+'/execution?type='+type);assert.equal(context.requiresDistinctApprovers,false);await api('/approvals/'+returnOrder.id+'/approve?type='+type+'&expectedVersion='+context.decisionVersion,'POST');}
  assert.equal((await read('returns/'+returnOrder.id)).order.status,'APPROVED');
  if(process.argv.includes('--return-sign'))await signBeforeShipmentIsDenied({sc,supplierToken,origin,instance,returnOrder,state,save});
  if(process.argv.includes('--return-scan-guards'))await verifyLiveReturnScanGuards({api,sql,drug,state,returnOrder,save,pass});
  await api('/return/orders/'+returnOrder.id+'/scan?traceCode='+state.traceCode,'POST');const returned=await read('returns/'+returnOrder.id);assert.equal(returned.order.status,'SHIPPED');assert.equal(returned.items[0].batchNo,state.batch);assert.equal(returned.items[0].scannedQuantity,1);state.returnReadback=returned;
  assert(!JSON.stringify(returned).includes(state.traceCode)&&!JSON.stringify(returned).includes('location'),'供应商退货明细不得暴露逐盒实码或院内库位');
  await assert.rejects(()=>api('/return/orders/'+returnOrder.id+'/scan?traceCode='+state.traceCode,'POST'),/只有已批准的退货单才能扫码出库/);
  state.duplicateScanBlocked=true;
  const returnedTrace=await api('/trace/'+state.traceCode);assert.equal(returnedTrace.status,'BACK_SUPPLIER','退货后已缓存的追溯查询应及时反映新状态');state.traceReadbackAfterReturn=returnedTrace.status;
  const after=await read('inventory?keyword='+encodeURIComponent(state.batch));assert.equal(after.summary.wholeQuantity,0);state.inventoryAfter=after;
  const historical=await checked(await sc.request.get(origin+purchaseBase+'/acceptance',{headers:supplierHeaders}));assert.deepEqual(historical,acceptance,'退货不应改写已确认的采购验收事实');
  assert.equal(Number(sql(`SELECT COUNT(*) FROM trace_code_status_log WHERE trace_code=${q(state.traceCode)} AND to_status='BACK_SUPPLIER'`)),1);
  await panel.getByRole('button',{name:'刷新记录',exact:true}).click();await expect(panel).toContainText('整包装在库 0');await supplier.screenshot({path:'output/hospital-existing-stock-after.png',fullPage:true});
  await supplier.getByRole('button',{name:'退货管理',exact:true}).click();await supplier.getByRole('combobox',{name:'医院',exact:true}).selectOption(instance);const returns=supplier.getByRole('region',{name:'院方药品退货单',exact:true});await returns.getByPlaceholder('退货单号、药品编码或名称').fill(returnOrder.returnNumber);await returns.getByRole('button',{name:'查询',exact:true}).click();await returns.getByRole('button',{name:'查看退货详情',exact:true}).click();
  const returnDetail=supplier.getByRole('region',{name:'院方药品退货详情',exact:true});await expect(returnDetail).toContainText(state.batch);await expect(returnDetail).toContainText('院方已出库，待签收');assert.equal(await returnDetail.getByRole('button',{name:'确认签收',exact:true}).count(),0);
  await supplier.screenshot({path:'output/hospital-existing-return.png',fullPage:true});pass('正常退货申请及动态审批后逐盒出库，MCP库存1→0，退货可回查且历史验收保持不变');
  if(process.argv.includes('--return-sign')){
    await runReturnSignBrowser({supplier,sc,supplierToken,adminHeaders,origin,instance,returnOrder,state,sql,save,pass});
    const hospitalSigned=await api('/return/orders/'+returnOrder.id);
    assert.equal(hospitalSigned.status,'SIGNED');
    // 院方通用JSON约定展示到秒，MCP技术回执保留数据库微秒；按院方展示精度比较。
    assert.equal(hospitalSigned.signedAt,state.returnSign.receipt.signedAt.replace('T',' ').slice(0,19));
    const hospitalItems=await api('/return/orders/'+returnOrder.id+'/items/page');
    assert.equal(hospitalItems.totalElements,1);assert.equal(hospitalItems.content[0].status,'SIGNED');
    const afterSignedAcceptance=await checked(await sc.request.get(origin+purchaseBase+'/acceptance',{headers:supplierHeaders}));
    assert.deepEqual(afterSignedAcceptance,acceptance,'供应商签收不能改写原采购验收事实');
    state.hospitalSignReadback={status:hospitalSigned.status,signedAt:hospitalSigned.signedAt,itemsSigned:1,originalAcceptanceUnchanged:true};
    save();pass('院方详情及逐盒明细读到同一签收状态/时间，原采购验收保持不变');
  }
  state.passed=true;save();
}
export function cleanupExistingLifecycle({sql,state,orderId,evidence,save}){
  assert.equal(state.drugId,55);assert(/^TEST-INVALID-HOSPITAL-[a-f0-9]{8}$/.test(state.marker));assert(/^\d{20}$/.test(state.traceCode));
  const receipts=orderId?sql(`SELECT id FROM inbound_receipt WHERE source_type='PURCHASE' AND source_id=${Number(orderId)}`):'';
  const receiptIds=receipts?receipts.split(/\s+/).map(Number):[];assert(receiptIds.every(Number.isSafeInteger));assert(receiptIds.length<=1);
  // 用实际单号限定库存日志；绝不按drugId清理该药品的历史库存或追溯记录。
  const receiptNos=orderId?sql(`SELECT in_number FROM inbound_receipt WHERE source_type='PURCHASE' AND source_id=${Number(orderId)}`).split(/\r?\n/).filter(Boolean):[];
  const returnNos=sql(`SELECT return_number FROM return_order WHERE drug_id=55 AND notes=${q(state.marker)}`).split(/\r?\n/).filter(Boolean);
  const refs=[...receiptNos,...returnNos];
  if(Number(sql("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='mcp_return_sign_receipt'")))
    sql(`DELETE FROM mcp_return_sign_receipt WHERE return_id IN(SELECT id FROM return_order WHERE drug_id=55 AND notes=${q(state.marker)})`);
  sql(`START TRANSACTION;
    DELETE FROM return_order_item WHERE return_id IN(SELECT id FROM return_order WHERE drug_id=55 AND notes=${q(state.marker)});
    DELETE FROM approval_execution_snapshot WHERE business_type='return' AND business_id IN(SELECT id FROM return_order WHERE drug_id=55 AND notes=${q(state.marker)});
    DELETE FROM return_order WHERE drug_id=55 AND notes=${q(state.marker)};
    ${receiptIds.length?`DELETE FROM trace_verification_record WHERE receipt_id IN(${receiptIds});DELETE FROM inbound_item WHERE receipt_id IN(${receiptIds});DELETE FROM inbound_receipt WHERE id IN(${receiptIds});`:''}
    ${refs.length?`DELETE FROM inventory_log WHERE drug_id=55 AND ref_no IN(${refs.map(q)});`:''}
    DELETE FROM trace_upload_log WHERE trace_code=${q(state.traceCode)};
    DELETE FROM trace_code_status_log WHERE trace_code=${q(state.traceCode)};
    DELETE FROM trace_code_lifecycle WHERE drug_id=55 AND trace_code=${q(state.traceCode)};
    DELETE FROM inventory WHERE drug_id=55 AND batch_no=${q(state.batch)};COMMIT;`);
  const scan=spawnSync('docker',['exec','dt-redis','redis-cli','--raw','--scan','--pattern','spd:cache:traceDetail::logs-v2:'+state.traceCode+':*'],{encoding:'utf8'});assert.equal(scan.status,0);
  for(const key of scan.stdout.trim().split(/\r?\n/).filter(Boolean)){assert(key.startsWith('spd:cache:traceDetail::logs-v2:'+state.traceCode+':'));assert.equal(spawnSync('docker',['exec','dt-redis','redis-cli','DEL',key],{encoding:'utf8'}).status,0);}
  // 正常入库会更新供货关系的历史价格及最近采购日期。只恢复本轮确切的前值，
  // 行在入库后另有变化时禁止自动覆盖，保留证据供人工核对。
  if(state.supplierStatsAfter){
    assert.equal(fingerprint(sql,55).supplier_drug,state.supplierRowAfterHash,'供货关系在本轮入库后另有修改，禁止覆盖');
    const value=v=>v===null?'NULL':typeof v==='number'?String(v):q(v);
    for(const before of state.supplierStatsBefore){const expected=state.supplierStatsAfter.find(s=>s.id===before.id);assert(expected);if(JSON.stringify(before)===JSON.stringify(expected))continue;
      const changed=sql(`UPDATE supplier_drug SET ${statsFields.map(k=>k+'='+value(before[k])).join(',')} WHERE id=${Number(before.id)} AND drug_id=55 AND ${statsFields.map(k=>k+' <=> '+value(expected[k])).join(' AND ')};SELECT ROW_COUNT();`);assert.equal(Number(changed),1,'本轮供货统计恢复发生并发冲突');
    }
  }
  const after=fingerprint(sql,55);state.after=after;assert.deepEqual(after,state.before,'既有药品、资质、供应关系、库存和追溯记录指纹应保持不变');state.existingDataPreserved=true;state.cleaned=true;save();
}
