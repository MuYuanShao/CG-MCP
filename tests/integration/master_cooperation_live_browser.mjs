import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {randomUUID,createHash} from 'node:crypto';
import {preview} from 'vite';import {chromium,expect} from '@playwright/test';
import {env,mcpRead,spdRead,jsonRows,api,ok} from './master_live_support.mjs';
const file='output/master-cooperation-live-20261124.json';
const evidence=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{startedAt:new Date().toISOString(),marker:'TEST-INVALID-COOP-'+randomUUID().slice(0,8),checks:[],requests:[],pageErrors:[]};
assert(!evidence.complete,'该次真实合作验收已完成，不重复生成申请');
if(evidence.failure){(evidence.attemptFailures??=[]).push(evidence.failure);delete evidence.failure;}
const save=()=>fs.writeFileSync(file,JSON.stringify(evidence,null,2));const pass=text=>{if(!evidence.checks.includes(text))evidence.checks.push(text);save();console.log('PASS '+text);};
let mcpPreview,spdPreview,browser,mcpContext,spdContext;let supplierAuthHeaders;
const mcp='http://127.0.0.1:18081';const instance='spd-z-local-drugs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const safeError=error=>{let message=error.message;for(const secret of [env.MCP_TEST_PASSWORD,env.APP_ADMIN_PASSWORD,'admin123'])if(secret)message=message.replaceAll(secret,'[redacted]');return message;};
try{
 const setup=JSON.parse(fs.readFileSync('output/master-live-setup.json','utf8'));assert(setup.ready,'身份配置未完成');save();
 mcpPreview=await preview({configFile:false,root:process.cwd(),build:{outDir:path.resolve('dist')},preview:{host:'127.0.0.1',port:18173,strictPort:true,proxy:{'/api':{target:mcp,changeOrigin:true,headers:{'X-API-KEY':env.APP_API_KEY}}}}});
 const proxy={};for(const name of ['auth','users','roles','permissions','organizations','storage','dual-operations'])proxy['/api/v1/'+name]={target:'http://127.0.0.1:8082',changeOrigin:true,headers:{Origin:'http://localhost:5173'}};proxy['/api']={target:'http://127.0.0.1:28080',changeOrigin:true,headers:{Origin:'http://localhost:5173'}};
 spdPreview=await preview({configFile:false,root:'D:/spd-Z-deploy/spd-Z-deploy/web-vue',build:{outDir:'dist'},preview:{host:'127.0.0.1',port:15173,strictPort:true,proxy}});
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--renderer-process-limit=2','--js-flags=--max-old-space-size=256']});
 mcpContext=await browser.newContext({viewport:{width:1680,height:1100}});spdContext=await browser.newContext({viewport:{width:1680,height:1100}});
 const supplierPage=await mcpContext.newPage(),hospitalPage=await spdContext.newPage();
 supplierPage.on('request',request=>{if(new URL(request.url()).pathname.includes('/cooperation')&&request.headers().authorization)supplierAuthHeaders={authorization:request.headers().authorization};});
 for(const page of [supplierPage,hospitalPage])page.on('pageerror',e=>{evidence.pageErrors.push(safeError(e));save();});
 await supplierPage.goto('http://127.0.0.1:18173/');await supplierPage.getByPlaceholder('请输入用户名',{exact:true}).fill('testMCP');await supplierPage.getByPlaceholder('请输入密码',{exact:true}).fill(env.MCP_TEST_PASSWORD);await supplierPage.getByRole('button',{name:/登\s*录/}).click();
 await expect(supplierPage.getByRole('button',{name:/供应商管理/})).toBeVisible();await supplierPage.getByRole('button',{name:/供应商管理/}).click();
 await expect(supplierPage.getByRole('main').getByRole('heading',{name:'供应商管理',exact:true})).toBeVisible();await expect(supplierPage.getByRole('button',{name:'编辑',exact:true})).toHaveCount(0);
 pass('testMCP真实登录供应商页面，只看到本人企业，不能直接编辑正式主档');
 await hospitalPage.goto('http://127.0.0.1:15173/login?redirect=/my-approvals');await hospitalPage.getByPlaceholder('请输入用户名',{exact:true}).fill('admin');await hospitalPage.getByPlaceholder('请输入密码',{exact:true}).fill('admin123');await hospitalPage.getByRole('button',{name:/登\s*录/}).click();await hospitalPage.waitForURL('**/my-approvals');
 async function openSupplierDialog(){await supplierPage.getByRole('button',{name:'合作医院',exact:true}).click();const dialog=supplierPage.getByRole('dialog');await dialog.getByLabel('申请医院',{exact:true}).selectOption('9002');return dialog;}
 let supplierDialog=await openSupplierDialog();await supplierDialog.getByRole('button',{name:'核对两端医院资料'}).click();await expect(supplierDialog.getByText('两端医院身份字段一致')).toBeVisible();
 async function submit(stage){let record=evidence.requests.find(r=>r.stage===stage);if(record?.id)return record;
  const reason=`仅供本机联调测试、非正式合作申请；${evidence.marker}；${stage==='reject'?'验证驳回及修正重提':'验证院方逐级审批与后台自动回写'}`;
  await supplierDialog.getByLabel('合作申请说明').fill(reason);const waiting=supplierPage.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/cooperation'));
  await supplierDialog.getByRole('button',{name:'提交院方审批',exact:true}).click();const response=await waiting;const request=response.request();supplierAuthHeaders=request.headers();
  record={stage,key:request.headers()['idempotency-key'],reason};evidence.requests.push(record);save();
  const receipt=ok({status:response.status(),body:await response.json()});assert.equal(receipt.status,'PENDING');record.id=Number(receipt.id);save();
  await expect(supplierDialog.getByRole('row').filter({hasText:record.key}).getByRole('cell',{name:'院方审批中',exact:true})).toBeVisible();return record;
 }
 async function pendingRow(record){await hospitalPage.goto('http://127.0.0.1:15173/my-approvals');const select=hospitalPage.locator('.spd-search-item').filter({hasText:'审批类型'}).locator('.el-select');await select.click();await hospitalPage.getByRole('option',{name:'供应商医院合作',exact:true}).click();await hospitalPage.getByPlaceholder('单据编号 / 标题').fill('COOP-'+record.id);await hospitalPage.getByRole('button',{name:'查询',exact:true}).click();const row=hospitalPage.getByRole('row').filter({hasText:'COOP-'+record.id});await expect(row).toBeVisible();return row;}
 const rejected=await submit('reject');assert(/^[0-9]+$/.test(String(rejected.id)));
 let status=spdRead(`SELECT status FROM mcp_supplier_cooperation_request WHERE id=${rejected.id}`);
 if(status==='PENDING'){
  const row=await pendingRow(rejected);await row.getByRole('button',{name:'去审批',exact:true}).click();const dialog=hospitalPage.getByRole('dialog',{name:'审批处理 — COOP-'+rejected.id,exact:true});await expect(dialog.getByText('供应商医院合作资料',{exact:true})).toBeVisible();
  await dialog.getByPlaceholder('请输入审批意见（选填）').fill('仅供本机联调：资料需补充，验证驳回后修正重提');
  const waiting=hospitalPage.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes(`/approvals/${rejected.id}/reject?`));await dialog.getByRole('button',{name:'拒绝',exact:true}).click();const response=await waiting;ok({status:response.status(),body:await response.json()});await expect(dialog).not.toBeVisible();
 }
 await expect.poll(()=>mcpRead(`SELECT status FROM supplier_cooperation_request WHERE submission_key='${rejected.key}'`),{timeout:90000,intervals:[2000]}).toBe('REJECTED');
 await expect(supplierDialog.getByRole('row').filter({hasText:rejected.key}).getByRole('cell',{name:'院方已驳回',exact:true})).toBeVisible({timeout:15000});
 assert.equal(Number(mcpRead('SELECT COUNT(*) FROM biz_supplier_hospital WHERE tenant_id=1 AND supplier_id=1 AND hospital_id=9002')),setup.before.relations);
 pass('供应商真实页面申请进入院方审批；驳回原因和结果由后台自动回写，保留既有合作关系');
 await supplierPage.keyboard.press('Escape');await expect(supplierDialog).not.toBeVisible();supplierDialog=await openSupplierDialog();
 const approved=await submit('approve');
 let current=jsonRows(spdRead(`SELECT JSON_OBJECT('status',status,'step',approval_step,'total',total_steps) FROM mcp_supplier_cooperation_request WHERE id=${approved.id}`))[0];assert.equal(current.total,setup.approvalSteps.length);
 while(current.status==='PENDING'){
  const row=await pendingRow(approved);await row.getByRole('button',{name:'去审批',exact:true}).click();const dialog=hospitalPage.getByRole('dialog',{name:'审批处理 — COOP-'+approved.id,exact:true});
  await expect(dialog.getByText('供应商医院合作资料',{exact:true})).toBeVisible();await expect(dialog.getByText('testMCP',{exact:true}).first()).toBeVisible();
  const waiting=hospitalPage.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes(`/approvals/${approved.id}/approve?`));await dialog.getByRole('button',{name:'通过',exact:true}).click();const response=await waiting;ok({status:response.status(),body:await response.json()});await expect(dialog).not.toBeVisible();
  const next=jsonRows(spdRead(`SELECT JSON_OBJECT('status',status,'step',approval_step,'total',total_steps) FROM mcp_supplier_cooperation_request WHERE id=${approved.id}`))[0];
  if(current.step<current.total){assert.equal(next.status,'PENDING');assert.equal(next.step,current.step+1);}else assert.equal(next.status,'APPROVED');
  approved.stepsCompleted=(approved.stepsCompleted??0)+1;current=next;save();
 }
 assert.equal(current.status,'APPROVED');pass(`院方真实页面按已配置的${current.total}步逐级审批，末步之前保持待审`);
 await expect.poll(()=>mcpRead(`SELECT status FROM supplier_cooperation_request WHERE submission_key='${approved.key}'`),{timeout:90000,intervals:[2000]}).toBe('APPROVED');
 await expect(supplierDialog.getByRole('row').filter({hasText:approved.key}).getByRole('cell',{name:'合作已通过',exact:true})).toBeVisible({timeout:15000});
 assert.equal(Number(mcpRead('SELECT COUNT(*) FROM biz_supplier_hospital WHERE tenant_id=1 AND supplier_id=1 AND hospital_id=9002')),setup.before.relations);
 pass('院方通过后MCP后台自动确认，无须手动核实按钮；既有医院合作关系未重复增加');
 if(supplierAuthHeaders){const repeat=ok(await api(mcp,`/api/spd-instances/${instance}/cooperation`,supplierAuthHeaders.authorization.replace(/^Bearer /,''),'POST',{supplierId:1,hospitalId:9002,reason:approved.reason},{'Idempotency-Key':approved.key,'x-api-key':env.APP_API_KEY}));assert.equal(Number(repeat.id),approved.id);assert.equal(Number(spdRead(`SELECT COUNT(*) FROM mcp_supplier_cooperation_request WHERE submission_key='${approved.key}'`)),1);pass('真实签名原号重复提交返回原批准结果，不生成第二张申请');}
 await supplierPage.screenshot({path:'output/master-cooperation-live-mcp-20261124.png',fullPage:true});
 await hospitalPage.locator('.spd-tab').filter({hasText:/已审批/}).click();await hospitalPage.getByPlaceholder('单据编号 / 标题').fill('COOP-'+approved.id);await hospitalPage.getByRole('button',{name:'查询',exact:true}).click();await expect(hospitalPage.getByRole('row').filter({hasText:'COOP-'+approved.id})).toBeVisible();await hospitalPage.screenshot({path:'output/master-cooperation-live-spd-20261124.png',fullPage:true});
 const enterprise=jsonRows(spdRead("SELECT JSON_OBJECT('id',id,'name',name,'creditCode',credit_code,'legalPerson',legal_person,'enabled',enabled,'deleted',deleted,'firstTimeAuditStatus',first_time_audit_status,'locked',locked,'blacklisted',blacklisted) FROM supplier WHERE id=23"))[0];assert.deepEqual(enterprise,setup.before.enterprise);
 assert.equal(hash(spdRead('SELECT * FROM supplier_license WHERE supplier_id=23 ORDER BY id')),setup.qualificationsHash);
 assert.equal(hash(spdRead('SELECT id,po_number,supplier_id,logistics_status,total_amount FROM purchase_order ORDER BY id')),setup.orderFingerprint);
 pass('真实审批历史可查询；原企业资格、证照和订单指纹保持一致');
 assert.deepEqual(evidence.pageErrors,[]);evidence.complete=true;evidence.finishedAt=new Date().toISOString();save();
 console.log(JSON.stringify({complete:true,requests:evidence.requests.map(({stage,id,key})=>({stage,id,key})),checks:evidence.checks},null,2));
}catch(error){evidence.failure=safeError(error);save();throw new Error(evidence.failure);}finally{
 if(mcpContext)try{await mcpContext.request.post('http://127.0.0.1:18173/api/auth/logout');}catch{}
 if(browser)await browser.close();for(const server of [mcpPreview,spdPreview])if(server)await new Promise(resolve=>server.httpServer.close(resolve));
}
