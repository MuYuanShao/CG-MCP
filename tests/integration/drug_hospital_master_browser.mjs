import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chromium, expect } from '@playwright/test';
import { preview as startPreview } from 'vite';
import { prepareExistingLifecycle, runExistingLifecycle, cleanupExistingLifecycle } from './drug_existing_hospital_lifecycle.mjs';

// 只使用已获用户授权的本机医院、供应商23和既有测试药品55。
// 默认验收到发货；--lifecycle继续入库/退货，--return-sign验收新签收写回。仅清理本次单据/批次。
const values=Object.fromEntries(fs.readFileSync('.env','utf8').split(/\r?\n/).filter(x=>/^[A-Z_]+=/.test(x)).map(x=>[x.slice(0,x.indexOf('=')),x.slice(x.indexOf('=')+1).trim()]));
const yaml=fs.readFileSync('D:/spd-Z-deploy/spd-Z-deploy/backend/trace-service/src/main/resources/application.yml','utf8');
function sql(query){const r=spawnSync('mysql.exe',['--host=127.0.0.1','--port=3306','--user='+yaml.match(/\$\{DB_USER:([^}]+)\}/)[1],'--database=zlspd','--batch','--raw','--skip-column-names','--default-character-set=utf8mb4'],{input:query,encoding:'utf8',env:{...process.env,MYSQL_PWD:yaml.match(/\$\{DB_PASSWORD:([^}]+)\}/)[1]}});assert.equal(r.status,0,'本机验收数据库操作失败');return r.stdout.trim();}
const daily=process.argv.includes('--daily'), lifecycle=process.argv.includes('--lifecycle'), signFlow=process.argv.includes('--return-sign');
const origin=daily?'http://127.0.0.1:17173':'http://127.0.0.1:18173', backend=daily?'http://127.0.0.1:18080':'http://127.0.0.1:18081', instance=signFlow&&!daily?JSON.parse(fs.readFileSync('output/return-sign-live-instance.json','utf8')).instance:'spd-z-local-drugs';
const base='/spd-instances/'+instance;
const marker='TEST-INVALID-HOSPITAL-'+randomUUID().slice(0,8);
const hospitalName=signFlow&&!daily?'仅供联调临时医院':'SPD-Z本机联调医院';
const dailySignMode=process.argv.includes('--return-sign-normal')?'normal':'loss';
const output=signFlow?(daily?`output/return-sign-daily-browser-${dailySignMode}-20261120.json`:'output/return-sign-browser-20261120.json'):daily?'output/hospital-daily-lifecycle-20261120.json':'output/hospital-master-browser-20261120.json';
// 保留每次尝试的独立证据，失败重跑不能覆盖待核实/清理目标。
if(fs.existsSync(output)){const prior=JSON.parse(fs.readFileSync(output,'utf8'));if(prior.marker)fs.copyFileSync(output,output.replace(/\.json$/,`-${prior.marker.slice(-8)}.json`));}
const evidence={startedAt:new Date().toISOString(),marker,dailyServices:daily,instance,hospitalName,lifecycle,checks:[],pageErrors:[]};
const save=()=>fs.writeFileSync(output,JSON.stringify(evidence,null,2));
const pass=text=>{evidence.checks.push(text);save();console.log('PASS '+text);};
let preview,browser,adminHeaders,supplierHeaders,hospitalInfo,lifecycleState,restoreHospital=false;
async function mcp(url,headers,method='GET',data){const r=await fetch(backend+'/api'+url,{method,headers:{...headers,...(data?{'Content-Type':'application/json'}:{})},body:data?JSON.stringify(data):undefined});return {status:r.status,body:await r.json()};}
function data(r){assert.equal(r.status,200,r.body.message);assert.equal(r.body.code,'SUCCESS',r.body.message);return r.body.data;}
async function account(username,password){const r=data(await mcp('/auth/login',{'x-api-key':values.APP_API_KEY},'POST',{username,password}));return {'x-api-key':values.APP_API_KEY,Authorization:'Bearer '+r.token};}
const hospitalBody=status=>Object.fromEntries(['code','name','level','city','contact','phone'].map(k=>[k,hospitalInfo[k]]).concat([['status',status]]));
async function pageLogin(context,username,password){
  const response=await context.request.post(origin+'/api/auth/login',{data:{username,password}});assert(response.ok());
  const {token,...user}=(await response.json()).data;assert(token);
  await context.addInitScript(value=>sessionStorage.setItem('spd_auth_user',JSON.stringify(value)),user);
  const page=await context.newPage();page.on('pageerror',e=>evidence.pageErrors.push(e.message));await page.goto(origin+'/');return {page,token};
}
async function clicked(page,locator,suffix){const waiting=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes(suffix));const [response]=await Promise.all([waiting,locator.click()]);const body=await response.json();assert(response.ok()&&body.code==='SUCCESS',body.message);return body.data;}
try {
  adminHeaders=await account(values.APP_ADMIN_USERNAME,values.APP_ADMIN_PASSWORD);
  supplierHeaders=await account('testMCP',values.MCP_TEST_PASSWORD);
  if(signFlow){
    const capabilities=data(await mcp(base+'/drug-capabilities',supplierHeaders));assert.equal(capabilities.returnSign,true,'日常双端尚未加载签收能力或未获授权');
    evidence.returnSignCapabilities=capabilities;pass('当前双端签收能力与testMCP权限已生效');
  }
  if(!signFlow){
  hospitalInfo=data(await mcp('/hospitals',adminHeaders)).find(h=>h.code==='SPD-Z-LOCAL-DRUGS');assert(hospitalInfo&&hospitalInfo.status==='active');
  assert.deepEqual(data(await mcp('/suppliers/1/hospitals',adminHeaders)).ids.includes(hospitalInfo.id),true);
  pass('MCP供应商合作医院已回读到联调医院');
  // 停用测试医院后，各适配器须当次拒绝；操作记录则返回空集，不能泄露旧记录。
  restoreHospital=true;data(await mcp('/hospitals/'+hospitalInfo.id,adminHeaders,'PUT',hospitalBody('inactive')));
  try {
    assert(!data(await mcp('/spd-instances/drug-authorized',supplierHeaders)).some(i=>i.id===instance));
    for(const suffix of ['/drugs','/drugs/metadata','/drug-capabilities','/drugs/inventory','/drugs/returns','/drug-purchase-orders','/drug-submissions','/drugs/49/contracts','/drugs/export']) {
      const result=await mcp(base+suffix,supplierHeaders);assert.equal(result.status,403,suffix);evidence.checks.push('停用医院拦截 '+suffix);
    }
    assert.equal(data(await mcp(base+'/drug-operations',supplierHeaders)).items.length,0);
    const form=new FormData();form.append('file',new File([fs.readFileSync('output/testMCP-invalid-test-specimen.pdf')],'仅供联调-无效证件-拒绝上传测试.pdf',{type:'application/pdf'}));form.append('expiryDate','2027-11-04');
    const upload=await fetch(backend+'/api'+base+'/drugs/49/contracts/uploads',{method:'POST',headers:{...supplierHeaders,'Idempotency-Key':randomUUID()},body:form});assert.equal(upload.status,403);
    pass('停用医院关闭目录、采购、合同、导出、库存、退货及操作回查，上传被拒绝');
  } finally { data(await mcp('/hospitals/'+hospitalInfo.id,adminHeaders,'PUT',hospitalBody('active')));restoreHospital=false; }
  assert.equal(data(await mcp('/spd-instances/drug-authorized',supplierHeaders)).find(i=>i.id===instance)?.name,hospitalName);
  assert.equal(data(await mcp(base+'/drugs?current=1&pageSize=100',supplierHeaders)).total,9);
  pass('恢复启用后医院与9个药品实时恢复可见');
  }
  if(!daily)preview=await startPreview({configFile:false,root:process.cwd(),build:{outDir:path.resolve(signFlow?'output/return-sign-ui-dist':'output/hospital-master-ui-dist')},preview:{host:'127.0.0.1',port:18173,strictPort:true,proxy:{'/api':{target:backend,changeOrigin:true,headers:{'X-API-KEY':values.APP_API_KEY}}}}});
  browser=await chromium.launch({channel:'msedge',headless:true,args:['--renderer-process-limit=2','--js-flags=--max-old-space-size=256']});
  if(!signFlow){
  const adminContext=await browser.newContext({viewport:{width:1600,height:1100}});
  const {page:admin}=await pageLogin(adminContext,values.APP_ADMIN_USERNAME,values.APP_ADMIN_PASSWORD);
  await admin.getByRole('button',{name:'药品目录',exact:true}).click();
  await admin.getByText('药品接入配置与用户绑定',{exact:true}).click();
  await admin.getByLabel('配置医院').selectOption(instance);
  await expect(admin.getByText('已关联医院：'+hospitalName+'（SPD-Z-LOCAL-DRUGS）')).toBeVisible();
  await expect(admin.getByText('testMCP → testMCP → SPD-Z ID 23')).toBeVisible();
  await admin.getByLabel('MCP 供应商',{exact:true}).selectOption('1');
  await admin.getByLabel('SPD-Z 供应商名单 ID',{exact:true}).fill('23');
  await admin.getByRole('button',{name:'保存主数据关联',exact:true}).click();
  await admin.getByText('主数据关联已保存，供应商合作医院已更新。',{exact:true}).waitFor();
  await admin.screenshot({path:'output/hospital-master-settings.png',fullPage:true});pass('管理员页面回查并重复保存映射成功，显示成功提示');
  }
  const sc=await browser.newContext({viewport:{width:1600,height:1100}});
  const {page:supplier,token:supplierToken}=await pageLogin(sc,'testMCP',values.MCP_TEST_PASSWORD);
  await supplier.getByRole('button',{name:'采购流程',exact:true}).click();
  if(signFlow)await supplier.getByRole('combobox',{name:'医院',exact:true}).selectOption(instance);
  await expect(supplier.getByRole('combobox',{name:'医院',exact:true})).toHaveValue(instance);
  await expect(supplier.getByRole('combobox',{name:'医院',exact:true})).toContainText(hospitalName);
  await supplier.getByRole('button',{name:'刷新院方订单',exact:true}).waitFor();
  await supplier.screenshot({path:'output/hospital-master-purchase.png',fullPage:true});pass('testMCP采购页面显示并自动选中联调医院');

  const authResponse=await fetch('http://127.0.0.1:8082/api/v1/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'admin123'})});const auth=(await authResponse.json()).data;assert(auth.token);
  const api=async(uri,method='GET',body)=>{const r=await fetch('http://127.0.0.1:8080/api/v1'+uri,{method,headers:{Authorization:'Bearer '+auth.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const b=await r.json();assert(r.ok&&b.success,b.message);return b.data;};
  const drug=JSON.parse(sql("SELECT JSON_OBJECT('id',id,'code',hospital_drug_code,'name',generic_name,'spec',specification,'unit',min_sale_unit,'price',purchase_price) FROM drug_dict WHERE id=55 AND hospital_drug_code='YP00068' AND deleted=0"));
  assert.equal(drug.name,'测试1');assert(drug.price>0);
  evidence.drug=drug;
  if(lifecycle)lifecycleState=prepareExistingLifecycle({sql,drug,marker,evidence,save});
  const item={drugId:drug.id,drugCode:drug.code,drugName:drug.name,spec:drug.spec,unit:drug.unit,quantity:1,unitPrice:drug.price,expiryReq:'效期≥12个月'};
  const precheck=await api('/purchase/compliance-check','POST',{supplierId:23,drugIds:[drug.id],items:[item],totalAmount:drug.price});assert(precheck.allPassed);evidence.compliance=precheck;
  const order=await api('/purchase/orders','POST',{order:{supplierId:23,purchaseType:'REGULAR',platformOrderNo:marker,supplierRemark:'仅供本机联调、无效测试单据；验收后清理本次单据及批次',totalAmount:drug.price},items:[item]});
  evidence.order={id:order.id,number:order.poNumber,approvalType:order.approvalFlowType};save();assert.equal(order.logisticsStatus,'PENDING_APPROVAL');
  let context=await api('/approvals/'+order.id+'/execution?type='+order.approvalFlowType);
  assert.equal(context.requiresDistinctApprovers,false,'不能降低真实多角色审批规则以适配测试账号');
  const flow=typeof context.snapshots[0].flow_json==='string'?JSON.parse(context.snapshots[0].flow_json):context.snapshots[0].flow_json;
  const steps=flow.steps.filter(s=>s.enabled).length;assert(steps>0);evidence.order.approvalSteps=steps;
  for(let n=0;n<steps;n++){context=await api('/approvals/'+order.id+'/execution?type='+order.approvalFlowType);await api('/approvals/'+order.id+'/approve?type='+order.approvalFlowType+'&expectedVersion='+context.decisionVersion,'POST');}
  await api('/purchase/orders/'+order.id+'/send?channel=MCP','POST');
  await supplier.getByRole('button',{name:'刷新院方订单',exact:true}).click();
  await supplier.getByRole('listitem').filter({hasText:order.poNumber}).getByRole('button',{name:'查看采购单',exact:true}).click();
  const detail=supplier.getByRole('region',{name:'院方采购单详情',exact:true});await expect(detail).toContainText(drug.code);
  await clicked(supplier,detail.getByRole('button',{name:'确认接单',exact:true}),'/drug-purchase-orders/'+order.id+'/decision');
  await detail.getByRole('button',{name:'登记发货',exact:true}).click();await detail.getByLabel('物流单号',{exact:true}).fill(marker);await detail.getByLabel('承运商',{exact:true}).fill('仅供本机联调-无效运输');
  await clicked(supplier,detail.getByRole('button',{name:'确认发货',exact:true}),'/drug-purchase-orders/'+order.id+'/shipment');
  assert.equal(sql('SELECT logistics_status FROM purchase_order WHERE id='+Number(order.id)),'SHIPPED');
  await supplier.screenshot({path:'output/hospital-master-existing-order.png',fullPage:true});pass('既有YP00068正常新建采购、动态审批、发送，testMCP页面接单和发货成功，SPD回读SHIPPED');
  if(lifecycle)await runExistingLifecycle({browser,supplier,sc,supplierToken,adminHeaders,api,auth,sql,drug,order,marker,state:lifecycleState,origin,instance,evidence,save,pass});
  assert.equal(evidence.pageErrors.length,0);evidence.passed=true;save();
} catch(error){evidence.passed=false;evidence.error=String(error.message).replace(/Bearer\s+[^\s]+/g,'Bearer [redacted]');save();throw error;}
finally {
  try {
    if(restoreHospital&&hospitalInfo)data(await mcp('/hospitals/'+hospitalInfo.id,adminHeaders,'PUT',hospitalBody('active')));
    if(lifecycleState)cleanupExistingLifecycle({sql,state:lifecycleState,orderId:evidence.order?.id,evidence,save});
    // 标记由本程序随机生成且只含固定前缀/十六进制，不能匹配其他业务。
    assert(/^TEST-INVALID-HOSPITAL-[a-f0-9]{8}$/.test(marker));
    const found=sql("SELECT id FROM purchase_order WHERE platform_order_no='"+marker+"'");
    if(found){const ids=found.split(/\s+/).map(Number);assert(ids.every(Number.isSafeInteger));assert.equal(ids.length,1);
      assert.equal(Number(sql("SELECT COUNT(*) FROM inbound_receipt WHERE source_type='PURCHASE' AND source_id IN("+ids.join(',')+")")),0,'存在入库数据时禁止自动删除采购单');
      sql(`START TRANSACTION;
        DELETE FROM logistics_tracking_log WHERE po_id IN(${ids});DELETE FROM purchase_send_log WHERE po_id IN(${ids});
        DELETE FROM mcp_purchase_delivery WHERE po_id IN(${ids});DELETE FROM purchase_order_item WHERE po_id IN(${ids});
        DELETE FROM approval_execution_snapshot WHERE business_type='purchase' AND business_id IN(${ids});
        DELETE FROM purchase_order WHERE id IN(${ids}) AND platform_order_no='${marker}';COMMIT;`);
    }
    assert.equal(Number(sql("SELECT COUNT(*) FROM purchase_order WHERE platform_order_no='"+marker+"'")),0);evidence.temporaryOrderCleaned=true;
  } finally {
    await browser?.close();
    if(preview){preview.httpServer.closeAllConnections();await new Promise((resolve,reject)=>preview.httpServer.close(e=>e?reject(e):resolve()));evidence.previewStopped=true;}
    evidence.finishedAt=new Date().toISOString();save();
  }
}
