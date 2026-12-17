import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chromium, expect } from '@playwright/test';
import { runSupplierInventoryFlow } from './drug_supplier_inventory_browser_flow.mjs';

// 独立非临床主数据；原采购和拒收后的新采购均通过正常合规、创建、审批及双端页面履约。
const spdRoot = process.env.SPD_Z_ROOT || 'D:/spd-Z-deploy/spd-Z-deploy';
const previewDir = process.env.SPD_Z_PREVIEW_DIR;
const origin = previewDir ? 'http://127.0.0.1:15173' : 'http://127.0.0.1:5173';
const traceOrigin=process.env.SPD_Z_TRACE_ORIGIN || 'http://127.0.0.1:8080';
const supplierOrigin=process.env.MCP_TEST_UI_ORIGIN || 'http://127.0.0.1:17173';
const instance=process.env.MCP_TEST_INSTANCE || 'spd-z-local-drugs';
assert.equal(new URL(traceOrigin).hostname,'127.0.0.1');
const yaml = fs.readFileSync(path.join(spdRoot, 'backend/trace-service/src/main/resources/application.yml'), 'utf8');
const dbUser = yaml.match(/\$\{DB_USER:([^}]+)\}/)[1], dbPassword = yaml.match(/\$\{DB_PASSWORD:([^}]+)\}/)[1];
const env = Object.fromEntries(fs.readFileSync('.env','utf8').split(/\r?\n/).filter(line => /^[A-Z_]+=/.test(line))
  .map(line => [line.slice(0,line.indexOf('=')),line.slice(line.indexOf('=')+1).trim()]));
const q = value => "'" + String(value).replaceAll("'", "''") + "'";
function sql(query) {
  const result = spawnSync('mysql.exe', ['--host=127.0.0.1', '--port=3306', '--user=' + dbUser, '--database=zlspd',
    '--default-character-set=utf8mb4', '--batch', '--raw', '--skip-column-names'],
  { input: query, encoding: 'utf8', env: { ...process.env, MYSQL_PWD: dbPassword } });
  assert.equal(result.status, 0, '非临床补货验收数据库操作失败：' + result.stderr);
  return result.stdout.trim();
}
const tag = randomUUID().slice(0,8), code = 'U5-R-' + tag, name = 'testMCP补货验收-非临床-' + tag;
const marker = 'UAT5-RESTOCK-' + tag;
const guardsOnly=process.argv.includes('--creation-guards-only');
const procurementMenu=process.argv.includes('--procurement-menu');
const acceptanceMenu=process.argv.includes('--acceptance-menu');
const codes = [0,1].map(n => '910' + Date.now() + 'R'.replace('R',String(n)) + '000');
assert(codes.every(value => /^\d{20}$/.test(value)));
const evidence = { tag, marker, startedAt: new Date().toISOString(), scope: guardsOnly?'new-purchase-client-state-guards':'rejected-order-to-independent-restock',
  traceOrigin,
  purchaseEntry:procurementMenu?'采购流程':'药品目录',
  setup: 'SQL文件仅创建非临床首营已审药品；证照、合同、供货关系、采购创建与审批走正常接口，履约走双端页面',
  orders: [], pageErrors: [], requestFailures: [], cleanup: false };
const save = () => fs.writeFileSync(guardsOnly?'output/stage5-restock-creation-guards-evidence.json':'output/stage5-restock-browser-evidence.json',JSON.stringify(evidence,null,2));
let drugId, browser, preview, supplierPreview, api, raw, phase = 'setup';
const log = message => { phase = message; console.log(message); };
async function checked(response) {
  const body = await response.json();
  assert(response.ok() && body.success !== false && !body.code?.startsWith?.('MCP_'),body.message || '接口未成功');
  return body.data;
}
async function clickRequest(page, locator, suffix, method='POST') {
  const waiting = page.waitForResponse(r => r.request().method() === method && r.url().includes(suffix));
  const [response] = await Promise.all([waiting,locator.click()]);
  return checked(response);
}
try {
  if(process.env.MCP_TEST_UI_PREVIEW_DIR) {
    const {preview:start}=await import('vite');
    const uri=new URL(supplierOrigin);assert.equal(uri.hostname,'127.0.0.1');
    const target=process.env.MCP_TEST_API_ORIGIN;assert(target&&new URL(target).hostname==='127.0.0.1');
    supplierPreview=await start({configFile:false,root:process.cwd(),build:{outDir:path.resolve(process.env.MCP_TEST_UI_PREVIEW_DIR)},
      preview:{host:uri.hostname,port:Number(uri.port),strictPort:true,proxy:{'/api':{target,changeOrigin:true,headers:{'X-API-KEY':env.APP_API_KEY}}}}});
  }
  if (previewDir) {
    assert(fs.existsSync(path.join(previewDir,'index.html')));
    // 预览已有构建使用本仓库Vite，避免依赖SPD前端是否安装node_modules。
    const { preview: start } = await import('vite');
    const authProxy = { target:'http://127.0.0.1:8082',changeOrigin:true };
    preview = await start({ configFile:false, root:path.join(spdRoot,'web-vue'),build:{outDir:path.resolve(previewDir)},
      preview:{host:'127.0.0.1',port:15173,strictPort:true,proxy:{'/api/v1/auth':authProxy,'/api/v1/users':authProxy,
        '/api/v1/roles':authProxy,'/api/v1/permissions':authProxy,'/api/v1/organizations':authProxy,'/api/v1/storage':authProxy,
        '/api':{target:traceOrigin,changeOrigin:true}}} });
    log('临时15173预览已启动，结束时自动停止');
  }
  browser = await chromium.launch({channel:'msedge',headless:true,args:['--renderer-process-limit=2','--js-flags=--max-old-space-size=256']});
  const hc = await browser.newContext({viewport:{width:1600,height:1100}}), sc = await browser.newContext({viewport:{width:1600,height:1100}});
  hc.setDefaultTimeout(20000); sc.setDefaultTimeout(20000);
  const hospital = await hc.newPage(), supplier = await sc.newPage();
  for (const page of [hospital,supplier]) {
    page.on('pageerror',error => evidence.pageErrors.push(error.message));
    page.on('requestfailed',request => evidence.requestFailures.push({url:request.url(),failure:request.failure()?.errorText}));
  }
  log('登录两端，创建独立非临床主数据');
  await hospital.goto(origin+'/login');
  await hospital.getByPlaceholder('请输入用户名',{exact:true}).fill('admin');
  await hospital.getByPlaceholder('请输入密码',{exact:true}).fill('admin123');
  await hospital.getByPlaceholder('请输入密码',{exact:true}).press('Enter');
  await hospital.waitForURL(url => !url.pathname.includes('login'));
  const auth = await hospital.evaluate(() => JSON.parse(sessionStorage.getItem('authSession') || localStorage.getItem('authSession')));
  raw = (uri,method='GET',data) => hc.request.fetch(origin+'/api/v1'+uri,{method,headers:{Authorization:'Bearer '+auth.token},...(data===undefined?{}:{data})});
  api = async (uri,method='GET',data) => checked(await raw(uri,method,data));
  const login = await checked(await sc.request.post(supplierOrigin+'/api/auth/login',{data:{username:'testMCP',password:env.MCP_TEST_PASSWORD}}));
  const { token: ignored,...user } = login;
  await sc.addInitScript(value => sessionStorage.setItem('spd_auth_user',JSON.stringify(value)),user);
  await supplier.goto(supplierOrigin+'/');
  if(procurementMenu) {
    await supplier.getByRole('button',{name:'采购流程',exact:true}).click();
    await supplier.getByRole('combobox',{name:'医院'}).selectOption(instance);
    await expect(supplier.getByRole('combobox',{name:'医院'})).toHaveValue(instance);
    await supplier.getByRole('button',{name:'刷新院方订单',exact:true}).waitFor();
  } else {
    await supplier.getByRole('button',{name:'药品目录',exact:true}).click();
    await supplier.getByRole('combobox').first().selectOption(instance);
    await supplier.getByText('院方药品采购单',{exact:true}).click();
  }
  const fixture = fs.readFileSync(new URL('./sql/stage5-restock-fixture.sql',import.meta.url),'utf8')
    .replaceAll('{{code}}',q(code)).replaceAll('{{name}}',q(name));
  drugId = JSON.parse(sql(fixture)).drugId; evidence.drugId=drugId; save();
  await api('/license/suppliers/23/drugs','POST',{drugId,priority:'TEMPORARY',status:'ACTIVE',minOrderQty:1,relationEndDate:'2030-11-19'});
  const item = {drugId,drugCode:code,drugName:name,spec:'TEST-INVALID-NONCLINICAL',unit:'盒',quantity:1,unitPrice:10,expiryReq:'效期≥12个月'};
  const requestFor = round => ({order:{supplierId:23,purchaseType:round?'RESTOCK':'REGULAR',logisticsStatus:'PENDING_APPROVAL',
    platformOrderNo:marker+'-'+round,supplierRemark:'仅供本机非临床补货验收，无效业务单据',totalAmount:10},items:[item]});
  const precheck = () => api('/purchase/compliance-check','POST',{supplierId:23,drugIds:[drugId],items:[item],totalAmount:10});
  const blocked = await precheck(); assert.equal(blocked.allPassed,false);
  assert(blocked.checks.some(check => check.name==='药品注册批件有效性' && !check.passed));
  const blockedCreate = await (await raw('/purchase/orders','POST',requestFor(0))).json();
  assert.equal(blockedCreate.success,false);
  assert.equal(Number(sql(`SELECT COUNT(*) FROM purchase_order WHERE platform_order_no LIKE ${q(marker+'%')}`)),0);
  evidence.missingQualificationBlocked=true;
  // 样张已获授权，仅用于本轮临时药品，不写入既有药品资质。
  const bytes = fs.readFileSync('output/testMCP-invalid-test-specimen.pdf');
  const file = {name:'仅供联调测试-无效证件-'+tag+'.pdf',mimeType:'application/pdf',buffer:bytes};
  await checked(await hc.request.post(origin+'/api/v1/license/drugs/'+drugId+'/licenses/REGISTRATION/upload',{
    headers:{Authorization:'Bearer '+auth.token},multipart:{file,expiryDate:'2030-11-19',licenseNo:'TEST-INVALID-'+tag,issueDate:'2026-11-19'}}));
  await checked(await hc.request.post(origin+'/api/v1/drug-catalog/'+drugId+'/contracts',{
    headers:{Authorization:'Bearer '+auth.token},multipart:{file,supplierId:'23',expiryDate:'2030-11-19'}}));
  const qualified = await precheck(); assert.equal(qualified.allPassed,true);
  evidence.qualifiedChecks=qualified.checks; save();
  // 新单起点由服务端决定，不能让请求中的已审批/已入库状态跳过新单审批。
  evidence.creationGuards=[];
  for(const suppliedStatus of (guardsOnly?['APPROVED','INBOUND_COMPLETE']:[])) {
    log('验证客户端提交 '+suppliedStatus+' 不能跳过新单审批');
    const forged=requestFor(suppliedStatus==='APPROVED'?1:0);
    forged.order.logisticsStatus=suppliedStatus;
    forged.order.approvalStep=999;
    forged.order.platformOrderNo=marker+'-GUARD-'+suppliedStatus;
    const created=await api('/purchase/orders','POST',forged);
    evidence.creationGuards.push({id:created.id,purchaseType:created.purchaseType,suppliedStatus,actualStatus:created.logisticsStatus});save();
    assert.equal(created.logisticsStatus,'PENDING_APPROVAL','客户端状态不能让新采购跳过审批');
    assert.equal(created.approvalStep,1);
    const denied=await (await raw('/purchase/orders/'+created.id+'/send?channel=MCP','POST')).json();
    assert.equal(denied.success,false);
  }
  if(guardsOnly) {
    evidence.passed=true;
  } else {
  let originalSnapshot;
  const getAcceptance = poId => sc.request.get(supplierOrigin+'/api/spd-instances/'+instance+'/drug-purchase-orders/'+poId+'/acceptance',{
    headers:{Authorization:'Bearer '+login.token}});
  for (let round=0;round<2;round++) {
    log(round?'拒收后正常新建补货单，独立审批':'正常创建原采购单并逐步审批');
    const report=await precheck(); assert.equal(report.allPassed,true);
    if(round) assert(report.checks.find(check=>check.name==='重复采购检测').passed,'已拒收结束的原单不应当作未履约重复采购');
    const order=await api('/purchase/orders','POST',requestFor(round));
    assert.equal(order.logisticsStatus,'PENDING_APPROVAL'); assert.equal(order.approvalStep,1);
    const row={id:order.id,number:order.poNumber,purchaseType:order.purchaseType,steps:[]}; evidence.orders.push(row);save();
    assert.equal((await getAcceptance(order.id)).status(),404);
    const premature=await (await raw('/purchase/orders/'+order.id+'/send','POST')).json();
    assert.equal(premature.success,false,'未审批补货单不应能投递供应商');
    assert.equal(sql(`SELECT logistics_status FROM purchase_order WHERE id=${order.id}`),'PENDING_APPROVAL');
    let context=await api('/approvals/'+order.id+'/execution?type='+order.approvalFlowType);
    assert.equal(context.snapshots.length,1);
    const flow=typeof context.snapshots[0].flow_json==='string'?JSON.parse(context.snapshots[0].flow_json):context.snapshots[0].flow_json;
    const steps=flow.steps.filter(step=>step.enabled).length; assert(steps>0);
    row.snapshotId=Number(sql(`SELECT id FROM approval_execution_snapshot WHERE business_type='purchase' AND business_id=${order.id}`));
    if(round) assert.notEqual(row.snapshotId,evidence.orders[0].snapshotId);
    assert.equal(context.decisionVersion,0,'新单不能沿用原单审批版本');
    assert.equal(context.requiresDistinctApprovers,false,'当前测试仅有管理员，不降低多账号审批策略');
    for(let step=0;step<steps;step++) {
      context=await api('/approvals/'+order.id+'/execution?type='+order.approvalFlowType);
      await api('/approvals/'+order.id+'/approve?type='+order.approvalFlowType+'&expectedVersion='+context.decisionVersion,'POST');
      row.steps.push({step:step+1,expectedVersion:context.decisionVersion});save();
    }
    assert.equal(sql(`SELECT logistics_status FROM purchase_order WHERE id=${order.id}`),'APPROVED');
    row.approvalSteps=steps;row.unapprovedSendBlocked=true;
    await hospital.goto(origin+'/purchase?purchaseId='+order.id);
    await clickRequest(hospital,hospital.getByRole('button',{name:'发送至供应商平台',exact:true}),'/orders/'+order.id+'/send');
    await supplier.getByRole('button',{name:'刷新院方订单',exact:true}).click();
    await supplier.getByRole('listitem').filter({hasText:order.poNumber}).getByRole('button',{name:'查看采购单',exact:true}).click();
    const detail=supplier.getByRole('region',{name:'院方采购单详情',exact:true});
    await clickRequest(supplier,detail.getByRole('button',{name:'确认接单',exact:true}),'/drug-purchase-orders/'+order.id+'/decision');
    await detail.getByRole('button',{name:'登记发货',exact:true}).click();
    await detail.getByLabel('物流单号',{exact:true}).fill(marker+'-'+round);
    await detail.getByLabel('承运商',{exact:true}).fill('非临床补货验收');
    await clickRequest(supplier,detail.getByRole('button',{name:'确认发货',exact:true}),'/drug-purchase-orders/'+order.id+'/shipment');
    await hospital.reload(); await hospital.getByRole('button',{name:'更新状态',exact:true}).click();
    const logistics=hospital.getByRole('dialog',{name:/物流状态/});
    await logistics.getByText('选择目标状态',{exact:true}).click();
    await hospital.getByRole('option',{name:'确认到货',exact:true}).click();
    await clickRequest(hospital,logistics.getByRole('button',{name:'确认',exact:true}),'/orders/'+order.id+'/logistics-status');
    log(round?'补货单扫码接收、确认入库及双单核对':'原单扫码拒收并结束履约');
    await hospital.getByRole('button',{name:'进入验收入库',exact:true}).click();
    const arrival=hospital.getByRole('dialog',{name:'登记本次到货',exact:true});
    const receipt=await clickRequest(hospital,arrival.getByRole('button',{name:'登记并进入验收',exact:true}),'/receipts/generate/'+order.id+'/arrival');
    row.receiptId=receipt.id;save();await hospital.waitForURL(url=>url.pathname==='/inbound');
    const drawer=hospital.locator('.el-drawer').filter({hasText:'入库单详情'});
    await drawer.getByRole('button',{name:'扫码验收',exact:true}).click();
    const scan=hospital.getByRole('dialog',{name:'扫码验收',exact:true});
    await scan.locator('.el-select__wrapper').click();await hospital.getByRole('option').filter({hasText:name}).click();
    await scan.getByPlaceholder('扫码识别的实际到货批号（必填，PRD2 §8.3）').fill(marker+'-'+round);
    await scan.getByPlaceholder('yyyy-MM-dd，实物标签有效期（必填）').fill('2029-11-19');
    await scan.getByPlaceholder('扫码枪扫入 20 位追溯码后回车（自动提交）').fill(codes[round]);
    const verification=await clickRequest(hospital,scan.getByRole('button',{name:'扫码登记（1盒）',exact:true}),'/receipts/'+receipt.id+'/verify-code');
    assert(verification.passed);await scan.getByRole('button',{name:'取消',exact:true}).click();
    if(!round) {
      await drawer.getByRole('button',{name:'核对详情',exact:true}).last().click();
      const review=hospital.getByRole('dialog',{name:'入库明细核对',exact:true});
      await review.getByRole('button',{name:'拒收此码',exact:true}).click();
      const prompt=hospital.getByRole('dialog',{name:'码级拒收',exact:true});
      await prompt.getByRole('textbox').fill('非临床测试：原单包装破损，补货另建采购单');
      await prompt.getByRole('button',{name:'确定',exact:true}).click();
      await review.getByText('非临床测试：原单包装破损，补货另建采购单',{exact:true}).waitFor();
      await review.getByRole('button',{name:/关闭/}).first().click();
    }
    await drawer.getByRole('button',{name:'确认入库',exact:true}).click();
    const confirm=hospital.getByRole('dialog',{name:'确认入库',exact:true});
    await confirm.locator('.el-select__wrapper').click();await hospital.getByRole('option').filter({hasText:'中心药库'}).first().click();
    if(!round) await confirm.getByRole('spinbutton').last().fill('0');
    await clickRequest(hospital,confirm.getByRole('button',{name:'确认入库',exact:true}),'/receipts/'+receipt.id+'/confirm');
    const acceptance=await checked(await getAcceptance(order.id));
    assert.equal(acceptance.receipt.receivedQty,round);assert.equal(acceptance.receipt.rejectedQty,1-round);
    assert.equal(acceptance.receipt.remainingQty,0);assert.equal(acceptance.receipt.fulfillmentComplete,true);
    row.acceptance=acceptance;
    await clickRequest(supplier,detail.getByRole('button',{name:'刷新采购单',exact:true}),'/drug-purchase-orders/'+order.id+'?','GET');
    await detail.getByRole('status').filter({hasText:round?'已入库':'验收拒收'}).waitFor();
    await detail.getByRole('button',{name:'查看院方验收结果',exact:true}).click();
    await expect(detail.getByRole('region',{name:'院方验收结果',exact:true})).toContainText('实收 '+round+' · 拒收 '+(1-round));
    await supplier.screenshot({path:'output/stage5-restock-'+round+'-mcp.png',fullPage:true,animations:'disabled'});
    if(!round) {
      originalSnapshot=JSON.stringify(acceptance);
      const line=Number(sql(`SELECT id FROM purchase_order_item WHERE po_id=${order.id}`));
      const ended=await (await raw('/inbound/receipts/generate/'+order.id+'/arrival','POST',{requestId:randomUUID(),quantities:{[line]:1}})).json();
      assert.equal(ended.success,false);assert(ended.message.includes('补货须新建采购单'));
    } else {
      assert.equal(JSON.stringify(await checked(await getAcceptance(evidence.orders[0].id))),originalSnapshot);
      const stock=await api('/inventory/batch-detail/page?drugId='+drugId);
      assert.equal(stock.totalElements,1);assert.equal(stock.content[0].quantity,1);assert.equal(Number(stock.content[0].totalAmount),10);
      assert.equal(stock.content[0].batchNo,marker+'-1');
      const trace=await api('/trace/'+codes[1]);assert.equal(trace.status,'IN_STOCK');
      assert.equal(Number(sql(`SELECT COUNT(*) FROM trace_code_lifecycle WHERE trace_code=${q(codes[0])}`)),0);
      row.inventory={quantity:1,amount:10,batch:marker+'-1'};
      if(process.argv.includes('--supplier-stock')) row.supplierStock=await runSupplierInventoryFlow({supplier,sc,api,raw,login,
        instance,supplierOrigin,drugId,code,name,traceCode:codes[1],marker,sql,q,checked,log,row});
    }
    if(!row.supplierStock) await detail.getByRole('button',{name:'关闭采购单',exact:true}).click();
    if(acceptanceMenu) {
      await supplier.getByRole('button',{name:'验收管理',exact:true}).click();
      await supplier.getByRole('combobox',{name:'医院'}).selectOption(instance);
      await expect(supplier.getByRole('combobox',{name:'医院'})).toHaveValue(instance);
      await supplier.getByRole('listitem').filter({hasText:order.poNumber}).getByRole('button',{name:'查看验收结果',exact:true}).click();
      const acceptanceDetail=supplier.getByRole('region',{name:'院方采购单详情',exact:true});
      const results=acceptanceDetail.getByRole('region',{name:'院方验收结果',exact:true});
      await expect(results).toContainText('实收 '+round+' · 拒收 '+(1-round));
      await expect(results).toContainText(marker+'-'+round);
      assert.equal(await acceptanceDetail.getByRole('button',{name:'登记发货',exact:true}).count(),0);
      assert.equal(await acceptanceDetail.getByRole('button',{name:'确认接单',exact:true}).count(),0);
      await supplier.screenshot({path:'output/stage5-restock-'+round+'-acceptance.png',fullPage:true,animations:'disabled'});
      row.acceptanceMenuReadback=true;
      await supplier.getByRole('button',{name:'采购流程',exact:true}).click();
      await supplier.getByRole('button',{name:'刷新院方订单',exact:true}).waitFor();
    }
    save();
  }
  assert.equal(evidence.pageErrors.length,0);
  evidence.originalUnchanged=true;evidence.independentApprovals=true;evidence.passed=true;
  }
} catch(error) {
  evidence.passed=false;evidence.error={phase,message:String(error.message).replace(/Bearer\s+[^\s]+/g,'Bearer [redacted]')};
  save();throw new Error(evidence.error.message);
} finally {
  try {
  // 先正常删除本轮上传的对象，再删临时业务行；审计与证照版本历史保留。
  if(drugId) {
    assert.equal(Number(sql(`SELECT COUNT(*) FROM drug_dict WHERE id=${Number(drugId)} AND hospital_drug_code=${q(code)} AND generic_name=${q(name)}`)),1);
    const contracts=JSON.parse(sql(`SELECT COALESCE(JSON_ARRAYAGG(id),JSON_ARRAY()) FROM drug_contract WHERE drug_id=${drugId}`));
    const licenses=JSON.parse(sql(`SELECT COALESCE(JSON_ARRAYAGG(id),JSON_ARRAY()) FROM drug_product_license WHERE drug_id=${drugId}`));
    for(const id of contracts) await api('/drug-catalog/contracts/'+Number(id),'DELETE');
    for(const id of licenses) await api('/license/drug-licenses/'+Number(id)+'/delete-file','POST');
    sql(`START TRANSACTION;
      DELETE FROM return_order_item WHERE return_id IN(SELECT id FROM return_order WHERE drug_id=${drugId} AND notes=${q(marker)});
      DELETE FROM approval_execution_snapshot WHERE business_type='return' AND business_id IN(SELECT id FROM return_order WHERE drug_id=${drugId} AND notes=${q(marker)});
      DELETE FROM return_order WHERE drug_id=${drugId} AND notes=${q(marker)}; COMMIT;`);
    const found=sql(`SELECT id FROM purchase_order WHERE platform_order_no LIKE ${q(marker+'%')}`);
    const ids=found?found.split(/\s+/).map(Number).join(','):null;
    if(ids) sql(`START TRANSACTION;
      DELETE FROM trace_verification_record WHERE receipt_id IN(SELECT id FROM inbound_receipt WHERE source_type='PURCHASE' AND source_id IN(${ids}));
      DELETE FROM inbound_item WHERE receipt_id IN(SELECT id FROM inbound_receipt WHERE source_type='PURCHASE' AND source_id IN(${ids}));
      DELETE FROM inbound_receipt WHERE source_type='PURCHASE' AND source_id IN(${ids});
      DELETE FROM logistics_tracking_log WHERE po_id IN(${ids}); DELETE FROM purchase_send_log WHERE po_id IN(${ids});
      DELETE FROM mcp_purchase_delivery WHERE po_id IN(${ids}); DELETE FROM purchase_order_item WHERE po_id IN(${ids});
      DELETE FROM approval_execution_snapshot WHERE business_type='purchase' AND business_id IN(${ids});
      DELETE FROM purchase_order WHERE id IN(${ids}); COMMIT;`);
    sql(`START TRANSACTION; DELETE FROM inventory_log WHERE drug_id=${drugId};
      DELETE FROM trace_upload_log WHERE trace_code IN(${codes.map(q).join(',')});
      DELETE FROM trace_code_status_log WHERE trace_code IN(${codes.map(q).join(',')});
      DELETE FROM trace_code_lifecycle WHERE drug_id=${drugId}; DELETE FROM inventory WHERE drug_id=${drugId};
      DELETE FROM drug_product_license WHERE drug_id=${drugId}; DELETE FROM supplier_drug WHERE drug_id=${drugId};
      DELETE FROM drug_dict WHERE id=${drugId}; COMMIT;`);
    for(const traceCode of codes) {
      const scan=spawnSync('docker',['exec','dt-redis','redis-cli','--raw','--scan','--pattern','spd:cache:traceDetail::logs-v2:'+traceCode+':*'],{encoding:'utf8'});
      assert.equal(scan.status,0);
      for(const key of scan.stdout.trim().split(/\r?\n/).filter(Boolean)) {
        assert(key.startsWith('spd:cache:traceDetail::logs-v2:'+traceCode+':'));
        assert.equal(spawnSync('docker',['exec','dt-redis','redis-cli','DEL',key],{encoding:'utf8'}).status,0);
      }
    }
    const residue=JSON.parse(sql(`SELECT JSON_OBJECT('drug',(SELECT COUNT(*) FROM drug_dict WHERE id=${drugId}),
      'orders',(SELECT COUNT(*) FROM purchase_order WHERE platform_order_no LIKE ${q(marker+'%')}),
      'inventory',(SELECT COUNT(*) FROM inventory WHERE drug_id=${drugId}),
      'lifecycle',(SELECT COUNT(*) FROM trace_code_lifecycle WHERE drug_id=${drugId}),
      'licenses',(SELECT COUNT(*) FROM drug_product_license WHERE drug_id=${drugId}),
      'contracts',(SELECT COUNT(*) FROM drug_contract WHERE drug_id=${drugId}),
      'supply',(SELECT COUNT(*) FROM supplier_drug WHERE drug_id=${drugId}))`));
    assert(Object.values(residue).every(value=>value===0));evidence.cleanup=true;evidence.residue=residue;
  }
  } finally {
    await browser?.close();
    if(supplierPreview) {supplierPreview.httpServer.closeAllConnections();await new Promise((resolve,reject)=>supplierPreview.httpServer.close(error=>error?reject(error):resolve()));evidence.supplierPreviewStopped=true;}
    if(preview) {preview.httpServer.closeAllConnections();await new Promise((resolve,reject)=>preview.httpServer.close(error=>error?reject(error):resolve()));evidence.previewStopped=true;}
    evidence.finishedAt=new Date().toISOString();save();console.log('非临床补货数据清理：'+evidence.cleanup);
  }
}
