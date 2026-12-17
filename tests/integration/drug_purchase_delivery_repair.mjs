import fs from 'node:fs';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {chromium,expect} from '@playwright/test';

// 用户明确报告的原单，仅通过正常发送接口补投，不创建/删除/改写订单和审批。
const id=173,orderNumber='PO-20261123-0001',instance='spd-z-local-drugs';
const v=Object.fromEntries(fs.readFileSync('.env','utf8').split(/\r?\n/).filter(x=>/^[A-Z_]+=/.test(x)).map(x=>[x.slice(0,x.indexOf('=')),x.slice(x.indexOf('=')+1).trim()]));
const yaml=fs.readFileSync('D:/spd-Z-deploy/spd-Z-deploy/backend/trace-service/src/main/resources/application.yml','utf8');
function sql(query){const r=spawnSync('mysql.exe',['--host=127.0.0.1','--port=3306','--user='+yaml.match(/\$\{DB_USER:([^}]+)\}/)[1],'--database=zlspd','--batch','--raw','--skip-column-names','--default-character-set=utf8mb4'],{input:query,encoding:'utf8',env:{...process.env,MYSQL_PWD:yaml.match(/\$\{DB_PASSWORD:([^}]+)\}/)[1]}});assert.equal(r.status,0,'只读原单核对失败');return r.stdout.trim();}
function fingerprints(){return Object.fromEntries(Object.entries({order:`SELECT * FROM purchase_order WHERE id=${id}`,items:`SELECT * FROM purchase_order_item WHERE po_id=${id} ORDER BY id`,approval:`SELECT * FROM approval_execution_snapshot WHERE business_type='purchase' AND business_id=${id} ORDER BY id`,legacySend:`SELECT * FROM purchase_send_log WHERE po_id=${id} AND channel<>'MCP' ORDER BY id`}).map(([key,query])=>[key,createHash('sha256').update(sql(query)).digest('hex')]));}
const evidence={startedAt:new Date().toISOString(),orderId:id,orderNumber,instance,before:fingerprints(),checks:[],pageErrors:[]};
const save=()=>fs.writeFileSync('output/purchase-delivery-repair-20261123.json',JSON.stringify(evidence,null,2));
let browser;
try {
  assert.equal(sql(`SELECT CONCAT(po_number,':',supplier_id,':',logistics_status) FROM purchase_order WHERE id=${id}`),orderNumber+':23:SENT');
  assert.equal(Number(sql(`SELECT COUNT(*) FROM mcp_purchase_delivery WHERE po_id=${id}`)),0,'原单已有投递，先人工核对，禁止重复补投');
  browser=await chromium.launch({channel:'msedge',headless:true,args:['--renderer-process-limit=2','--js-flags=--max-old-space-size=256']});
  const hc=await browser.newContext({viewport:{width:1600,height:1100}});const hospital=await hc.newPage();hospital.on('pageerror',e=>evidence.pageErrors.push(e.message));
  await hospital.goto('http://127.0.0.1:5173/login');
  await hospital.getByPlaceholder('请输入用户名',{exact:true}).fill('admin');await hospital.getByPlaceholder('请输入密码',{exact:true}).fill('admin123');await hospital.getByPlaceholder('请输入密码',{exact:true}).press('Enter');await hospital.waitForURL(url=>!url.pathname.includes('login'));
  await hospital.goto('http://127.0.0.1:5173/purchase?purchaseId='+id);
  const button=hospital.getByRole('button',{name:'补投至供应商平台',exact:true});await expect(button).toBeVisible();await expect(button).toBeEnabled();
  // 仅本次已获授权的发送请求使用修复版28080；其他读查询仍来自日常8080，无绑定更改。
  await hospital.route('**/api/v1/purchase/orders/'+id+'/send?channel=MCP',async route=>{
    const response=await route.fetch({url:'http://127.0.0.1:28080/api/v1/purchase/orders/'+id+'/send?channel=MCP'});
    await route.fulfill({response});
  });
  const waiting=hospital.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/orders/'+id+'/send?channel=MCP'));
  await button.click();const response=await waiting;const result=await response.json();assert(response.ok()&&result.success,result.message);
  assert.equal(result.data.length,1);assert.equal(result.data[0].channel,'MCP');assert.equal(result.data[0].status,'SENT');
  evidence.delivery=result.data[0];save();await expect(hospital.getByText('已投递至供应商平台',{exact:true})).toBeVisible();
  await expect(hospital.getByText('等待供应商回复',{exact:true})).toBeVisible();await expect(button).toHaveCount(0);
  await hospital.screenshot({path:'output/purchase-delivery-hospital-20261123.png',fullPage:true});
  evidence.checks.push('原单补投成功且院方回查等待供应商回复，按钮收起');save();
  const sc=await browser.newContext({viewport:{width:1600,height:1100}});
  const login=await sc.request.post('http://127.0.0.1:17173/api/auth/login',{data:{username:'testMCP',password:v.MCP_TEST_PASSWORD}});assert(login.ok());
  const {token,...user}=(await login.json()).data;assert(token);await sc.addInitScript(value=>sessionStorage.setItem('spd_auth_user',JSON.stringify(value)),user);
  const supplier=await sc.newPage();supplier.on('pageerror',e=>evidence.pageErrors.push(e.message));await supplier.goto('http://127.0.0.1:17173/');
  await supplier.getByRole('button',{name:'采购流程',exact:true}).click();await expect(supplier.getByRole('combobox',{name:'医院',exact:true})).toHaveValue(instance);
  const row=supplier.getByRole('listitem').filter({hasText:orderNumber});await expect(row).toBeVisible();await row.getByRole('button',{name:'查看采购单',exact:true}).click();
  const detail=supplier.getByRole('region',{name:'院方采购单详情',exact:true});await expect(detail).toContainText(orderNumber);await expect(detail).toContainText('待回复');await expect(detail.getByRole('button',{name:'确认接单',exact:true})).toBeEnabled();
  await supplier.screenshot({path:'output/purchase-delivery-mcp-20261123.png',fullPage:true});
  evidence.checks.push('日常MCP采购流程收到原单，详情待回复且可接单；未代供应商接单或发货');
  const api=await sc.request.get('http://127.0.0.1:17173/api/spd-instances/'+instance+'/drug-purchase-orders/'+id,{headers:{Authorization:'Bearer '+token}});
  assert(api.ok());const remote=(await api.json()).data;assert.equal(remote.order.orderNumber,orderNumber);assert.equal(remote.order.decision,null);evidence.remoteOrder=remote.order;
  assert.equal(remote.totalItems,Number(sql(`SELECT COUNT(*) FROM purchase_order_item WHERE po_id=${id}`)));
  evidence.after=fingerprints();assert.deepEqual(evidence.after,evidence.before,'原订单、明细、审批和原外部发送记录不能被补投修改');
  assert.equal(Number(sql(`SELECT COUNT(*) FROM mcp_purchase_delivery WHERE po_id=${id} AND supplier_id=23`)),1);
  assert.equal(Number(sql(`SELECT COUNT(*) FROM purchase_send_log WHERE po_id=${id} AND channel='MCP' AND status='SENT'`)),1);
  assert.equal(evidence.pageErrors.length,0);evidence.passed=true;
} catch(error){evidence.passed=false;evidence.error=error.message;throw error;}
finally{await browser?.close();evidence.finishedAt=new Date().toISOString();save();}
console.log(JSON.stringify({passed:evidence.passed,orderNumber,checks:evidence.checks,originalOrderAndApprovalPreserved:true},null,2));
