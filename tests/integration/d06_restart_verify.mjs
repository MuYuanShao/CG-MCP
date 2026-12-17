import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {env,api,ok,spdRead,mcpRead,jsonRows} from './master_live_support.mjs';

// D06重启后的真实链路只读验收；仅正常登录，不建单、不代批、不修改投递或业务状态。
const evidence={date:'2026-11-26',passed:false,businessWrites:false,interceptedReads:false,checks:[]};
const origin='http://localhost:17173',hospital='http://localhost:5173';
const headers={Origin:origin,'X-API-KEY':env.APP_API_KEY};
const read=(path,token)=>api(origin,'/api'+path,token,'GET',undefined,headers).then(ok);
const sqlText=value=>`CONVERT(0x${Buffer.from(value,'utf8').toString('hex')} USING utf8mb4)`;
const hash=value=>createHash('sha256').update(value).digest('hex');
const snapshot=()=>hash(spdRead("SELECT JSON_OBJECT('id',p.id,'number',p.po_number,'state',p.logistics_status,'date',p.plan_date,'currency',p.currency_code,'tax',p.tax_basis,'amount',CAST(p.total_amount AS CHAR),'delivery',m.po_id,'published',m.published_at,'decision',m.decision,'reason',m.reason,'decided',m.decided_at,'shipped',m.shipped_at) FROM purchase_order p LEFT JOIN mcp_purchase_delivery m ON m.po_id=p.id ORDER BY p.id"));
try{
 evidence.versions={mcp:Number(mcpRead('SELECT MAX(CAST(version AS UNSIGNED)) FROM flyway_schema_history WHERE success=1')),spd:Number(spdRead('SELECT MAX(CAST(version AS UNSIGNED)) FROM flyway_schema_history WHERE success=1'))};assert.equal(evidence.versions.mcp,46);assert.equal(evidence.versions.spd,233);
 evidence.columns=jsonRows(spdRead("SELECT JSON_OBJECT('name',column_name,'type',data_type,'nullable',is_nullable) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='purchase_order' AND column_name IN ('plan_date','currency_code','tax_basis') ORDER BY column_name"));assert.equal(evidence.columns.length,3);assert(evidence.columns.every(row=>row.nullable==='YES'));
 evidence.index=Number(spdRead("SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='purchase_order' AND index_name='idx_purchase_supplier_plan'"));assert.equal(evidence.index,3);
 evidence.businessBefore=snapshot();
 const supplier=ok(await api(origin,'/api/auth/login',null,'POST',{username:'testMCP',password:env.MCP_TEST_PASSWORD},headers));
 const instances=await read('/spd-instances/drug-authorized',supplier.token);assert(instances.length>0);evidence.hospitals=instances;
 const supplierId=spdRead("SELECT CAST(id AS CHAR) FROM supplier WHERE name='testMCP' AND deleted=0");assert.match(supplierId,/^[1-9]\d*$/);evidence.supplierId=supplierId;
 const base='/spd-instances/'+encodeURIComponent(instances[0].id)+'/drug-purchase-orders';
 const scope=` FROM mcp_purchase_delivery m JOIN purchase_order p ON p.id=m.po_id AND p.supplier_id=m.supplier_id WHERE m.supplier_id=${supplierId}`;
 const verify=async (filter={})=>{
  const query=new URLSearchParams({page:'0',...filter});const result=await read(base+'/query?'+query,supplier.token);assert.equal(result.queryContractVersion,1);assert.equal(String(result.supplier.id),supplierId);assert.equal(result.fulfillmentStatisticsAvailable,false);
  let range=scope;
  if(filter.keyword)range+=' AND INSTR(p.po_number,'+sqlText(filter.keyword)+')>0';
  if(filter.planDateFrom)range+=' AND p.plan_date>='+sqlText(filter.planDateFrom);
  if(filter.planDateUntil)range+=' AND p.plan_date<='+sqlText(filter.planDateUntil);
  if(filter.replyState==='PENDING')range+=" AND m.decision IS NULL AND p.logistics_status='SENT'";
  else if(filter.replyState)range+=' AND m.decision='+sqlText(filter.replyState);
  const expected=Number(spdRead('SELECT COUNT(*)'+range));assert.equal(result.totalElements,expected);assert.equal(result.summary.orderCount,expected);assert(result.content.length<=20);
  const units=jsonRows(spdRead("SELECT JSON_OBJECT('unit',TRIM(i.unit),'quantity',CAST(SUM(i.quantity) AS CHAR))"+range.replace(' WHERE m.supplier_id=', ' JOIN purchase_order_item i ON i.po_id=p.id WHERE m.supplier_id=')+" AND NULLIF(TRIM(i.unit),'') IS NOT NULL GROUP BY TRIM(i.unit) ORDER BY TRIM(i.unit)"));assert.deepEqual(result.summary.quantities,units);
  const amounts=jsonRows(spdRead("SELECT JSON_OBJECT('currencyCode',p.currency_code,'taxBasis',p.tax_basis,'amount',CAST(SUM(p.total_amount) AS CHAR))"+range+" AND p.total_amount IS NOT NULL AND NULLIF(TRIM(p.currency_code),'') IS NOT NULL AND p.tax_basis IN ('TAX_INCLUDED','TAX_EXCLUDED') GROUP BY p.currency_code,p.tax_basis ORDER BY p.currency_code,p.tax_basis"));assert.deepEqual(result.summary.amounts,amounts);
  const unknown=Number(spdRead("SELECT COUNT(*)"+range+" AND (p.total_amount IS NULL OR NULLIF(TRIM(p.currency_code),'') IS NULL OR p.tax_basis IS NULL OR p.tax_basis NOT IN ('TAX_INCLUDED','TAX_EXCLUDED'))"));assert.equal(result.summary.unknownMoneyOrders,unknown);
  evidence.checks.push({filter,total:expected,summary:result.summary});return result;
 };
 const initial=await verify();evidence.supplier=initial.supplier;evidence.sample=initial.content[0]??null;
 const dateCount=Number(spdRead('SELECT COUNT(*)'+scope+' AND p.plan_date IS NOT NULL'));evidence.datedDeliveredOrders=dateCount;
 const allOrders=[...initial.content];for(let page=1;page<Math.ceil(initial.totalElements/20);page++){const result=await read(base+'/query?page='+page,supplier.token);assert.deepEqual(result.summary,initial.summary);allOrders.push(...result.content);}assert.equal(allOrders.length,initial.totalElements);assert.equal(new Set(allOrders.map(row=>String(row.id))).size,allOrders.length);
 const expectedIds=spdRead('SELECT CAST(p.id AS CHAR)'+scope+' ORDER BY m.published_at DESC,p.id DESC').split(/\r?\n/).filter(Boolean);assert.deepEqual(allOrders.map(row=>String(row.id)),expectedIds);
 for(const option of initial.replyOptions)await verify({replyState:option.code});
 await verify({planDateFrom:'2026-11-26',planDateUntil:'2026-11-26'});await verify({keyword:'%'});
 if(initial.content.length){const order=initial.content[0];await verify({keyword:order.orderNumber});await verify({keyword:order.orderNumber,planDateFrom:'2026-11-26',planDateUntil:'2026-11-26'});
  const detail=await read(base+'/'+order.id+'?page=0',supplier.token);assert.equal(String(detail.order.id),String(order.id));assert.equal(detail.order.planDate,order.planDate);assert.equal(detail.order.currencyCode,order.currencyCode);assert.equal(detail.order.taxBasis,order.taxBasis);
  const items=[...detail.items];for(let page=1;page<Math.ceil(detail.totalItems/20);page++)items.push(...(await read(base+'/'+order.id+'?page='+page,supplier.token)).items);assert.equal(items.length,detail.totalItems);assert.equal(new Set(items.map(row=>String(row.id))).size,items.length);assert(items.every(row=>Object.hasOwn(row,'batchRequirement')&&Object.hasOwn(row,'expiryRequirement')));evidence.detail={orderId:String(order.id),items:items.length};
 }
 evidence.invalid=[];for(const suffix of ['/query?page=-1','/query?planDateFrom=2026-02-30','/query?planDateFrom=2026-11-27&planDateUntil=2026-11-26','/query?replyState=ZZZ_INVALID']){const response=await api(origin,'/api'+base+suffix,supplier.token,'GET',undefined,headers);assert.equal(response.status,400,response.body.message);evidence.invalid.push({suffix,status:response.status,code:response.body.code,message:response.body.message});}
 const unsigned=await api(hospital,'/api/v1/integration/mcp/purchase-orders/query',null);assert.equal(unsigned.status,401);evidence.unsignedStatus=unsigned.status;
 const nativeAdmin=ok(await api(hospital,'/api/v1/auth/login',null,'POST',{username:'admin',password:'admin123'},{Origin:hospital}));
 for(const type of ['PURCHASE_CURRENCY','PURCHASE_TAX_BASIS','MCP_PURCHASE_REPLY']){const options=ok(await api(hospital,'/api/v1/dict/items/'+type,nativeAdmin.token));assert(options.length>0);evidence.checks.push({dictionary:type,options});}
 const root=ok(await api(origin,'/api/auth/login',null,'POST',{username:env.APP_ADMIN_USERNAME||'root',password:env.APP_ADMIN_PASSWORD||'admin123'},headers));
 const adminRead=await api(origin,'/api'+base+'/query',root.token,'GET',undefined,headers);evidence.adminOrderRead={status:adminRead.status,code:adminRead.body.code};assert.equal(adminRead.status,403,'管理员目录权限不能替代订单供应商绑定');
 evidence.businessAfter=snapshot();assert.equal(evidence.businessAfter,evidence.businessBefore,'只读验收期间采购/投递业务快照发生变化，需确认是否并发操作');evidence.passed=true;
}catch(error){evidence.error=error.message;process.exitCode=1;}
fs.writeFileSync('output/d06/restart-api-evidence.json',JSON.stringify(evidence,null,2));console.log(JSON.stringify(evidence,null,2));
