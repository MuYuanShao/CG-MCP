import assert from 'node:assert/strict';
import {expect} from '@playwright/test';

// 只通过真实院方接口发起/审批/扫码退货；MCP页面只读取本人供应商的库存与已批准退货。
export async function runSupplierInventoryFlow({supplier,sc,api,raw,login,instance,supplierOrigin,drugId,code,name,traceCode,marker,sql,q,checked,log,row}) {
 const read=path=>sc.request.get(supplierOrigin+'/api/spd-instances/'+instance+'/drugs/'+path,{headers:{Authorization:'Bearer '+login.token}});
 log('供应商库存：从实际验收来源核对在库1盒');
 const initial=await checked(await read('inventory?keyword='+encodeURIComponent(code)));
 assert.equal(Number(initial.summary.wholeQuantity),1);assert.equal(initial.totalElements,1);
 await supplier.getByRole('button',{name:'库存管理',exact:true}).click();
 await supplier.getByRole('combobox',{name:'医院'}).selectOption(instance);
 const panel=supplier.getByRole('region',{name:'本供应商院内药品库存',exact:true});
 await panel.getByPlaceholder('药品编码、名称或批号').fill(code);
 await expect(panel.getByRole('button',{name:'查询',exact:true})).toBeEnabled();await panel.getByRole('button',{name:'查询',exact:true}).click();
 await expect(panel).toContainText(marker+'-1');
 await expect(panel).toContainText('整包装在库 1');
 await supplier.screenshot({path:'output/supplier-stock-live-before.png',fullPage:true});
 log('院方正常退货申请、独立审批及逐盒出库，供应商回查');
 const order=await api('/return/orders','POST',{supplierId:23,supplierName:'testMCP',drugId,drugCode:code,drugName:name,
  spec:'TEST-INVALID-NONCLINICAL',unit:'盒',quantity:1,unitPrice:10,totalAmount:10,returnReason:'QUALITY',drugType:'NORMAL',
  location:'中心药库',traceCode,notes:marker,applicantName:'本机非临床验收'});
 row.returnId=order.id;
 assert.equal((await read('returns/'+order.id)).status(),404,'未批准退货不能提前开放给供应商');
 const type=encodeURIComponent('退货管理');
 for(let step=0;step<order.totalSteps;step++) {
  const context=await api('/approvals/'+order.id+'/execution?type='+type);
  assert.equal(context.requiresDistinctApprovers,false,'测试不降低多账号审批要求');
  await api('/approvals/'+order.id+'/approve?type='+type+'&expectedVersion='+context.decisionVersion,'POST');
 }
 const approved=await checked(await read('returns/'+order.id));assert.equal(approved.order.status,'APPROVED');assert.equal(approved.totalItems,0);
 await api('/return/orders/'+order.id+'/scan?traceCode='+traceCode,'POST');
 const shipped=await checked(await read('returns/'+order.id));assert.equal(shipped.order.status,'SHIPPED');
 assert.equal(shipped.items[0].batchNo,marker+'-1');assert.equal(Number(shipped.items[0].scannedQuantity),1);
 assert.equal(Number(sql(`SELECT COUNT(*) FROM trace_code_lifecycle WHERE trace_code=${q(traceCode)} AND status='BACK_SUPPLIER'`)),1);
 const after=await checked(await read('inventory?keyword='+encodeURIComponent(code)));assert.equal(Number(after.summary.wholeQuantity),0);
 const receipt=await checked(await sc.request.get(supplierOrigin+'/api/spd-instances/'+instance+'/drug-purchase-orders/'+row.id+'/acceptance',{
  headers:{Authorization:'Bearer '+login.token}}));
 assert.equal(receipt.receipt.receivedQty,1,'退货不应改写原采购的历史验收数量');
 await panel.getByRole('button',{name:'刷新记录',exact:true}).click();await expect(panel).toContainText('整包装在库 0');
 await supplier.screenshot({path:'output/supplier-stock-live-after.png',fullPage:true});
 await supplier.getByRole('button',{name:'退货管理',exact:true}).click();
 await supplier.getByRole('combobox',{name:'医院'}).selectOption(instance);
 const returns=supplier.getByRole('region',{name:'院方药品退货单',exact:true});
 await returns.getByPlaceholder('退货单号、药品编码或名称').fill(order.returnNumber);
 await expect(returns.getByRole('button',{name:'查询',exact:true})).toBeEnabled();await returns.getByRole('button',{name:'查询',exact:true}).click();
 await returns.getByRole('button',{name:'查看退货详情',exact:true}).click();
 const detail=supplier.getByRole('region',{name:'院方药品退货详情',exact:true});await expect(detail).toContainText(marker+'-1');
 await expect(detail).toContainText('院方已出库，待签收');assert.equal(await detail.getByRole('button',{name:'确认签收'}).count(),0);
 await supplier.screenshot({path:'output/supplier-stock-live-return.png',fullPage:true});
 return {returnId:order.id,returnNumber:order.returnNumber,beforeWholeQuantity:1,afterWholeQuantity:0,returnStatus:'SHIPPED',originalReceiptUnchanged:true,passed:true};
}
