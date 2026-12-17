import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { chromium, expect } from '@playwright/test';
import { runWarehouseFlow } from './drug_warehouse_browser_flow.mjs';
import { runArrivalsFlow } from './drug_arrivals_browser_flow.mjs';

// 本机真实双端验收；临时业务夹具明确标注非临床，结束时按本次主键清理，审计日志保留。
const spdRoot = process.env.SPD_Z_ROOT || 'D:/spd-Z-deploy/spd-Z-deploy';
const previewDirectory = process.env.SPD_Z_PREVIEW_DIR;
const hospitalOrigin = process.env.SPD_Z_UI_URL || (previewDirectory ? 'http://127.0.0.1:15173' : 'http://127.0.0.1:5173');
const traceOrigin = process.env.SPD_Z_TRACE_ORIGIN || 'http://127.0.0.1:8080';
const yaml = fs.readFileSync(path.join(spdRoot, 'backend/trace-service/src/main/resources/application.yml'), 'utf8');
const dbUser = yaml.match(/\$\{DB_USER:([^}]+)\}/)[1];
const dbPassword = yaml.match(/\$\{DB_PASSWORD:([^}]+)\}/)[1];
const values = Object.fromEntries(fs.readFileSync('.env', 'utf8').split(/\r?\n/)
  .filter(line => /^[A-Z_]+=/.test(line)).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]));
function sql(query) {
  const result = spawnSync('mysql.exe', ['--host=127.0.0.1', '--port=3306', '--user=' + dbUser,
    '--database=zlspd', '--default-character-set=utf8mb4', '--batch', '--raw', '--skip-column-names'],
  { input: query, encoding: 'utf8', env: { ...process.env, MYSQL_PWD: dbPassword } });
  if (result.status !== 0) throw new Error('本轮验收 SQL 失败：' + result.stderr);
  return result.stdout.trim();
}
const tag = randomUUID().slice(0, 8);
// 资源紧张时拆成独立浏览器运行；范围和证据文件分开，避免把单场景通过当成全套通过。
const warehouseOnly = process.argv.includes('--warehouse-only');
const warehouseRequested = warehouseOnly || process.argv.includes('--warehouse');
const multipleArrivals = process.argv.includes('--multiple-arrivals');
const evidencePath = multipleArrivals ? 'output/stage5-arrivals-browser-evidence.json' : process.argv.includes('--warehouse-gain') ? 'output/stage5-gain-browser-evidence.json'
  : warehouseOnly ? 'output/stage5-warehouse-browser-evidence.json' : 'output/stage5-browser-evidence.json';
const evidence = { tag, scope: multipleArrivals ? 'multiple-arrivals-and-closed-rejections' : warehouseOnly ? 'warehouse-with-full-acceptance' : warehouseRequested ? 'acceptance-and-warehouse' : 'acceptance-three-cases',
  uiOrigin: hospitalOrigin, traceOrigin, uiMode: previewDirectory ? 'built-preview' : 'development',
  startedAt: new Date().toISOString(), cases: [], setup: '明确非临床的已审批采购夹具；投递、接单、发货、到货、扫码、拒收及确认走真实页面', cleanup: false };
const fixtures = [];
let browser, hospital, supplier, previewServer, phase = 'setup';
const q = value => "'" + String(value).replaceAll("'", "''") + "'";
const save = () => fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
function log(value) { phase = value; console.log(value); }
async function checked(response) {
  const body = await response.json();
  assert(response.ok() && body.success !== false && !body.code?.startsWith?.('MCP_'), body.message || JSON.stringify(body));
  return body.data;
}
async function clickRequest(page, locator, suffix, method = 'POST') {
  const waiting = page.waitForResponse(response => response.request().method() === method && response.url().includes(suffix));
  const [response] = await Promise.all([waiting, locator.click()]);
  return checked(response);
}
async function prompt(page, title, value) {
  const dialog = page.getByRole('dialog', { name: title, exact: true });
  await dialog.getByRole('textbox').fill(value);
  await dialog.getByRole('button', { name: '确定', exact: true }).click();
}
try {
  if (previewDirectory) {
    // 只读复用已检查的构建产物，独立端口代理真实本机后端，不加载或写入项目 Vite 配置。
    assert(fs.existsSync(path.join(previewDirectory, 'index.html')), '前端构建产物不存在');
    const origin = new URL(hospitalOrigin);
    assert.equal(origin.hostname, '127.0.0.1', '临时预览仅允许回环地址');
    assert.equal(new URL(traceOrigin).hostname, '127.0.0.1', '临时后端仅允许回环地址');
    const { preview } = await import(pathToFileURL(path.join(spdRoot, 'web-vue/node_modules/vite/dist/node/index.js')).href);
    const authProxy = { target: 'http://127.0.0.1:8082', changeOrigin: true };
    previewServer = await preview({ configFile: false, root: path.join(spdRoot, 'web-vue'),
      build: { outDir: path.resolve(previewDirectory) }, preview: { host: origin.hostname, port: Number(origin.port), strictPort: true,
        proxy: { '/api/v1/auth': authProxy, '/api/v1/users': authProxy, '/api/v1/roles': authProxy,
          '/api/v1/permissions': authProxy, '/api/v1/organizations': authProxy, '/api/v1/storage': authProxy,
          '/api': { target: traceOrigin, changeOrigin: true } } } });
    log('启动临时构建预览 ' + hospitalOrigin + '，结束后自动停止');
  }
  const quantityArg = process.argv.find(value => value.startsWith('--warehouse-quantity='));
  const warehouseQuantity = quantityArg ? Number(quantityArg.split('=')[1]) : 3;
  assert(Number.isSafeInteger(warehouseQuantity) && warehouseQuantity >= 3 && warehouseQuantity <= 99, '院内流转测试数量须为 3 至 99');
  const fullQty = warehouseRequested ? warehouseQuantity : 2;
  const scenarios = multipleArrivals ? [['分批首批拒收', 2, 1], ['分批全部接收', 2, 2]]
    : [['全收', fullQty, fullQty], ['部分拒收', 2, 1], ['全拒', 1, 0]];
  for (const [index, [label, count, accepted]] of (warehouseOnly ? scenarios.slice(0, 1) : scenarios).entries()) {
    const code = 'U5-' + tag + '-' + index, po = 'UAT5-' + tag + '-' + index;
    const name = 'testMCP第五阶段-非临床-' + tag + '-' + label;
    const row = JSON.parse(sql(`START TRANSACTION;
      INSERT INTO drug_dict(his_code,hospital_drug_code,generic_name,specification,purchase_price,retail_price,enabled,first_time_audit_status)
      VALUES(${q(code)},${q(code)},${q(name)},'仅供本机验收，非临床',10,10,1,'APPROVED'); SET @drug=LAST_INSERT_ID();
      INSERT INTO purchase_order(po_number,supplier_id,org_id,logistics_status,item_count,total_amount,buyer,purchase_type,approval_step,approval_flow_type)
      VALUES(${q(po)},23,100,'APPROVED',1,${count * 10},'本机非临床验收','REGULAR',2,'low'); SET @po=LAST_INSERT_ID();
      INSERT INTO purchase_order_item(po_id,drug_id,drug_code,drug_name,spec,unit,quantity,unit_price,amount)
      VALUES(@po,@drug,${q(code)},${q(name)},'非临床验收','盒',${count},10,${count * 10});
      SELECT JSON_OBJECT('drugId',@drug,'poId',@po); COMMIT;`));
    fixtures.push({ ...row, code, po, name, label, count, accepted, index,
      codes: Array.from({ length: count }, (_, n) => '910' + Date.now() + index + String(n).padStart(3, '0')) });
  }
  browser = await chromium.launch({ channel: 'msedge', headless: true,
    args: ['--renderer-process-limit=2', '--js-flags=--max-old-space-size=256'] });
  const hospitalContext = await browser.newContext({ viewport: { width: 1600, height: 1100 } });
  const supplierContext = await browser.newContext({ viewport: { width: 1600, height: 1100 } });
  hospitalContext.setDefaultTimeout(20000); supplierContext.setDefaultTimeout(20000);
  hospital = await hospitalContext.newPage(); supplier = await supplierContext.newPage();
  evidence.pageErrors = []; evidence.inboundRequests = []; evidence.requestFailures = []; evidence.consoleErrors = [];
  hospital.on('pageerror', error => evidence.pageErrors.push(error.message));
  hospital.on('console', message => {
    if (message.type() === 'error') evidence.consoleErrors.push(message.text().replace(/Bearer\s+[^\s]+/g, 'Bearer [redacted]').slice(0, 500));
  });
  hospital.on('requestfailed', request => evidence.requestFailures.push({ url: request.url(), failure: request.failure()?.errorText }));
  hospital.on('request', request => {
    if (request.url().includes('/inbound/') && request.method() !== 'GET') evidence.inboundRequests.push({ method: request.method(), url: request.url() });
  });
  log('登录 SPD-Z 与 MCP');
  await hospital.goto(hospitalOrigin + '/login');
  await hospital.getByPlaceholder('请输入用户名', { exact: true }).fill('admin');
  await hospital.getByPlaceholder('请输入密码', { exact: true }).fill('admin123');
  await hospital.getByPlaceholder('请输入密码', { exact: true }).press('Enter');
  await hospital.waitForURL(url => !url.pathname.includes('login'));
  const auth = await hospital.evaluate(() => JSON.parse(sessionStorage.getItem('authSession') || localStorage.getItem('authSession')));
  assert(auth.token, 'SPD 登录未返回 token');
  const api = async (uri, method = 'GET', data) => checked(await hospitalContext.request.fetch(hospitalOrigin + '/api/v1' + uri,
    { method, headers: { Authorization: 'Bearer ' + auth.token }, ...(data === undefined ? {} : { data }) }));
  const login = await checked(await supplierContext.request.post('http://127.0.0.1:17173/api/auth/login',
    { data: { username: 'testMCP', password: values.MCP_TEST_PASSWORD } }));
  assert(login.permissions.includes('drugs:purchase:ship'));
  const { token: ignored, ...user } = login;
  await supplierContext.addInitScript(value => sessionStorage.setItem('spd_auth_user', JSON.stringify(value)), user);
  await supplier.goto('http://127.0.0.1:17173/');
  await supplier.getByRole('button', { name: '药品目录', exact: true }).click();
  await supplier.getByRole('combobox').first().selectOption('spd-z-local-drugs');
  await supplier.getByText('院方药品采购单', { exact: true }).click();
  for (const fixture of fixtures) {
    log(fixture.label + '：院方投递、供应商接单发货');
    const { poId, count, accepted, index } = fixture;
    const unpublished = await supplierContext.request.get('http://127.0.0.1:17173/api/spd-instances/spd-z-local-drugs/drug-purchase-orders/' + poId + '/acceptance',
      { headers: { Authorization: 'Bearer ' + login.token } });
    assert.equal(unpublished.status(), 404, '未投递的院内单据不能由 MCP 回查：' + (unpublished.status() === 404 ? '' : await unpublished.text()));
    await hospital.goto(hospitalOrigin + '/purchase?purchaseId=' + poId);
    await clickRequest(hospital, hospital.getByRole('button', { name: '发送至供应商平台', exact: true }), '/orders/' + poId + '/send');
    await supplier.getByRole('button', { name: '刷新院方订单', exact: true }).click();
    const orderRow = supplier.locator('li').filter({ hasText: fixture.po });
    await orderRow.getByRole('button', { name: '查看明细', exact: true }).click();
    const detail = supplier.getByRole('region', { name: '院方采购单详情', exact: true });
    await clickRequest(supplier, detail.getByRole('button', { name: '确认接单', exact: true }), '/drug-purchase-orders/' + poId + '/decision');
    await detail.getByRole('button', { name: '登记发货', exact: true }).click();
    await detail.getByLabel('物流单号', { exact: true }).fill('UAT5-' + tag + '-' + index);
    await detail.getByLabel('承运商', { exact: true }).fill('仅供本机验收');
    await clickRequest(supplier, detail.getByRole('button', { name: '确认发货', exact: true }), '/drug-purchase-orders/' + poId + '/shipment');
    await hospital.reload();
    await hospital.getByRole('button', { name: '更新状态', exact: true }).click();
    const logistics = hospital.getByRole('dialog', { name: /物流状态/ });
    await logistics.getByText('选择目标状态', { exact: true }).click();
    await hospital.getByRole('option', { name: '确认到货', exact: true }).click();
    await clickRequest(hospital, logistics.getByRole('button', { name: '确认', exact: true }), '/orders/' + poId + '/logistics-status');
    if (multipleArrivals) {
      const result = await runArrivalsFlow({ hospital, hospitalContext, supplier, supplierContext, auth, login, detail,
        fixture, tag, sql, q, api, checked, clickRequest, prompt, log });
      evidence.cases.push({ ...fixture, ...result }); save();
      await detail.getByRole('button', { name: '关闭采购单', exact: true }).click();
      continue;
    }
    // 新入口先登记本次实物到货数量；默认全部剩余数量，普通全单验收仍沿用同一后续流程。
    await hospital.getByRole('button', { name: '进入验收入库', exact: true }).click();
    const arrival = hospital.getByRole('dialog', { name: '登记本次到货', exact: true });
    const receipt = await clickRequest(hospital, arrival.getByRole('button', { name: '登记并进入验收', exact: true }), '/receipts/generate/' + poId + '/arrival');
    fixture.receiptId = receipt.id;
    console.log('验收单', receipt.id);
    await hospital.waitForURL(url => url.pathname === '/inbound');
    log(fixture.label + '：真实页面扫码验收');
    const drawer = hospital.locator('.el-drawer').filter({ hasText: '入库单详情' });
    await drawer.getByRole('button', { name: '扫码验收', exact: true }).click();
    const scan = hospital.getByRole('dialog', { name: '扫码验收', exact: true });
    await scan.locator('.el-select__wrapper').click();
    await hospital.getByRole('option').filter({ hasText: fixture.name }).click();
    if (index === 1) {
      await scan.getByRole('button', { name: '拆分另一批次', exact: true }).click();
      await prompt(hospital, '拆分批次', '1');
      await prompt(hospital, '实物批号', 'UAT5-' + tag + '-B');
      await prompt(hospital, '实物效期', '2029-11-19');
      await hospital.getByText('批次已拆分，请选择对应批次逐码采集', { exact: true }).waitFor();
    }
    for (let n = 0; n < count; n++) {
      if (index === 1 && n === 1) {
        await scan.locator('.el-select__wrapper').click();
        await hospital.getByRole('option').filter({ hasText: 'UAT5-' + tag + '-B' }).click();
      }
      await scan.getByPlaceholder('扫码识别的实际到货批号（必填，PRD2 §8.3）').fill('UAT5-' + tag + (index === 1 && n === 1 ? '-B' : '-A'));
      await scan.getByPlaceholder('yyyy-MM-dd，实物标签有效期（必填）').fill('2029-11-19');
      await scan.getByPlaceholder('扫码枪扫入 20 位追溯码后回车（自动提交）').fill(fixture.codes[n]);
      const scanButton = scan.getByRole('button', { name: '扫码登记（1盒）', exact: true });
      let result;
      if (index === 0 && n === 0) {
        // 真实请求照常落库，仅暂缓响应交付，重现操作员在上一笔回读前扫入下一盒的情形。
        let release, reached;
        const gate = new Promise(resolve => { release = resolve; });
        const intercepted = new Promise(resolve => { reached = resolve; });
        await hospital.route('**/inbound/receipts/' + receipt.id + '/verify-code', async route => {
          const response = await route.fetch(); reached(); await gate; await route.fulfill({ response });
        }, { times: 1 });
        const response = hospital.waitForResponse(response => response.url().includes('/receipts/' + receipt.id + '/verify-code') && response.request().method() === 'POST');
        await scanButton.click(); await intercepted;
        const input = scan.getByPlaceholder('扫码枪扫入 20 位追溯码后回车（自动提交）');
        await input.fill(fixture.codes[1]); await input.press('Enter');
        await hospital.getByText('上一盒正在核验，请稍后重试', { exact: true }).waitFor();
        release(); result = await checked(await response);
        await expect(scanButton).toBeEnabled();
        assert.equal(await input.inputValue(), fixture.codes[1], '上一笔扫码覆盖了下一盒输入');
        assert.equal(evidence.inboundRequests.filter(request => request.url.endsWith('/' + receipt.id + '/verify-code')).length, 1, '处理中重复回车发出了并发扫码请求');
        evidence.fastScanInputPreserved = true;
      } else {
        result = await clickRequest(hospital, scanButton, '/receipts/' + receipt.id + '/verify-code');
        await expect(scanButton).toBeEnabled();
      }
      assert(result.passed, '本地实采核验未通过');
    }
    await scan.getByRole('button', { name: '取消', exact: true }).click();
    if (accepted < count) {
      await drawer.getByRole('button', { name: '核对详情', exact: true }).last().click();
      const review = hospital.getByRole('dialog', { name: '入库明细核对', exact: true });
      await review.getByRole('button', { name: '拒收此码', exact: true }).last().click();
      await prompt(hospital, '码级拒收', '非临床验收样本：外包装破损');
      await review.getByText('非临床验收样本：外包装破损', { exact: true }).waitFor();
      await review.getByRole('button', { name: /关闭/ }).first().click();
    }
    await drawer.getByRole('button', { name: '确认入库', exact: true }).click();
    const confirm = hospital.getByRole('dialog', { name: '确认入库', exact: true });
    await confirm.locator('.el-select__wrapper').click();
    await hospital.getByRole('option').filter({ hasText: '中心药库' }).first().click();
    if (accepted < count) await confirm.getByRole('spinbutton').last().fill('0');
    await clickRequest(hospital, confirm.getByRole('button', { name: '确认入库', exact: true }), '/receipts/' + receipt.id + '/confirm');
    log(fixture.label + '：MCP 回查与实际库存/追溯核对');
    await detail.getByRole('button', { name: '刷新采购单', exact: true }).click();
    await detail.getByRole('button', { name: '查看院方验收结果', exact: true }).click();
    const acceptance = detail.getByRole('region', { name: '院方验收结果', exact: true });
    await acceptance.getByText('院方已确认验收', { exact: true }).waitFor();
    assert((await acceptance.innerText()).includes('实收 ' + accepted + ' · 拒收 ' + (count - accepted)));
    if (accepted < count) await acceptance.getByText('非临床验收样本：外包装破损', { exact: true }).waitFor();
    const status = accepted === count ? 'INBOUND_COMPLETE' : accepted ? 'INBOUND_PARTIAL' : 'INBOUND_REJECTED';
    const dbResult = JSON.parse(sql(`SELECT JSON_OBJECT('status',(SELECT logistics_status FROM purchase_order WHERE id=${poId}),
      'quantity',(SELECT COALESCE(SUM(quantity),0) FROM inventory WHERE drug_id=${fixture.drugId}),
      'codes',(SELECT COUNT(*) FROM trace_code_lifecycle WHERE drug_id=${fixture.drugId}),
      'events',(SELECT COUNT(*) FROM logistics_tracking_log WHERE po_id=${poId} AND to_status=${q(status)}));`));
    assert.equal(dbResult.status, status); assert.equal(dbResult.quantity, accepted); assert.equal(dbResult.codes, accepted); assert.equal(dbResult.events, 1);
    await api('/inbound/receipts/' + receipt.id + '/confirm', 'POST');
    assert.equal(Number(sql(`SELECT COALESCE(SUM(quantity),0) FROM inventory WHERE drug_id=${fixture.drugId}`)), accepted);
    const batches = await api('/inventory/batch-detail/page?drugId=' + fixture.drugId);
    assert.equal(batches.totalElements, accepted ? 1 : 0);
    if (accepted) {
      assert.equal(Number(batches.content[0].unitPrice), 10);
      assert.equal(Number(batches.content[0].totalAmount), accepted * 10);
    }
    await supplier.screenshot({ path: 'output/stage5-mcp-' + index + '.png', fullPage: true, animations: 'disabled' });
    await hospital.screenshot({ path: 'output/stage5-spd-' + index + '.png', fullPage: true, animations: 'disabled' });
    for (let n = 0; n < count; n++) {
      const response = await hospitalContext.request.get('http://127.0.0.1:5173/api/v1/trace/' + fixture.codes[n],
        { headers: { Authorization: 'Bearer ' + auth.token } });
      if (n < accepted) {
        const trace = await checked(response);
        assert.equal(trace.status, 'IN_STOCK');
        assert.equal(trace.batchNo, 'UAT5-' + tag + '-A');
        assert(trace.expiryDate.startsWith('2029-11-19'));
      } else {
        const result = await response.json(); assert.equal(result.success, false);
        assert(result.message.includes('追溯码不存在'), '拒收码不应形成入库追溯生命周期');
      }
    }
    log(fixture.label + '：院方库存页面逐层查看批次、效期和追溯码');
    await hospital.goto(hospitalOrigin + '/inventory');
    const stockSearch = hospital.getByPlaceholder('通用名 / 拼音 / 编码', { exact: true });
    await stockSearch.fill(fixture.code);
    const stockResponse = hospital.waitForResponse(response => response.url().includes('/inventory/species-summary?') && response.url().includes(encodeURIComponent(fixture.code)));
    await stockSearch.press('Enter');
    const stock = await checked(await stockResponse);
    assert.equal(stock.totalElements, accepted ? 1 : 0);
    if (accepted) {
      await hospital.locator('.drug-card').filter({ hasText: fixture.name }).click();
      const stockDrawer = hospital.locator('.el-drawer');
      await stockDrawer.getByRole('tab', { name: '批号 / 库房 / 货位明细', exact: true }).click();
      const batchPanel = stockDrawer.getByRole('tabpanel', { name: '批号 / 库房 / 货位明细', exact: true });
      await batchPanel.getByText('UAT5-' + tag + '-A', { exact: true }).waitFor();
      await batchPanel.getByText('2029-11-19', { exact: true }).waitFor();
      await batchPanel.getByRole('button', { name: '追溯码', exact: true }).click();
      await stockDrawer.getByText(fixture.codes[0], { exact: true }).waitFor();
      await stockDrawer.getByRole('button', { name: '链路', exact: true }).first().click();
      await hospital.getByRole('dialog', { name: '追溯码全链路', exact: true }).getByText('UAT5-' + tag + '-A', { exact: true }).waitFor();
    } else await hospital.getByText('暂无库存数据', { exact: true }).waitFor();
    await hospital.screenshot({ path: 'output/stage5-inventory-' + index + '.png', fullPage: true, animations: 'disabled' });
    evidence.cases.push({ ...fixture, ...dbResult, traceCodes: fixture.codes, inventoryBatches: batches.content,
      unpublishedReadBlocked: true, inventoryAndTracePages: true, passed: true }); save();
    if (warehouseRequested && index === 0) {
      evidence.warehouse = await runWarehouseFlow({ page: hospital, api, sql, q, tag, fixture, clickRequest, checked, log });
      await detail.getByRole('button', { name: '刷新采购单', exact: true }).click();
      await detail.getByRole('button', { name: '查看院方验收结果', exact: true }).click();
      await expect(detail.getByRole('region', { name: '院方验收结果', exact: true })).toContainText('实收 ' + fixture.count + ' · 拒收 0');
      evidence.warehouse.originalReceiptPreserved = true; save();
    }
    await detail.getByRole('button', { name: '关闭采购单', exact: true }).click();
  }
  evidence.passed = true;
} catch (error) {
  const safeMessage = String(error.message).replace(/Bearer\s+[^\s]+/g, 'Bearer [redacted]');
  evidence.passed = false; evidence.error = { phase, message: safeMessage }; save();
  if (hospital) await hospital.screenshot({ path: 'output/stage5-spd-failure.png', fullPage: true }).catch(() => {});
  if (supplier) await supplier.screenshot({ path: 'output/stage5-mcp-failure.png', fullPage: true }).catch(() => {});
  // Playwright 的网络错误可能附带请求头，验收记录和终端不输出登录凭证。
  throw new Error(safeMessage);
} finally {
  await browser?.close();
  if (previewServer) {
    // HTTP 代理的保活连接可能阻止 close 回调；测试浏览器关闭后主动释放本次预览连接。
    previewServer.httpServer.closeAllConnections();
    await new Promise((resolve, reject) => previewServer.httpServer.close(error => error ? reject(error) : resolve()));
    evidence.previewStopped = true;
  }
  if (fixtures.length) {
    const drugIds = fixtures.map(row => Number(row.drugId)).join(','), poIds = fixtures.map(row => Number(row.poId)).join(',');
    const codes = fixtures.flatMap(row => row.codes).map(q).join(',');
    assert(fixtures.every(row => row.po.startsWith('UAT5-' + tag) && row.code.startsWith('U5-' + tag)));
    const warehouseNote = q('UAT5-WH-' + tag);
    sql(`START TRANSACTION;
      DELETE FROM inventory_profit_loss_item_code WHERE item_id IN (SELECT i.id FROM inventory_profit_loss_item i JOIN inventory_profit_loss o ON o.id=i.order_id JOIN inventory_check c ON c.id=o.check_id WHERE c.notes=${warehouseNote});
      DELETE FROM inventory_profit_loss_item WHERE order_id IN (SELECT o.id FROM inventory_profit_loss o JOIN inventory_check c ON c.id=o.check_id WHERE c.notes=${warehouseNote});
      DELETE FROM inventory_profit_loss WHERE check_id IN (SELECT id FROM inventory_check WHERE notes=${warehouseNote});
      DELETE FROM inventory_check_item WHERE check_id IN (SELECT id FROM inventory_check WHERE notes=${warehouseNote});
      DELETE FROM inventory_check WHERE notes=${warehouseNote};
      DELETE FROM approval_execution_snapshot WHERE business_type='requisition' AND business_id IN (SELECT id FROM requisition_order WHERE drug_id IN (${drugIds}) AND notes=${warehouseNote});
      DELETE FROM requisition_item WHERE requisition_id IN (SELECT id FROM requisition_order WHERE drug_id IN (${drugIds}) AND notes=${warehouseNote});
      DELETE FROM requisition_order WHERE drug_id IN (${drugIds}) AND notes=${warehouseNote};
      DELETE FROM inventory_log WHERE drug_id IN (${drugIds});
      DELETE FROM trace_upload_log WHERE trace_code IN (${codes});
      DELETE FROM trace_code_status_log WHERE trace_code IN (${codes});
      DELETE FROM trace_code_lifecycle WHERE drug_id IN (${drugIds});
      DELETE FROM inventory WHERE drug_id IN (${drugIds});
      DELETE FROM trace_verification_record WHERE receipt_id IN (SELECT id FROM inbound_receipt WHERE source_type='PURCHASE' AND source_id IN (${poIds}));
      DELETE FROM inbound_item WHERE receipt_id IN (SELECT id FROM inbound_receipt WHERE source_type='PURCHASE' AND source_id IN (${poIds}));
      DELETE FROM inbound_receipt WHERE source_type='PURCHASE' AND source_id IN (${poIds});
      DELETE FROM logistics_tracking_log WHERE po_id IN (${poIds});
      DELETE FROM purchase_send_log WHERE po_id IN (${poIds});
      DELETE FROM mcp_purchase_delivery WHERE po_id IN (${poIds});
      DELETE FROM purchase_order_item WHERE po_id IN (${poIds});
      DELETE FROM purchase_order WHERE id IN (${poIds});
      DELETE FROM drug_dict WHERE id IN (${drugIds});
      DELETE FROM organization WHERE org_code=${q('U5W-' + tag)} AND org_name=${q('testMCP非临床药房-' + tag)}; COMMIT;`);
    // 真实追溯查询会填充 Redis；只删除本次临时码的缓存键，不清空其他业务缓存。
    let removed = 0;
    for (const code of fixtures.flatMap(row => row.codes)) {
      const scan = spawnSync('docker', ['exec', 'dt-redis', 'redis-cli', '--raw', '--scan', '--pattern', 'spd:cache:traceDetail::logs-v2:' + code + ':*'], { encoding: 'utf8' });
      assert.equal(scan.status, 0, '临时追溯缓存扫描失败');
      for (const key of scan.stdout.trim().split(/\r?\n/).filter(Boolean)) {
        assert(key.startsWith('spd:cache:traceDetail::logs-v2:' + code + ':'));
        const deleted = spawnSync('docker', ['exec', 'dt-redis', 'redis-cli', 'DEL', key], { encoding: 'utf8' });
        assert.equal(deleted.status, 0, '临时追溯缓存清理失败'); removed += Number(deleted.stdout.trim());
      }
    }
    evidence.traceCacheKeysRemoved = removed;
    assert.equal(Number(sql(`SELECT (SELECT COUNT(*) FROM drug_dict WHERE id IN (${drugIds}))
      +(SELECT COUNT(*) FROM purchase_order WHERE id IN (${poIds}))
      +(SELECT COUNT(*) FROM inventory WHERE drug_id IN (${drugIds}))
      +(SELECT COUNT(*) FROM trace_code_lifecycle WHERE drug_id IN (${drugIds}))
      +(SELECT COUNT(*) FROM inventory_check WHERE notes=${warehouseNote})
      +(SELECT COUNT(*) FROM requisition_order WHERE drug_id IN (${drugIds}) AND notes=${warehouseNote})
      +(SELECT COUNT(*) FROM organization WHERE org_code=${q('U5W-' + tag)} AND org_name=${q('testMCP非临床药房-' + tag)})`)), 0);
    evidence.cleanup = true;
  }
  evidence.finishedAt = new Date().toISOString(); save();
  console.log('本轮临时业务数据清理：' + evidence.cleanup);
}
