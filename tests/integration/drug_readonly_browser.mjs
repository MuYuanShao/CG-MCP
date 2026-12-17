import { chromium } from '@playwright/test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const values = Object.fromEntries(fs.readFileSync(new URL('../../.env', import.meta.url), 'utf8').split(/\r?\n/)
  .filter(line => /^[A-Z_]+=/.test(line)).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]));
const browser = await chromium.launch({ headless: true, channel: 'msedge' });
try {
  const mappingOnly = process.argv.includes('--mapping-refresh');
  if (!mappingOnly) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  context.setDefaultTimeout(10000);
  const response = await context.request.post('http://127.0.0.1:17173/api/auth/login', {
    data: { username: values.APP_ADMIN_USERNAME, password: values.APP_ADMIN_PASSWORD },
  });
  const body = await response.json();
  if (!response.ok() || !body.data?.permissions) throw new Error('Admin login failed');
  const { token: ignored, ...user } = body.data;
  await context.addInitScript(user => sessionStorage.setItem('spd_auth_user', JSON.stringify(user)), user);
  const page = await context.newPage();
  await page.goto('http://127.0.0.1:17173');
  await page.getByRole('button', { name: '药品目录', exact: true }).click();
  await page.getByText('药品接入配置与用户绑定', { exact: true }).click();
  await page.getByLabel('配置医院').selectOption('spd-z-local-drugs');
  await page.getByLabel('SPD 接口根地址').waitFor();
  console.log('Config loaded.');
  await page.getByLabel('MCP 用户').selectOption('1003');
  const supplier = page.getByLabel('SPD 供应商／配送商名单 ID');
  await supplier.waitFor();
  if (await supplier.inputValue() !== '23') throw new Error('Unexpected test supplier binding');
  const configResponse = page.waitForResponse(response => response.url().endsWith('/drug-access-config') && response.request().method() === 'PUT');
  await page.getByRole('button', { name: '保存接入配置', exact: true }).click();
  if (!(await configResponse).ok()) throw new Error('Config save failed');
  await page.getByText('接入配置已保存。', { exact: true }).waitFor();
  const bindingResponse = page.waitForResponse(response => response.url().endsWith('/subject-bindings/1003') && response.request().method() === 'PUT');
  await page.getByRole('button', { name: '保存身份绑定', exact: true }).click();
  if (!(await bindingResponse).ok()) throw new Error('Binding save failed');
  await page.getByText('MCP 身份绑定已保存；访问结果以 SPD 授权校验为准。', { exact: true }).waitFor();
  await page.screenshot({ path: 'output/drug-settings-review.png', fullPage: true, animations: 'disabled' });
  console.log('Admin user selection and saving unchanged configuration/binding passed.');
  await context.close();
  }
  const supplierContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  supplierContext.setDefaultTimeout(30000);
  const supplierLogin = await supplierContext.request.post('http://127.0.0.1:17173/api/auth/login', {
    data: { username: 'testMCP', password: values.MCP_TEST_PASSWORD },
  });
  const supplierBody = await supplierLogin.json();
  if (!supplierLogin.ok()) throw new Error('Supplier login failed');
  const { token: ignoredSupplierToken, ...supplierUser } = supplierBody.data;
  await supplierContext.addInitScript(user => sessionStorage.setItem('spd_auth_user', JSON.stringify(user)), supplierUser);
  const supplierPage = await supplierContext.newPage();
  await supplierPage.goto('http://127.0.0.1:17173');
  if (!mappingOnly) await supplierPage.screenshot({ path: 'output/drug-supplier-entry-review.png', fullPage: true, animations: 'disabled' });
  await supplierPage.getByRole('button', { name: '药品目录', exact: true }).click();
  await supplierPage.getByRole('combobox').first().selectOption('spd-z-local-drugs');
  if (mappingOnly) {
    const fixture = 'testMCP-联调测试药品02-非临床';
    await supplierPage.getByLabel('药品名称', { exact: true }).fill(fixture);
    await supplierPage.getByRole('button', { name: '查询', exact: true }).click();
    const open = supplierPage.getByRole('row').filter({ hasText: fixture }).getByRole('button', { name: '详情', exact: true });
    const dialog = supplierPage.getByRole('dialog', { name: '药品详情' });
    const code = dialog.getByText('TEST-ONLY-NOT-VALID-MCP49', { exact: true });
    await open.click();
    await code.waitFor();
    await supplierPage.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    const mappingPath = '**/drugs/49/code-mappings';
    let release;
    const delayed = new Promise(resolve => { release = resolve; });
    await supplierPage.route(mappingPath, async route => {
      await delayed;
      await route.fulfill({ status: 502, json: { code: 'TEST_UPSTREAM_FAILURE', message: '测试注入：编码映射暂不可用' } });
    });
    try {
      await open.click();
      await dialog.getByText('正在加载编码…', { exact: true }).waitFor();
      assert.equal(await code.count(), 0);
    } finally {
      release();
    }
    await dialog.getByRole('alert').getByText('测试注入：编码映射暂不可用').waitFor();
    assert.equal(await code.count(), 0);
    await supplierPage.unroute(mappingPath);
    await dialog.getByRole('button', { name: '重试加载编码' }).click();
    await code.waitFor();
    await dialog.getByText('版本 1 · ACTIVE · 非医保', { exact: true }).waitFor();
    console.log('PASS: live nonempty code mapping, stale value hidden during refresh and error, live retry recovery');
    const attachment = dialog.getByRole('article').filter({ hasText: 'testMCP-无效联调合同样张.pdf' }).first();
    await attachment.waitFor();
    await supplierPage.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    const contractPath = '**/drugs/49/contracts';
    let releaseContracts;
    const contractDelay = new Promise(resolve => { releaseContracts = resolve; });
    await supplierPage.route(contractPath, async route => {
      await contractDelay;
      await route.fulfill({ status: 403, json: { code: 'TEST_ACCESS_REVOKED', message: '测试注入：合同访问权限已撤销' } });
    });
    try {
      await open.click();
      await dialog.getByText('正在加载合同…', { exact: true }).waitFor();
      assert.equal(await attachment.count(), 0);
    } finally {
      releaseContracts();
    }
    await dialog.getByRole('alert').getByText('测试注入：合同访问权限已撤销').waitFor();
    assert.equal(await dialog.getByRole('button', { name: '下载合同', exact: true }).count(), 0);
    await supplierPage.unroute(contractPath);
    await dialog.getByRole('button', { name: '重试读取合同' }).click();
    const downloadEvent = supplierPage.waitForEvent('download');
    await attachment.getByRole('button', { name: '下载合同', exact: true }).click();
    const download = await downloadEvent;
    assert.deepEqual(fs.readFileSync(await download.path()), fs.readFileSync('output/testMCP-invalid-test-specimen.pdf'));
    console.log('PASS: stale attachments hidden while authorization is checked; live retry and PDF bytes match');
  } else {
  await supplierPage.getByText('共 4 条', { exact: true }).waitFor();
  if (await supplierPage.getByText('药品接入配置与用户绑定', { exact: true }).count()) throw new Error('Supplier sees admin settings');
  await supplierPage.getByLabel('筛选产品类别', { exact: true }).selectOption('CHEMICAL');
  await supplierPage.getByText('共 2 条', { exact: true }).waitFor();
  const mappingResponse = supplierPage.waitForResponse(response => response.url().endsWith('/49/code-mappings'));
  await supplierPage.getByRole('button', { name: '详情', exact: true }).first().click();
  if (!(await mappingResponse).ok()) throw new Error('Scoped code mapping query failed');
  await supplierPage.getByRole('heading', { name: '药品编码映射', exact: true }).waitFor();
  await supplierPage.getByRole('dialog').getByText('testMCP-联调测试药品02-非临床', { exact: true }).waitFor();
  await supplierPage.getByRole('dialog').getByText('化学药品', { exact: true }).waitFor();
  await supplierPage.getByRole('dialog').getByText('TEST-ONLY-NOT-VALID-MCP49', { exact: true }).waitFor();
  await supplierPage.getByRole('dialog').getByText('版本 1 · ACTIVE · 非医保', { exact: true }).waitFor();
  await supplierPage.screenshot({ path: 'output/drug-supplier-detail-review.png', fullPage: true, animations: 'disabled' });
  await supplierPage.keyboard.press('Escape');
  await supplierPage.getByRole('button', { name: '重置筛选', exact: true }).click();
  await supplierPage.getByText('共 4 条', { exact: true }).waitFor();
  await supplierPage.getByLabel('药品名称', { exact: true }).fill('NO-SUCH-TEST-MCP-DRUG');
  await supplierPage.getByRole('button', { name: '查询', exact: true }).click();
  await supplierPage.getByText('共 0 条', { exact: true }).waitFor();
  await supplierPage.getByRole('button', { name: '重置筛选', exact: true }).click();
  await supplierPage.getByText('共 4 条', { exact: true }).waitFor();
  console.log('Supplier catalog, hidden admin settings and real drug detail passed.');
  await supplierPage.getByLabel('筛选剂型', { exact: true }).selectOption('联调测试剂型');
  await supplierPage.getByText('共 1 条', { exact: true }).waitFor();
  await supplierPage.getByLabel('筛选产品类别', { exact: true }).selectOption('MCP_TEST_ONLY');
  if (!(await supplierPage.getByLabel('筛选产品类别', { exact: true }).textContent()).includes('联调测试类别（非临床）（历史项）')) throw new Error('Historical label missing');
  await supplierPage.getByRole('button', { name: '详情', exact: true }).first().click();
  await supplierPage.getByRole('dialog').getByText('联调测试类别（非临床）', { exact: true }).waitFor();
  await supplierPage.keyboard.press('Escape');
  await supplierPage.getByRole('combobox').first().selectOption('drug-acceptance-secondary');
  await supplierPage.getByText('共 4 条', { exact: true }).waitFor();
  if (await supplierPage.getByLabel('筛选剂型', { exact: true }).inputValue() !== '' || await supplierPage.getByLabel('筛选产品类别', { exact: true }).inputValue() !== '') throw new Error('Filters leaked across instances');
  if (await supplierPage.getByRole('dialog').count()) throw new Error('Detail remained open across instances');
  const faultRoute = '**/api/spd-instances/drug-acceptance-secondary/drugs?*';
  await supplierPage.route(faultRoute, route => route.fulfill({ status: 502, contentType: 'application/json',
    body: JSON.stringify({ code: 'TEST_UPSTREAM_FAILURE', message: '测试注入：SPD暂不可用', data: null }) }));
  await supplierPage.getByLabel('药品名称', { exact: true }).fill('FAULT-CASE');
  await supplierPage.getByRole('button', { name: '查询', exact: true }).click();
  await supplierPage.getByRole('alert').getByText('测试注入：SPD暂不可用', { exact: true }).waitFor();
  if (await supplierPage.getByRole('table').count()) throw new Error('Stale rows shown as successful after remote failure');
  await supplierPage.screenshot({ path: 'output/drug-failure-review.png', fullPage: true, animations: 'disabled' });
  await supplierPage.unroute(faultRoute);
  await supplierPage.getByRole('combobox').first().selectOption('spd-z-local-drugs');
  await supplierPage.getByText('共 4 条', { exact: true }).waitFor();
  if (await supplierPage.getByLabel('药品名称', { exact: true }).inputValue() !== '') throw new Error('Search leaked across instances');
  console.log('Dosage, historical dictionary, instance switching, injected remote error and recovery passed.');
  }
} finally { await browser.close(); }
