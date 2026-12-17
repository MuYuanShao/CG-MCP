import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chromium } from '@playwright/test';

const values = Object.fromEntries(fs.readFileSync('.env', 'utf8').split(/\r?\n/)
  .filter(line => /^[A-Z_]+=/.test(line))
  .map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]));
const base = process.env.MCP_TEST_UI ?? 'http://127.0.0.1:17173';
const route = '/api/spd-instances/spd-z-local-drugs';
// 只有显式指定此开关才会创建两条非临床测试待审申请。
const submitBatch = process.argv.includes('--submit-batch');
const cancelQueued = process.argv.includes('--cancel-queued');
const verifyAccessRecovery = process.argv.includes('--batch-access-recovery');
const restoreServer = verifyAccessRecovery || process.argv.includes('--restore-server-batch');
const reviewBatch = process.argv.includes('--review-batch');
// 只有显式指定此开关才会提交修正资料，产生一条非临床待审批申请。
const submitCorrection = process.argv.includes('--submit-correction');
const pauseServer = process.argv.includes('--pause-server-batch');
const correctRealRejection = pauseServer || submitCorrection || process.argv.includes('--correct-real-rejection');
assert([submitBatch, cancelQueued, restoreServer, reviewBatch, correctRealRejection].filter(Boolean).length <= 1, 'Choose a single batch test mode');
const previewTwo = submitBatch || cancelQueued || restoreServer;
const name = submitBatch ? 'testMCP批次-' + randomUUID().slice(0, 8) + '-非临床' : 'testMCP预检样本';
const python = process.env.MCP_TEST_PYTHON ?? 'C:/Users/Admin/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe';
const fixture = spawnSync(python, ['-c', `
import html, io, json, sys, zipfile
rows=json.load(sys.stdin)
ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
pkg='http://schemas.openxmlformats.org/package/2006/relationships'
sheet=[]
for index, row in enumerate(rows, 1):
    cells=[]
    for column, value in enumerate(row):
        address=chr(65+column)+str(index)
        if isinstance(value, (int, float)):
            cells.append(f'<c r="{address}"><v>{value}</v></c>')
        else:
            cells.append(f'<c r="{address}" t="inlineStr"><is><t>{html.escape(value)}</t></is></c>')
    sheet.append(f'<row r="{index}">'+''.join(cells)+'</row>')
out=io.BytesIO()
with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as book:
    book.writestr('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>')
    book.writestr('_rels/.rels',f'<Relationships xmlns="{pkg}"><Relationship Id="rId1" Type="{rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>')
    book.writestr('xl/workbook.xml',f'<workbook xmlns="{ns}" xmlns:r="{rel}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>')
    book.writestr('xl/_rels/workbook.xml.rels',f'<Relationships xmlns="{pkg}"><Relationship Id="rId1" Type="{rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>')
    book.writestr('xl/worksheets/sheet1.xml',f'<worksheet xmlns="{ns}"><sheetData>'+''.join(sheet)+'</sheetData></worksheet>')
sys.stdout.buffer.write(out.getvalue())
`], {
  input: Buffer.from(JSON.stringify([
    ['通用名', '商品名', '规格', '生产企业', '剂型', '批准文号', '产品类别代码', '采购价'],
    [name, '', 'TEST', 'testMCP非真实药厂', '', '', 'CHEMICAL', 1.25],
    ['testMCP无效类别', '', 'TEST', 'testMCP非真实药厂', '', '', 'MCP_TEST_ONLY', 2],
    ...(previewTwo ? [[name + '-第二条', '', 'TEST', 'testMCP非真实药厂', '', '', 'CHEMICAL', 2]] : []),
  ])),
  env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
});
assert.equal(fixture.status, 0, 'Workbook test fixture generation failed');
const browser = await chromium.launch({ headless: true, channel: 'msedge' });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  context.setDefaultTimeout(15000);
  const login = await context.request.post(base + '/api/auth/login', {
    data: { username: 'testMCP', password: values.MCP_TEST_PASSWORD },
  });
  assert.equal(login.status(), 200);
  const { token, ...user } = (await login.json()).data;
  const headers = { Authorization: 'Bearer ' + token };
  async function snapshot() {
    const submissions = await context.request.get(base + route + '/drug-submissions?pageSize=1', { headers });
    const journal = await context.request.get(base + route + '/drug-operations', { headers });
    assert(submissions.ok() && journal.ok());
    return { count: (await submissions.json()).data.totalElements,
      journal: (await journal.json()).data.items.map(item => item.id) };
  }
  const before = await snapshot();
  await context.addInitScript(data => sessionStorage.setItem('spd_auth_user', JSON.stringify(data)), user);
  const page = await context.newPage();
  let writes = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === route + '/drug-submissions') writes++;
  });
  const refresh = page.waitForResponse(response => response.url().endsWith('/api/auth/refresh'));
  await page.goto(base);
  assert.equal((await refresh).status(), 200);
  await page.getByRole('button', { name: '药品目录', exact: true }).click();
  const catalogRecovery = process.argv.includes('--catalog-recovery');
  const catalogPattern = /\/drugs\?/;
  if (catalogRecovery) {
    await page.route(catalogPattern, interception => interception.fulfill({
      status: 502, json: { message: '验收模拟目录暂不可用' },
    }));
  }
  await page.getByRole('combobox').first().selectOption('spd-z-local-drugs');
  if (catalogRecovery) {
    await page.getByText('验收模拟目录暂不可用', { exact: true }).waitFor();
    await page.unroute(catalogPattern);
    await page.getByRole('button', { name: '重试查询目录', exact: true }).click();
    await page.getByRole('button', { name: '详情', exact: true }).first().click();
    const detail = page.getByRole('dialog', { name: '药品详情' });
    await detail.getByRole('heading', { name: '药品编码映射' }).waitFor();
    await detail.getByText(/版本 .*|SPD 尚未维护该药品的编码映射/).first().waitFor();
    await page.keyboard.press('Escape');
    await detail.waitFor({ state: 'hidden' });
    console.log('PASS: catalog failure recovered through real directory, detail and mapping reads');
  }
  await page.getByText(/当前医院：资料提交可用/).waitFor();
  await page.getByText('资料提交与本人记录', { exact: true }).click();
  await page.getByText('Excel 批量预检', { exact: true }).click();
  await page.getByLabel('预检工作簿', { exact: true }).setInputFiles({
    name: 'testMCP-preview.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: fixture.stdout,
  });
  if (process.argv.includes('--preview-timeout')) {
    // 缩短本次浏览器等待时间，用同一文件验证超时后可重新预检。
    await page.evaluate(() => {
      const original = AbortSignal.timeout.bind(AbortSignal);
      let first = true;
      AbortSignal.timeout = milliseconds => {
        if (first && milliseconds === 30000) {
          first = false;
          return original(100);
        }
        return original(milliseconds);
      };
    });
    let releasePreview;
    const heldPreview = new Promise(resolve => { releasePreview = resolve; });
    const pattern = '**/drug-submissions/batch-preview';
    await page.route(pattern, async interception => {
      await heldPreview;
      try { await interception.abort(); } catch { /* 浏览器已结束等待 */ }
    });
    try {
      await page.getByRole('button', { name: '开始预检', exact: true }).click();
      await page.getByText('预检超时，请稍后重新预检。', { exact: true }).waitFor();
    } finally {
      releasePreview();
      await page.unroute(pattern);
    }
  }
  await page.getByRole('button', { name: '开始预检', exact: true }).click();
  await page.getByText(previewTwo ? '2 行通过，共 3 行' : '1 行通过，共 2 行', { exact: true }).waitFor();
  await page.getByText('产品类别代码不在当前启用字典中', { exact: true }).waitFor();
  const apply = page.getByRole('button', { name: '带入单条申请', exact: true });
  const issueFilter = page.getByRole('checkbox', { name: '仅显示有问题的行（1）', exact: true });
  await issueFilter.check();
  const previewRows = page.getByRole('list', { name: '预检结果行' });
  assert.equal(await previewRows.getByRole('listitem').count(), 1);
  await previewRows.getByText('Excel 第 3 行', { exact: true }).waitFor();
  assert.equal(await apply.count(), 0);
  assert(await page.getByRole('button', { name: '准备通过行批次', exact: true }).isEnabled());
  const issueDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: '下载预检问题 CSV', exact: true }).click();
  const issueFile = await issueDownload;
  assert.equal(issueFile.suggestedFilename(), 'drug-batch-preview-issues.csv');
  const issueChunks = [];
  for await (const chunk of await issueFile.createReadStream()) issueChunks.push(chunk);
  assert.equal(Buffer.concat(issueChunks).toString('utf8'),
    '\uFEFFExcel 行号,错误原因\r\n3,"预检提示：产品类别代码不在当前启用字典中"\r\n');
  await issueFilter.uncheck();
  assert.equal(await apply.count(), previewTwo ? 2 : 1);
  await apply.first().click();
  assert.equal(await page.getByLabel('通用名 *', { exact: true }).inputValue(), name);
  assert.equal(await page.getByLabel('采购价 *', { exact: true }).inputValue(), '1.25');
  assert.deepEqual(await snapshot(), before);
  assert.equal(writes, 0);
  console.log('PASS: authorized XLSX preview, disabled dictionary, apply draft and zero business writes');
  console.log('PASS: issue-only filter and CSV preserve original Excel row and validation reason');
  if (process.argv.includes('--contract-download-recovery')) {
    const drug = await context.request.get(base + route + '/drugs/49', { headers });
    assert.equal(drug.status(), 200);
    const name = (await drug.json()).data.genericName;
    const listPattern = /\/49\/contracts$/;
    await page.route(listPattern, interception => interception.fulfill({
      status: 502, json: { message: '验收模拟合同列表失败' },
    }));
    await page.getByRole('row').filter({ hasText: name }).getByRole('button', { name: '详情', exact: true }).first().click();
    const detail = page.getByRole('dialog', { name: '药品详情' });
    await detail.getByText('验收模拟合同列表失败', { exact: true }).waitFor();
    assert.equal(await detail.getByRole('button', { name: '下载合同', exact: true }).count(), 0);
    await page.unroute(listPattern);
    await detail.getByRole('button', { name: '重试读取合同', exact: true }).click();
    const sample = detail.getByRole('article').filter({ hasText: 'testMCP-无效联调合同样张.pdf' }).first();
    const downloadButton = sample.getByRole('button', { name: '下载合同', exact: true });
    const filePattern = /\/49\/contracts\/\d+\/content$/;
    await page.route(filePattern, interception => interception.fulfill({
      status: 502, json: { message: '验收模拟下载失败' },
    }));
    await downloadButton.click();
    await detail.getByText('验收模拟下载失败', { exact: true }).waitFor();
    await page.unroute(filePattern);
    const pendingDownload = page.waitForEvent('download');
    await downloadButton.click();
    const downloaded = await pendingDownload;
    const bytes = [];
    for await (const chunk of await downloaded.createReadStream()) bytes.push(chunk);
    assert.deepEqual(Buffer.concat(bytes), fs.readFileSync('output/testMCP-invalid-test-specimen.pdf'));
    await page.keyboard.press('Escape');
    await detail.waitFor({ state: 'hidden' });
    assert.deepEqual(await snapshot(), before);
    console.log('PASS: contract list and download recovered after browser failures; existing PDF bytes match');
  }
  if (process.argv.includes('--contract-correction')) {
    const response = await context.request.get(base + route + '/drugs/49', { headers });
    assert(response.ok());
    const name = (await response.json()).data.genericName;
    const open = page.getByRole('row').filter({ hasText: name }).getByRole('button', { name: '详情', exact: true }).first();
    const dialog = page.getByRole('dialog', { name: '药品详情' });
    const expiry = dialog.getByLabel('合同有效期', { exact: true });
    const input = dialog.getByLabel('合同文件', { exact: true });
    const send = dialog.getByRole('button', { name: '上传合同', exact: true });
    const correction = dialog.getByRole('button', { name: '修改后重新上传' });
    async function contractIds() {
      const contracts = await context.request.get(base + route + '/drugs/49/contracts', { headers });
      assert(contracts.ok());
      return (await contracts.json()).data.map(item => item.id);
    }
    const beforeContracts = await contractIds();
    const attempts = [];
    await page.route('**/49/contracts/uploads', async interception => {
      const request = interception.request();
      assert.equal(request.method(), 'POST');
      attempts.push({ key: request.headers()['idempotency-key'], body: request.postDataBuffer() });
      const rejected = attempts.length === 1;
      await interception.fulfill({
        status: rejected ? 400 : 503,
        json: { message: rejected ? '验收模拟合同上传被拒绝' : '验收模拟合同上传结果待核实' },
      });
    });
    const sample = fs.readFileSync('output/testMCP-invalid-test-specimen.pdf');
    await open.click();
    await expiry.fill('2028-01-01');
    await input.setInputFiles({ name: 'testMCP-验收样张.pdf', mimeType: 'application/pdf', buffer: sample });
    await send.click();
    await dialog.getByText('验收模拟合同上传被拒绝', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await open.click();
    await correction.click();
    assert.equal(await expiry.inputValue(), '2028-01-01');
    await expiry.fill('2028-02-01');
    await input.setInputFiles({ name: 'testMCP-验收修正样张.pdf', mimeType: 'application/pdf', buffer: sample });
    await send.click();
    await dialog.getByText('验收模拟合同上传结果待核实', { exact: true }).waitFor();
    assert.equal(attempts.length, 2);
    assert(attempts[0].key && attempts[1].key && attempts[0].key !== attempts[1].key);
    assert(attempts[1].body?.includes(Buffer.from('2028-02-01')));
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await open.click();
    await dialog.getByText('原上传号：' + attempts[1].key, { exact: true }).waitFor();
    assert.equal(await correction.count(), 0);
    assert(await expiry.isDisabled());
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.deepEqual(await contractIds(), beforeContracts);
    assert.deepEqual(await snapshot(), before);
    console.log('PASS: confirmed rejection permits correction under a new key; uncertain upload stays locked on reopen');
  }
  if (process.argv.includes('--preview-timeout')) console.log('PASS: browser preview timeout allowed retry against real SPD-Z');

  if (submitBatch || cancelQueued) {
    // 保留两条旧版兼容场景。新版跨标签页场景使用独立开关。
    const rows = [2, 4].map((rowNumber, index) => ({
      rowNumber, key: randomUUID(), state: 'queued',
      draft: { genericName: index ? name + '-第二条' : name, specification: 'TEST',
        manufacturer: 'testMCP非真实药厂', productCategory: 'CHEMICAL', purchasePrice: index ? 2 : 1.25 },
    }));
    await page.evaluate(({ key, rows }) => sessionStorage.setItem(key, JSON.stringify(rows)), {
      key: 'spd-drug-batch:testMCP:spd-z-local-drugs', rows,
    });
    const refreshed = page.waitForResponse(response => response.url().endsWith('/api/auth/refresh'));
    await page.reload();
    assert.equal((await refreshed).status(), 200);
    await page.getByRole('button', { name: '药品目录', exact: true }).click();
    await page.getByRole('combobox').first().selectOption('spd-z-local-drugs');
    await page.getByText(/当前医院：资料提交可用/).waitFor();
    await page.getByText('资料提交与本人记录', { exact: true }).click();
    await page.getByText('Excel 批量预检', { exact: true }).click();
  }
  if (submitBatch) {
    const keys = [];
    await page.route('**/drug-submissions', async interception => {
      if (interception.request().method() !== 'POST') return interception.continue();
      keys.push(interception.request().headers()['idempotency-key']);
      if (keys.length > 1) return interception.continue();
      const response = await interception.fetch();
      assert.equal(response.status(), 200, 'SPD did not accept the first row');
      assert.equal((await response.json()).data.accepted, true);
      await interception.abort('failed');
    });
    await page.getByRole('button', { name: '确认提交 2 行', exact: true }).waitFor();
    assert.equal(writes, 0);
    await page.getByRole('button', { name: '确认提交 2 行', exact: true }).click();
    await page.getByRole('button', { name: '继续批次提交', exact: true }).waitFor();
    assert.equal(writes, 1);
    assert.equal((await snapshot()).count, before.count + 1);
    const afterReload = page.waitForResponse(response => response.url().endsWith('/api/auth/refresh'));
    await page.reload();
    assert.equal((await afterReload).status(), 200);
    await page.getByRole('button', { name: '药品目录', exact: true }).click();
    await page.getByRole('combobox').first().selectOption('spd-z-local-drugs');
    await page.getByText(/当前医院：资料提交可用/).waitFor();
    await page.getByText('资料提交与本人记录', { exact: true }).click();
    await page.getByText('Excel 批量预检', { exact: true }).click();
    await page.getByRole('button', { name: '继续批次提交', exact: true }).click();
    await page.getByText('SPD 已受理 2 行，共 2 行', { exact: true }).waitFor();
    assert.equal(writes, 2);
    assert.equal(new Set(keys).size, 2);
    assert.equal((await snapshot()).count, before.count + 2);
    for (const key of keys) {
      const receipt = await context.request.get(base + route + '/drug-submissions/by-key/' + key, { headers });
      assert.equal((await receipt.json()).data.businessStatus, 'PENDING');
    }
    console.log('PASS: batch pauses on lost response, resumes after reload and produces exactly two pending applications');
  }
  if (cancelQueued) {
    let firstKey;
    let lookups = 0;
    // 只模拟提交回执，预检和验收前后的业务计数仍来自真实后端。
    await page.route('**/drug-submissions', async interception => {
      if (interception.request().method() !== 'POST') return interception.continue();
      firstKey = interception.request().headers()['idempotency-key'];
      await interception.fulfill({ status: 503, json: { message: '提交结果待核实' } });
    });
    await page.route('**/drug-submissions/by-key/*', async interception => {
      assert.equal(new URL(interception.request().url()).pathname.split('/').at(-1), firstKey);
      lookups++;
      await interception.fulfill({ status: 200, json: { data: { accepted: true, submissionKey: firstKey } } });
    });
    await page.getByRole('button', { name: '确认提交 2 行', exact: true }).click();
    const check = page.getByRole('button', { name: '按原号核实当前行', exact: true });
    await check.waitFor();
    const cancel = page.getByRole('button', { name: '取消未发送行', exact: true });
    const report = page.getByRole('button', { name: '下载批次结果 CSV', exact: true });
    const batchProgress = page.getByRole('region', { name: '批次提交进度' });
    const filter = batchProgress.getByRole('combobox', { name: '筛选批次行' });
    const rowList = batchProgress.getByRole('list', { name: '批次行' });
    assert.equal(await cancel.count(), 0);
    assert.equal(await report.count(), 0);
    await filter.getByRole('option', { name: '结果待核实（1）' }).waitFor({ state: 'attached' });
    await filter.getByRole('option', { name: '待发送（1）' }).waitFor({ state: 'attached' });
    await filter.selectOption('uncertain');
    await rowList.getByText(/第 2 行.*结果待核实/).waitFor();
    assert.equal(await rowList.getByRole('listitem').count(), 1);
    await check.click();
    await batchProgress.getByText('当前状态没有匹配的行。', { exact: true }).waitFor();
    await filter.getByRole('option', { name: 'SPD 已受理（1）' }).waitFor({ state: 'attached' });
    await cancel.click();
    await page.getByRole('button', { name: '确认取消未发送行', exact: true }).click();
    await filter.selectOption('cancelled');
    await rowList.getByText(/第 4 行.*已取消发送/).waitFor();
    assert.equal(await rowList.getByRole('listitem').count(), 1);
    assert(await page.getByLabel('通用名 *', { exact: true }).isEnabled());
    const clear = batchProgress.getByRole('button', { name: '清理已结束批次', exact: true });
    const confirm = page.getByRole('alertdialog', { name: '清理已结束批次？' });
    await clear.click();
    await confirm.getByRole('button', { name: '保留批次', exact: true }).click();
    await confirm.waitFor({ state: 'hidden' });
    await rowList.getByText(/第 4 行.*已取消发送/).waitFor();
    await clear.click();
    const downloaded = page.waitForEvent('download');
    await confirm.getByRole('button', { name: '下载批次结果 CSV', exact: true }).click();
    const download = await downloaded;
    assert.equal(download.suggestedFilename(), 'drug-batch-results-' + firstKey + '.csv');
    const chunks = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    const [heading, acceptedRow, cancelledRow, end] = Buffer.concat(chunks).toString('utf8').split('\r\n');
    assert.equal(heading, '\uFEFFExcel 行号,原提交号,提交结果');
    assert.equal(acceptedRow, '2,' + firstKey + ',SPD 已受理');
    assert.match(cancelledRow, /^4,[a-f0-9-]{36},已取消发送$/);
    assert.equal(end, '');
    await confirm.getByRole('button', { name: '确认清理批次', exact: true }).click();
    await confirm.waitFor({ state: 'hidden' });
    await batchProgress.waitFor({ state: 'hidden' });
    assert.equal(writes, 1, 'Only the first request should have been attempted');
    assert.equal(lookups, 1);
    assert.deepEqual(await snapshot(), before);
    console.log('PASS: reconcile before cancellation, unlock single form and leave real business records unchanged');
    console.log('PASS: batch status filters and counts update as rows change, while CSV retains all rows');
    console.log('PASS: dismiss cleanup, download CSV in confirmation, and clear only on explicit confirmation');
  }
  if (restoreServer) {
    const batchUrl = base + route + '/drug-submission-batch';
    assert.deepEqual((await (await context.request.get(batchUrl, { headers })).json()).data.rows, []);
    await page.getByRole('button', { name: '准备通过行批次', exact: true }).click();
    await page.getByRole('button', { name: '确认提交 2 行', exact: true }).waitFor();
    const original = (await (await context.request.get(batchUrl, { headers })).json()).data;
    const keys = original.rows.map(row => row.key);
    assert.equal(keys.length, 2);
    await page.close();
    const fresh = await browser.newContext();
    try {
      const signedIn = await fresh.request.post(base + '/api/auth/login', {
        data: { username: 'testMCP', password: values.MCP_TEST_PASSWORD },
      });
      assert.equal(signedIn.status(), 200);
      const { token: freshToken, ...freshUser } = (await signedIn.json()).data;
      await fresh.addInitScript(data => sessionStorage.setItem('spd_auth_user', JSON.stringify(data)), freshUser);
      const next = await fresh.newPage();
      const refreshed = next.waitForResponse(response => response.url().endsWith('/api/auth/refresh'));
      await next.goto(base);
      assert.equal((await refreshed).status(), 200);
      await next.getByRole('button', { name: '药品目录', exact: true }).click();
      await next.getByRole('combobox').first().selectOption('spd-z-local-drugs');
      await next.getByText('资料提交与本人记录', { exact: true }).click();
      await next.getByText('Excel 批量预检', { exact: true }).click();
      await next.getByRole('button', { name: '确认提交 2 行', exact: true }).waitFor();
      for (const key of keys) await next.getByText('原提交号 ' + key, { exact: true }).waitFor();
      let heldBatch = original;
      let holdOldRead = true;
      let holdConflictRefresh = false;
      let releaseConflictRefresh;
      const conflictRefresh = new Promise(resolve => { releaseConflictRefresh = resolve; });
      let clearAttempts = 0;
      await next.route(batchUrl, async interception => {
        if (interception.request().method() === 'GET' && holdOldRead) {
          return interception.fulfill({ json: { data: heldBatch } });
        }
        if (interception.request().method() === 'GET' && holdConflictRefresh) await conflictRefresh;
        if (interception.request().method() !== 'DELETE') return interception.continue();
        clearAttempts++;
        const response = await interception.fetch();
        holdOldRead = false;
        if (response.status() === 409) holdConflictRefresh = true;
        await interception.fulfill({ response });
      });
      const clearedByOther = await context.request.delete(batchUrl, {
        headers: { ...headers, 'If-Match': original.revision },
      });
      assert.equal(clearedByOther.status(), 200);
      const replacementResponse = await context.request.post(batchUrl, {
        headers, data: [{ rowNumber: 2, draft: original.rows[0].draft }],
      });
      assert.equal(replacementResponse.status(), 200);
      const replacement = (await replacementResponse.json()).data;
      assert(!keys.includes(replacement.rows[0].key));
      const conflict = next.waitForResponse(response => response.url() === batchUrl
        && response.request().method() === 'DELETE');
      await next.getByRole('button', { name: '取消准备批次', exact: true }).click();
      assert.equal((await conflict).status(), 409);
      await next.getByText('正在同步批次进度…', { exact: true }).waitFor();
      assert(await next.getByRole('button', { name: '取消准备批次', exact: true }).isDisabled());
      assert(await next.getByRole('button', { name: '刷新批次进度', exact: true }).isDisabled());
      assert.equal(await next.getByRole('button', { name: '暂停批次', exact: true }).count(), 0);
      holdConflictRefresh = false;
      releaseConflictRefresh();
      await next.getByText(/批次已在其他会话更新或正在处理/).waitFor();
      await next.getByText('原提交号 ' + replacement.rows[0].key, { exact: true }).waitFor();
      assert.deepEqual((await (await context.request.get(batchUrl, { headers })).json()).data, replacement);
      assert.equal(clearAttempts, 1);
      if (verifyAccessRecovery) {
        const adminContext = await browser.newContext();
        try {
          const adminLogin = await adminContext.request.post(base + '/api/auth/login', {
            data: { username: values.APP_ADMIN_USERNAME, password: values.APP_ADMIN_PASSWORD },
          });
          assert.equal(adminLogin.status(), 200);
          const adminHeaders = { Authorization: 'Bearer ' + (await adminLogin.json()).data.token };
          const users = await adminContext.request.get(base + route + '/drug-access-users', { headers: adminHeaders });
          assert.equal(users.status(), 200);
          const account = (await users.json()).data.find(user => user.username === 'testMCP');
          assert(account);
          const bindingUrl = base + route + '/subject-bindings/' + account.id;
          const bindingResponse = await adminContext.request.get(bindingUrl, { headers: adminHeaders });
          assert.equal(bindingResponse.status(), 200);
          const binding = (await bindingResponse.json()).data;
          assert.equal(binding.enabled, true);
          heldBatch = replacement;
          holdOldRead = true;
          try {
            const disabled = await adminContext.request.put(bindingUrl, {
              headers: adminHeaders, data: { ...binding, enabled: false },
            });
            assert.equal(disabled.status(), 200);
            const denied = next.waitForResponse(response => response.url() === batchUrl
              && response.request().method() === 'DELETE');
            await next.getByRole('button', { name: '取消准备批次', exact: true }).click();
            assert.equal((await denied).status(), 403);
            await next.getByRole('region', { name: '批次提交进度' }).waitFor({ state: 'hidden' });
          } finally {
            holdOldRead = false;
            const restored = await adminContext.request.put(bindingUrl, { headers: adminHeaders, data: binding });
            assert.equal(restored.status(), 200);
            assert.deepEqual((await restored.json()).data, binding);
            await adminContext.request.post(base + '/api/auth/logout', { headers: adminHeaders });
          }
        } finally {
          await adminContext.close();
        }
        await next.getByRole('button', { name: '刷新批次进度', exact: true }).click();
        await next.getByText('原提交号 ' + replacement.rows[0].key, { exact: true }).waitFor();
        assert.deepEqual((await (await context.request.get(batchUrl, { headers })).json()).data, replacement);
        console.log('PASS: real binding revocation hid drafts and restored access recovered the same batch');
      }
      await next.getByRole('button', { name: '取消准备批次', exact: true }).click();
      await next.getByRole('region', { name: '批次提交进度' }).waitFor({ state: 'hidden' });
      assert.equal(clearAttempts, verifyAccessRecovery ? 3 : 2);
      await fresh.request.post(base + '/api/auth/logout', {
        headers: { Authorization: 'Bearer ' + freshToken, 'Content-Type': 'application/json' },
      });
    } finally {
      await fresh.close();
    }
    assert.deepEqual(await snapshot(), before);
    assert.equal(writes, 0);
    console.log('PASS: server batch and original keys restored in a new browser context after login');
    console.log('PASS: stale browser operation received real 409, refreshed and preserved the replacement batch');
    console.log('PASS: pending refresh locks operations, shows synchronization status and hides the pause action');
  }
  if (correctRealRejection) {
    const batchUrl = base + route + '/drug-submission-batch';
    const state = await context.request.get(batchUrl, { headers });
    assert.equal(state.status(), 200);
    assert.deepEqual((await state.json()).data.rows, [], 'Refusing to overwrite an existing batch');
    const draft = { genericName: 'testMCP拒绝修正-' + randomUUID().slice(0, 8) + '-非临床',
      specification: '', manufacturer: 'testMCP非真实药厂', productCategory: 'CHEMICAL', purchasePrice: 2.75 };
    // 直接准备故意无效的草稿，以覆盖预检后 SPD-Z 拒绝的页面分支。
    const prepare = await context.request.post(batchUrl, {
      headers, data: [{ rowNumber: 2, draft }, ...(pauseServer ? [{ rowNumber: 3, draft }] : [])],
    });
    assert.equal(prepare.status(), 200);
    const key = (await prepare.json()).data.rows[0].key;
    let advances = 0;
    let finishAdvance;
    let releaseAdvance;
    const acceptedAdvance = new Promise(resolve => { finishAdvance = resolve; });
    const releaseResponse = new Promise(resolve => { releaseAdvance = resolve; });
    if (pauseServer) {
      await page.route(batchUrl + '/advance', async interception => {
        advances++;
        const response = await interception.fetch();
        assert.equal(response.status(), 200);
        finishAdvance();
        await releaseResponse;
        try { await interception.fulfill({ response }); } catch { /* 页面暂停后已中止等待 */ }
      });
    }
    await page.getByRole('button', { name: pauseServer ? '确认提交 2 行' : '确认提交 1 行', exact: true }).click();
    const progress = page.getByRole('region', { name: '批次提交进度' });
    if (pauseServer) {
      let timeout;
      try {
        await Promise.race([acceptedAdvance, new Promise((_resolve, reject) => {
          timeout = setTimeout(() => reject(new Error('MCP did not complete the test row')), 15000);
        })]);
      } finally {
        clearTimeout(timeout);
      }
      await page.getByRole('button', { name: '暂停批次', exact: true }).click();
      releaseAdvance();
      await progress.getByRole('button', { name: '取消未发送行', exact: true }).waitFor();
      const current = (await (await context.request.get(batchUrl, { headers })).json()).data;
      assert.deepEqual(current.rows.map(row => row.state), ['rejected', 'queued']);
      assert.equal(advances, 1);
      assert.equal(current.rows[0].key, key);
      await progress.getByRole('button', { name: '取消未发送行', exact: true }).click();
      await progress.getByRole('button', { name: '确认取消未发送行', exact: true }).click();
      await progress.getByRole('button', { name: '清理已结束批次', exact: true }).click();
      await page.getByRole('button', { name: '确认清理批次', exact: true }).click();
      await progress.waitFor({ state: 'hidden' });
      assert.equal((await snapshot()).count, before.count);
      console.log('PASS: pause after a real server response stopped subsequent rows and recovered the original progress');
    } else {
      await progress.getByText(/必填项|字段格式/).waitFor();
      await progress.getByText('原提交号 ' + key, { exact: true }).waitFor();
      const journalResponse = await context.request.get(base + route + '/drug-operations', { headers });
      assert.equal(journalResponse.status(), 200);
      const entry = (await journalResponse.json()).data.items.find(item => item.requestKey === key);
      assert(entry);
      assert.equal(entry.kind, 'SUBMISSION');
      assert.equal(entry.accepted, false);
      assert.equal(entry.errorCode, 'SPD_SUBMISSION_400');
      await page.getByText('本人对接记录', { exact: true }).click();
      const operation = page.getByRole('article').filter({ hasText: '请求号 ' + key });
      await operation.getByText('SPD 已拒绝请求 · 错误码 SPD_SUBMISSION_400', { exact: true }).waitFor();
      let releaseJournal;
      const journalGate = new Promise(resolve => { releaseJournal = resolve; });
      const journalPattern = '**/drug-operations?page=1';
      await page.route(journalPattern, async interception => {
        await journalGate;
        await interception.fulfill({ status: 403, json: { message: '验收模拟授权变化' } });
      });
      await page.getByRole('button', { name: '刷新对接记录', exact: true }).click();
      await page.getByText('正在查询对接记录…', { exact: true }).waitFor();
      assert.equal(await operation.count(), 0);
      assert(await page.getByRole('button', { name: '下一页对接记录', exact: true }).isDisabled());
      releaseJournal();
      await page.getByText('验收模拟授权变化', { exact: true }).waitFor();
      assert.equal(await operation.count(), 0);
      await page.unroute(journalPattern);
      await page.getByRole('button', { name: '刷新对接记录', exact: true }).click();
      await operation.getByText('SPD 已拒绝请求 · 错误码 SPD_SUBMISSION_400', { exact: true }).waitFor();
      await operation.getByRole('button', { name: '核实 SPD 回执', exact: true }).click();
      await operation.getByText(/暂未查到可核实的回执/).waitFor();
      await operation.getByText('SPD 已拒绝请求 · 错误码 SPD_SUBMISSION_400', { exact: true }).waitFor();
      await progress.getByRole('button', { name: '带入第 2 行修正', exact: true }).click();
      await progress.getByRole('button', { name: '确认带入修正', exact: true }).click();
      assert.equal(await page.getByLabel('通用名 *', { exact: true }).inputValue(), draft.genericName);
      const specification = page.getByLabel('规格 *', { exact: true });
      assert.equal(await specification.inputValue(), '');
      await specification.fill('非临床修正规格');
      const lookup = await context.request.get(base + route + '/drug-submissions/by-key/' + key, { headers });
      assert.equal(lookup.status(), 404);
      assert.equal(writes, 0);
      assert.equal((await snapshot()).count, before.count);
      if (submitCorrection) {
        const response = page.waitForResponse(reply => reply.request().method() === 'POST'
          && new URL(reply.url()).pathname === route + '/drug-submissions');
        await page.getByRole('button', { name: '提交资料', exact: true }).click();
        const submitted = await response;
        assert.equal(submitted.status(), 200);
        const receipt = (await submitted.json()).data;
        assert.equal(receipt.accepted, true);
        assert.equal(receipt.businessStatus, 'PENDING');
        assert.notEqual(receipt.submissionKey, key);
        assert.equal(receipt.submissionKey, submitted.request().headers()['idempotency-key']);
        const verified = await context.request.get(base + route + '/drug-submissions/by-key/' + receipt.submissionKey, { headers });
        assert.equal(verified.status(), 200);
        assert.equal((await verified.json()).data.id, receipt.id);
        const saved = await context.request.get(base + route + '/drug-submissions/' + receipt.id + '/draft', { headers });
        assert.equal(saved.status(), 200);
        assert.equal((await saved.json()).data.draft.specification, '非临床修正规格');
        assert.equal((await context.request.get(base + route + '/drug-submissions/by-key/' + key, { headers })).status(), 404);
        assert.equal(writes, 1);
        assert.equal((await snapshot()).count, before.count + 1);
      }
      await progress.getByRole('button', { name: '清理已结束批次', exact: true }).click();
      await page.getByRole('button', { name: '确认清理批次', exact: true }).click();
      await progress.waitFor({ state: 'hidden' });
      console.log(submitCorrection
        ? 'PASS: corrected draft created exactly one pending SPD-Z application under a new key'
        : 'PASS: real SPD-Z rejection appears in the browser and its original draft can be corrected without submitting');
      console.log('PASS: batch and operation journal agree on the original key and explicit rejection after a real 404 lookup');
      console.log('PASS: refreshing the operation journal hides stale rows and recovers after an access failure');
    }
  }
  if (process.argv.includes('--imported-detail')) {
    const delivery = process.argv.includes('--delivery-receipt')
      ? JSON.parse(fs.readFileSync('output/drug-submission-delivery-evidence.json', 'utf8')) : null;
    if (delivery) {
      assert(delivery.temporaryRelationRemoved);
      assert(!process.argv.includes('--grant-imported-detail') && !process.argv.includes('--review-refresh'));
    }
    const importedKey = delivery?.child.key ?? 'd624291f-eead-402e-a879-9f04755da91e';
    const importedDrugId = delivery?.formalDrugId ?? 53;
    const search = page.getByRole('form', { name: '按原提交号查申请' });
    await search.getByRole('textbox', { name: '原提交号' }).fill(importedKey);
    await search.getByRole('button', { name: '查找申请' }).click();
    const result = page.getByRole('region', { name: '按原提交号查找结果' });
    await result.getByText('业务状态：已纳入目录', { exact: true }).waitFor();
    const detailResponse = page.waitForResponse(response => new URL(response.url()).pathname === route + '/drugs/' + importedDrugId);
    await result.getByRole('button', { name: '查看正式药品' }).click();
    assert.equal((await detailResponse).status(), 404);
    const dialog = page.getByRole('dialog', { name: '药品详情' });
    await dialog.getByText(/请确认供应关系和目录授权/).waitFor();
    assert.equal(await dialog.getByRole('heading', { name: '自身合同附件' }).count(), 0);
    if (process.argv.includes('--grant-imported-detail')) {
      const baseline = await context.request.get(base + route + '/drugs?current=1&pageSize=1', { headers });
      assert(baseline.ok());
      const totalBeforeGrant = (await baseline.json()).data.total;
      assert(totalBeforeGrant >= 1 && totalBeforeGrant < 100, 'Use a small nonempty authorization fixture');
      const catalogPath = '**/drugs?*';
      await page.route(catalogPath, async request => {
        const url = new URL(request.request().url());
        url.searchParams.set('pageSize', String(totalBeforeGrant));
        const response = await request.fetch({ url: url.href });
        await request.fulfill({ response });
      });
      assert(process.env.SPD_TEST_ADMIN_PASSWORD, 'Set SPD_TEST_ADMIN_PASSWORD for temporary authorization');
      const admin = await context.request.post('http://127.0.0.1:8082/api/v1/auth/login', {
        data: { username: 'admin', password: process.env.SPD_TEST_ADMIN_PASSWORD },
      });
      assert(admin.ok(), 'SPD-Z login status ' + admin.status());
      const credentials = (await admin.json()).data;
      assert(credentials.token, 'SPD-Z login did not return a token');
      const spdHeaders = { Authorization: 'Bearer ' + credentials.token };
      const relation = 'http://127.0.0.1:8080/api/v1/license/suppliers/23/drugs';
      const grant = await context.request.post(relation, {
        headers: spdHeaders, data: { drugId: 53, status: 'ACTIVE' },
      });
      assert(grant.ok(), 'Test authorization status ' + grant.status());
      try {
        const retry = page.waitForResponse(response => new URL(response.url()).pathname === route + '/drugs/53');
        await dialog.getByRole('button', { name: '重试加载详情' }).click();
        assert.equal((await retry).status(), 200);
        await dialog.getByText('YP00065', { exact: true }).waitFor();
        await dialog.getByRole('heading', { name: '自身合同附件', exact: true }).waitFor();
        const emptyMappings = dialog.getByText('SPD 尚未维护该药品的编码映射。', { exact: true });
        await emptyMappings.waitFor();
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
        const mappingsReloaded = page.waitForResponse(response =>
          new URL(response.url()).pathname === route + '/drugs/53/code-mappings');
        await result.getByRole('button', { name: '查看正式药品' }).click();
        assert.equal((await mappingsReloaded).status(), 200);
        await emptyMappings.waitFor();
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
        await page.getByLabel('药品名称', { exact: true }).fill('testMCP拒绝修正-5eda97eb-非临床');
        await page.getByRole('button', { name: '查询', exact: true }).click();
        await page.getByRole('row').filter({ hasText: 'YP00065' }).waitFor();
        await page.getByRole('button', { name: '重置筛选', exact: true }).click();
        await page.getByText('第 1 页 / 共 2 页', { exact: true }).waitFor();
        await page.getByRole('button', { name: '下一页', exact: true }).click();
        await page.getByText('第 2 页 / 共 2 页', { exact: true }).waitFor();
        const catalogTable = page.getByRole('table').filter({
          has: page.getByRole('columnheader', { name: '院内编码', exact: true }),
        });
        assert.equal(await catalogTable.getByRole('row').count(), 2);
        const allAuthorized = await context.request.get(base + route + '/drugs?current=1&pageSize=100', { headers });
        assert(allAuthorized.ok());
        const records = (await allAuthorized.json()).data.records;
        assert.equal(records.length, totalBeforeGrant + 1);
        const downloaded = page.waitForEvent('download');
        await page.getByRole('button', { name: '导出授权目录', exact: true }).click();
        const file = await (await downloaded).path();
        const workbook = spawnSync(python, ['tests/integration/check_drug_export.py', file, '-'], {
          input: Buffer.from(JSON.stringify(records)),
          encoding: 'utf8',
          env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
        });
        assert.equal(workbook.status, 0, workbook.stderr);
        console.log('PASS: workbook downloaded from page 2 contains the full authorized catalog');
      } finally {
        const revoke = await context.request.delete(relation + '/53', { headers: spdHeaders });
        assert(revoke.ok(), 'Test authorization cleanup status ' + revoke.status());
      }
      const catalogRechecked = page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.pathname === route + '/drugs' && url.searchParams.get('current') === '2';
      });
      await page.getByRole('button', { name: '刷新可用功能', exact: true }).click();
      const shrunk = await catalogRechecked;
      assert.equal(shrunk.status(), 200);
      assert.equal((await shrunk.json()).data.total, totalBeforeGrant);
      await page.getByText('第 1 页 / 共 1 页', { exact: true }).waitFor();
      assert.equal(await page.getByRole('row').filter({ hasText: 'YP00065' }).count(), 0);
      await page.unroute(catalogPath);
      console.log('PASS: real supplier revocation returns the catalog from page 2 to the remaining page');
      const reopened = page.waitForResponse(response => new URL(response.url()).pathname === route + '/drugs/53');
      await result.getByRole('button', { name: '查看正式药品' }).click();
      assert.equal(await dialog.getByText('YP00065', { exact: true }).count(), 0);
      assert.equal((await reopened).status(), 404);
      await dialog.getByText(/请确认供应关系和目录授权/).waitFor();
      console.log('PASS: temporary authorization loads the formal drug and reopening after revocation hides it');
    }
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    if (process.argv.includes('--review-refresh')) {
      const receiptPath = '**/by-key/d624291f-eead-402e-a879-9f04755da91e';
      let releaseReceipt;
      const receiptGate = new Promise(resolve => { releaseReceipt = resolve; });
      await page.route(receiptPath, async request => {
        await receiptGate;
        await request.fulfill({ status: 404, json: { code: 'TEST_MISSING', message: '验收模拟原号暂不可用' } });
      });
      try {
        await search.getByRole('button', { name: '查找申请' }).click();
        await result.getByText('正在按原提交号查找申请…', { exact: true }).waitFor();
        assert.equal(await result.getByRole('table').count(), 0);
      } finally {
        releaseReceipt();
      }
      await result.getByText(/暂未查到该提交号对应的本人申请/).waitFor();
      await page.unroute(receiptPath);
      await result.getByRole('button', { name: '重新查找申请' }).click();
      const imported = result.getByText('业务状态：已纳入目录', { exact: true });
      await imported.waitFor();

      const historyPath = '**/drug-submissions/*/history';
      let releaseHistory;
      const historyGate = new Promise(resolve => { releaseHistory = resolve; });
      await page.route(historyPath, async request => {
        await historyGate;
        await request.fulfill({ status: 403, json: { code: 'TEST_DENIED', message: '验收模拟历史访问撤销' } });
      });
      const refresh = result.getByRole('button', { name: '刷新资料和状态' });
      try {
        await refresh.click();
        await result.getByText('正在读取提交历史…', { exact: true }).waitFor();
        assert.equal(await imported.count(), 0);
        assert.equal(await result.getByRole('button', { name: '查看正式药品' }).count(), 0);
      } finally {
        releaseHistory();
      }
      await result.getByText(/当前申请不可访问/).waitFor();
      await page.unroute(historyPath);
      await refresh.click();
      await imported.waitFor();

      const listing = await context.request.get(base + route + '/drug-submissions?pageSize=20', { headers });
      assert(listing.ok());
      const other = (await listing.json()).data.content.find(row => row.accepted && row.submissionKey
        && !receiptPath.endsWith(row.submissionKey));
      assert(other, 'A second existing accepted test application is required');
      let releaseOther;
      const otherGate = new Promise(resolve => { releaseOther = resolve; });
      await page.route('**/by-key/' + other.submissionKey, async request => {
        await otherGate;
        await request.continue();
      }, { times: 1 });
      try {
        await search.getByRole('textbox', { name: '原提交号' }).fill(other.submissionKey);
        await search.getByRole('button', { name: '查找申请' }).click();
        await result.getByText('正在按原提交号查找申请…', { exact: true }).waitFor();
        assert.equal(await result.getByRole('table').count(), 0);
      } finally {
        releaseOther();
      }
      await result.getByText('当前查看提交号：' + other.submissionKey, { exact: true }).waitFor();
      console.log('PASS: same-key lookup refresh and history denial hide cached review until live recovery');
      console.log('PASS: switching to another existing request hides old data until its live review arrives');
    }
    assert.deepEqual(await snapshot(), before);
    console.log('PASS: imported receipt opens its official drug ID and preserves the actual supplier access boundary');
  }
  if (process.argv.includes('--record-refresh')) {
    const submissionPath = '**/drug-submissions?current=1';
    const section = page.getByRole('heading', { name: '本人提交记录', exact: true }).locator('../..');
    const count = section.getByText(`共 ${before.count} 条提交`, { exact: true });
    await count.waitFor();
    await page.getByText('资料提交与本人记录', { exact: true }).click();
    await count.waitFor({ state: 'hidden' });
    await page.route(submissionPath, request => request.fulfill({
      status: 403, json: { message: '验收模拟提交记录授权变化' },
    }));
    await page.getByText('资料提交与本人记录', { exact: true }).click();
    await section.getByText('验收模拟提交记录授权变化', { exact: true }).waitFor();
    assert.equal(await count.count(), 0);
    await page.unroute(submissionPath);
    await section.getByRole('button', { name: '刷新状态', exact: true }).click();
    await count.waitFor();

    await page.route('**/drug-operations?page=1', async request => {
      const response = await request.fetch();
      const payload = await response.json();
      assert(response.ok() && payload.data.items.length > 0);
      payload.data.hasMore = true;
      await request.fulfill({ response, json: payload });
    }, { times: 1 });
    await page.route('**/drug-operations?page=2', request => request.fulfill({
      json: { data: { items: [], hasMore: false } },
    }), { times: 1 });
    const opened = page.waitForResponse(response => response.url().endsWith('/drug-operations?page=1'));
    await page.getByText('本人对接记录', { exact: true }).click();
    assert.equal((await opened).status(), 200);
    const returned = page.waitForResponse(response => response.url().endsWith('/drug-operations?page=1'));
    await page.getByRole('button', { name: '下一页对接记录', exact: true }).click();
    assert.equal((await returned).status(), 200);
    await page.getByRole('button', { name: '上一页对接记录', exact: true }).and(page.locator('button:disabled')).waitFor();
    assert.deepEqual(await snapshot(), before);
    console.log('PASS: reopened submission records recheck access; an empty journal page returns to live page 1');
  }
  if (process.argv.includes('--correction-unlock')) {
    const listing = await context.request.get(base + route + '/drug-submissions?pageSize=100', { headers });
    assert(listing.ok());
    const source = (await listing.json()).data.content.find(row => row.businessStatus === 'REJECTED' && !row.formalDrugId);
    assert(source, 'An existing rejected application is required');
    if (source.supersededBy) {
      // Restore editability only in this browser. The later POSTs are intercepted.
      await page.route('**/drug-submissions?current=1', async request => {
        const response = await request.fetch();
        const payload = await response.json();
        assert(response.ok());
        payload.data.content = [{ ...source, supersededBy: null }, ...payload.data.content.filter(row => row.id !== source.id)];
        await request.fulfill({ response, json: payload });
      });
      await page.route('**/drug-submissions/' + source.id + '/draft', async request => {
        const response = await request.fetch();
        const payload = await response.json();
        assert(response.ok());
        payload.data.receipt.supersededBy = null;
        await request.fulfill({ response, json: payload });
      });
      await page.getByRole('button', { name: '刷新状态', exact: true }).click();
    }
    const rejected = page.getByRole('article').filter({
      has: page.getByText('提交号：' + source.submissionKey, { exact: true }),
    }).getByRole('button', { name: '修改后重新申请', exact: true });
    await rejected.click();
    const parent = page.getByText(/正在重新申请：/);
    await parent.waitFor();
    const originalParent = await parent.textContent();
    const specification = page.getByLabel('规格 *', { exact: true });
    await specification.fill('TEST-ONLY-BEFORE-UNLOCK');
    const attempts = [];
    await page.route('**/drug-submissions/*/resubmissions', async request => {
      const sent = request.request();
      attempts.push({ url: sent.url(), key: sent.headers()['idempotency-key'], body: sent.postDataJSON() });
      await request.fulfill({
        status: 400, json: { code: 'TEST_DRAFT_REJECTED', message: '验收模拟明确拒绝修正资料' },
      });
    });
    const send = page.getByRole('button', { name: '提交新的申请', exact: true });
    await send.click();
    await page.getByText('验收模拟明确拒绝修正资料', { exact: true }).waitFor();
    const unlock = page.getByRole('button', { name: '解锁资料并修改', exact: true });
    await unlock.waitFor();
    await page.reload();
    await page.getByRole('button', { name: '药品目录', exact: true }).click();
    await page.getByRole('combobox').first().selectOption('spd-z-local-drugs');
    await page.getByText('资料提交与本人记录', { exact: true }).click();
    await unlock.click();
    assert.equal(await parent.textContent(), originalParent);
    assert.equal(await specification.inputValue(), 'TEST-ONLY-BEFORE-UNLOCK');
    await specification.fill('TEST-ONLY-AFTER-UNLOCK');
    await send.click();
    await page.getByText('验收模拟明确拒绝修正资料', { exact: true }).waitFor();
    assert.equal(attempts.length, 2);
    assert.equal(attempts[1].url, attempts[0].url);
    assert.equal(attempts[1].body.expectedRevision, attempts[0].body.expectedRevision);
    assert(attempts[0].key && attempts[1].key && attempts[1].key !== attempts[0].key);
    assert.equal(attempts[1].body.draft.specification, 'TEST-ONLY-AFTER-UNLOCK');
    await page.getByRole('button', { name: '开始另一份资料', exact: true }).click();
    assert.deepEqual(await snapshot(), before);
    console.log('PASS: a real rejected draft survives reload after simulated validation failure and can use a new correction key');
  }
  if (reviewBatch) {
    const list = await context.request.get(base + route + '/drug-submissions?pageSize=100', { headers });
    assert.equal(list.status(), 200);
    const existing = (await list.json()).data.content.find(row => row.genericName?.startsWith('testMCP-跨标签恢复-')
      && row.businessStatus === 'PENDING' && row.accepted);
    assert(existing, 'The existing non-clinical batch recovery fixture is required');
    // 批次状态作为页面夹具，回执、审批状态和历史来自真实 SPD-Z。
    let finished = false;
    const revision = randomUUID();
    const pendingKey = randomUUID();
    const rejectedKey = randomUUID();
    const rejectedDraft = { genericName: '非临床修正样本', specification: '原规格', manufacturer: 'testMCP非真实药厂',
      productCategory: 'CHEMICAL', purchasePrice: 2.75 };
    await page.route('**/drug-submission-batch', interception => interception.fulfill({ json: { data: {
      revision, busy: false,
      rows: [
        { rowNumber: 2, key: existing.submissionKey, state: 'accepted', draft: { genericName: existing.genericName } },
        { rowNumber: 3, key: rejectedKey, state: 'rejected', draft: rejectedDraft, message: '请核对规格' },
        { rowNumber: 4, key: pendingKey, state: finished ? 'accepted' : 'uncertain', draft: { genericName: '测试待核实行' } },
      ],
    } } }));
    const mismatch = '**/drug-submissions/by-key/' + existing.submissionKey;
    await page.route(mismatch, interception => interception.fulfill({ json: {
      data: { ...existing, submissionKey: randomUUID() },
    } }));
    const open = page.getByRole('button', { name: '查看第 2 行审批进度', exact: true });
    await open.click();
    const correct = page.getByRole('button', { name: '带入第 3 行修正', exact: true });
    assert.equal(await correct.count(), 0);
    assert.equal(await page.getByRole('button', { name: '查看第 4 行审批进度', exact: true }).count(), 0);
    const section = page.getByRole('region', { name: 'Excel 第 2 行申请', exact: true });
    await section.getByText(/SPD 回执与原提交号不匹配/).waitFor();
    assert.equal(await section.getByRole('region', { name: '资料与变更历史' }).count(), 0);
    await page.unroute(mismatch);
    await section.getByRole('button', { name: '重新查找申请', exact: true }).click();
    await section.getByText('当前查看提交号：' + existing.submissionKey, { exact: true }).waitFor();
    await section.getByText('业务状态：待审批', { exact: true }).waitFor();
    await section.getByText(/版本 .* · 首次提交/).waitFor();
    await section.getByRole('button', { name: '关闭资料查看', exact: true }).click();
    await section.waitFor({ state: 'hidden' });

    const search = page.getByRole('form', { name: '按原提交号查申请' });
    const input = search.getByRole('textbox', { name: '原提交号', exact: true });
    const find = search.getByRole('button', { name: '查找申请', exact: true });
    const result = page.getByRole('region', { name: '按原提交号查找结果', exact: true });
    await input.fill('格式错误');
    await find.click();
    await page.getByText('请输入有效的原提交号。', { exact: true }).waitFor();
    assert.equal(await result.count(), 0);
    await input.fill(randomUUID());
    await find.click();
    await result.getByText(/暂未查到该提交号对应的本人申请/).waitFor();
    await input.fill(' ' + existing.submissionKey + ' ');
    await input.press('Enter');
    await result.getByText('当前查看提交号：' + existing.submissionKey, { exact: true }).waitFor();
    await result.getByText('业务状态：待审批', { exact: true }).waitFor();
    await result.getByText(/版本 .* · 首次提交/).waitFor();
    const draftEndpoint = '**/drug-submissions/' + existing.id + '/draft';
    await page.route(draftEndpoint, interception => interception.fulfill({ status: 403, json: {
      message: '测试撤销授权',
    } }));
    const refreshDetails = result.getByRole('button', { name: '刷新资料和状态', exact: true });
    await refreshDetails.click();
    await result.getByText(/当前申请不可访问/).waitFor();
    assert.equal(await result.getByRole('table').count(), 0);
    assert.equal(await result.getByText('业务状态：待审批', { exact: true }).count(), 0);
    assert.equal(await result.getByText(/版本 .* · 首次提交/).count(), 0);
    await page.unroute(draftEndpoint);
    await refreshDetails.click();
    await result.getByText('业务状态：待审批', { exact: true }).waitFor();
    await result.getByText(/版本 .* · 首次提交/).waitFor();

    finished = true;
    await correct.waitFor();
    const genericName = page.getByLabel('通用名 *', { exact: true });
    const specification = page.getByLabel('规格 *', { exact: true });
    await genericName.fill('保留的当前草稿');
    await correct.click();
    await page.getByRole('button', { name: '保留当前表单', exact: true }).click();
    assert.equal(await genericName.inputValue(), '保留的当前草稿');
    await correct.click();
    await page.getByRole('button', { name: '确认带入修正', exact: true }).click();
    assert.equal(await genericName.inputValue(), rejectedDraft.genericName);
    assert.equal(await specification.inputValue(), rejectedDraft.specification);
    assert.equal(await page.getByLabel('采购价 *', { exact: true }).inputValue(), '2.75');
    await specification.fill('修正后规格');
    await page.getByText('请核对规格', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: '带入第 2 行修正', exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: '带入第 4 行修正', exact: true }).count(), 0);
    assert.equal(writes, 0);
    assert.deepEqual(await snapshot(), before);
    console.log('PASS: accepted batch row opens real SPD-Z status and history, and rejects mismatched receipts');
    console.log('PASS: original-key search validates the key, handles not-found and opens real SPD-Z history');
    console.log('PASS: forbidden refresh hides cached detail and history until real SPD-Z access succeeds again');
    console.log('PASS: only terminal rejected rows can populate the form for manual correction, without submitting');
  }
  await context.request.post(base + '/api/auth/logout', { headers: { ...headers, 'Content-Type': 'application/json' } });
} finally {
  await browser.close();
}
