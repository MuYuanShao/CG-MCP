import assert from 'node:assert/strict';
import { expect } from '@playwright/test';

// 在真实采购验收入库之后接续院内流转；库房和药品均为本次非临床临时对象。
export async function runWarehouseFlow({ page, api, sql, q, tag, fixture, clickRequest, checked, log }) {
  // 跟随当前真实页面来源，同时支持开发页和独立构建预览。
  const uiOrigin = new URL(page.url()).origin;
  const target = 'testMCP非临床药房-' + tag;
  const note = 'UAT5-WH-' + tag;
  fixture.warehouseNote = note;
  fixture.warehouseId = Number(sql(`INSERT INTO organization(org_name,org_type,org_code,is_storage,storage_type,parent_id,status)
    VALUES(${q(target)},'PHARMACY',${q('U5W-' + tag)},1,'PHARMACY',100,'ENABLED'); SELECT LAST_INSERT_ID();`));
  const order = await api('/requisition/orders', 'POST', { reqType: 'REQUEST', drugId: fixture.drugId,
    fromLocation: '中心药库', toLocation: target, drugName: fixture.name, drugCode: fixture.code,
    spec: '非临床验收', unit: '盒', quantity: fixture.count, totalAmount: fixture.count * 10, reason: '仅供本机联调，非临床', notes: note });
  fixture.requisitionId = order.id;
  let current = order;
  // 审批次数读取真实返回的配置，测试不改审批流配置。
  for (let n = 0; current.status === 'PENDING' && n < order.totalSteps; n++) {
    const type = encodeURIComponent('申领申退');
    const context = await api('/approvals/' + order.id + '/execution?type=' + type);
    await api('/approvals/' + order.id + '/approve?type=' + type + '&expectedVersion=' + context.decisionVersion, 'POST');
    current = await api('/requisition/orders/' + order.id);
  }
  assert.equal(current.status, 'APPROVED');
  const trace = () => api('/trace/' + fixture.codes[0]);
  assert.equal((await trace()).location, '中心药库');
  log('院内流转：页面出库扫码、撤销及重新出库');
  await page.goto(uiOrigin + '/requisition');
  await page.getByPlaceholder('请输入申领单号', { exact: true }).fill(order.reqNumber);
  await page.getByRole('button', { name: '搜索', exact: true }).first().click();
  let row = page.locator('.el-table__row').filter({ hasText: order.reqNumber });
  await row.getByRole('button', { name: '出库扫码 / 继续出库', exact: true }).click();
  const ship = page.getByRole('dialog', { name: '调拨出库', exact: true });
  const barcode = ship.getByPlaceholder('扫描药盒追溯码后按回车', { exact: true });
  await barcode.fill(fixture.codes[0]);
  await clickRequest(page, ship.getByRole('button', { name: '登记扫码', exact: true }), '/orders/' + order.id + '/scan-out');
  await expect(barcode).toBeEnabled();
  assert.equal((await trace()).status, 'TRANSFERRED');
  assert.equal((await trace()).location, '调拨在途-' + order.reqNumber);
  const undo = ship.getByRole('button', { name: '撤销扫码', exact: true }).first();
  await undo.click();
  await clickRequest(page, page.getByRole('dialog', { name: '撤销扫码', exact: true }).getByRole('button', { name: '确定', exact: true }), '/undo');
  await expect(barcode).toBeEnabled();
  assert.equal((await trace()).status, 'IN_STOCK');
  assert.equal((await trace()).location, '中心药库');
  for (const code of fixture.codes) {
    await barcode.fill(code);
    await clickRequest(page, ship.getByRole('button', { name: '登记扫码', exact: true }), '/orders/' + order.id + '/scan-out');
    if (code !== fixture.codes.at(-1)) await expect(barcode).toBeEnabled();
  }
  await expect(ship.getByRole('button', { name: '确认出库', exact: true })).toBeEnabled();
  await ship.getByRole('button', { name: '确认出库', exact: true }).click();
  await clickRequest(page, page.getByRole('dialog', { name: '确认操作', exact: true }).getByRole('button', { name: '确定', exact: true }), '/orders/' + order.id + '/ship');
  const inTransit = await trace(); assert.equal(inTransit.status, 'TRANSFERRED');
  const out = await api('/inventory/batch-detail/page?drugId=' + fixture.drugId);
  assert.equal(out.totalElements, 0, '整单在途时来源和目标均不能有可用库存');
  log('院内流转：目标库整单收货、原价和即时追溯核对');
  row = page.locator('.el-table__row').filter({ hasText: order.reqNumber });
  await row.getByRole('button', { name: '确认收货', exact: true }).click();
  const receive = page.getByRole('dialog', { name: '确认收货', exact: true });
  await expect(receive.getByRole('button', { name: '确认整单收货', exact: true })).toBeEnabled();
  await receive.getByRole('button', { name: '确认整单收货', exact: true }).click();
  await clickRequest(page, page.getByRole('dialog', { name: '确认操作', exact: true }).getByRole('button', { name: '确定', exact: true }), '/orders/' + order.id + '/sign');
  assert.equal((await trace()).location, target); assert.equal((await trace()).status, 'IN_STOCK');
  await api('/requisition/orders/' + order.id + '/sign', 'POST');
  const received = await api('/inventory/batch-detail/page?drugId=' + fixture.drugId);
  assert.equal(received.content[0].quantity, fixture.count); assert.equal(Number(received.content[0].unitPrice), 10);
  assert.equal(Number(received.content[0].totalAmount), fixture.count * 10); assert.equal(received.content[0].location, target);
  await page.screenshot({ path: 'output/stage5-warehouse-received.png', fullPage: true, animations: 'disabled' });
  const results = [];
  let lossDetailFailureRecovery = false, lossFastScanInputPreserved = false, paginationBeyondFirstPage = false;
  const apiCheckSetup = process.argv.includes('--api-check-setup');
  // 盘盈与盘亏沿用同一正常页面创建、录入和独立审核入口。
  async function createReviewedCount(actual) {
    await page.goto(uiOrigin + '/inventory-check');
    let check;
    if (apiCheckSetup) {
      // 仅在新库房下拉接口尚待重启时继续验证其余页面；证据明确标注创建使用正常API。
      check = await api('/inventory-check/checks', 'POST', { checkType: 'FULL', location: target, notes: note });
      await page.getByRole('button', { name: '刷新', exact: true }).click();
    } else {
      await page.getByRole('button', { name: '新建盘点', exact: true }).click();
      const create = page.getByRole('dialog', { name: '新建盘点', exact: true });
      await create.locator('.el-select__wrapper').nth(0).click();
      await page.getByRole('option').filter({ hasText: /全面/ }).click();
      await create.locator('.el-select__wrapper').nth(1).click();
      await page.getByRole('option', { name: target, exact: true }).click();
      await create.getByPlaceholder('请输入备注', { exact: true }).fill(note);
      check = await clickRequest(page, create.getByRole('button', { name: '创建', exact: true }), '/inventory-check/checks');
    }
    const checkRow = page.locator('.el-table__row').filter({ hasText: check.checkNumber });
    await checkRow.getByRole('button', { name: '录入盘点', exact: true }).click();
    const drawer = page.locator('.el-drawer:visible').last();
    await expect(drawer.getByRole('spinbutton')).toHaveCount(1);
    await drawer.getByRole('spinbutton').fill(String(actual));
    await drawer.getByPlaceholder('差异原因', { exact: true }).fill('非临床测试盘点');
    await clickRequest(page, drawer.getByRole('button', { name: '提交盘点结果', exact: true }), '/checks/' + check.id + '/submit');
    // 当前页面按原实现提交后关闭详情；审核行为沿用正常管理员入口。
    await clickRequest(page, checkRow.getByRole('button', { name: '审核通过', exact: true }), '/checks/' + check.id + '/approve');
    const details = await api('/inventory-check/checks/' + check.id);
    return {check,checkRow,details};
  }
  let gain;
  if(process.argv.includes('--warehouse-gain')) {
    log('院内盘盈：非临床夹具数量账漏记，逐盒核对后恢复原成本');
    // 仅对本轮唯一药品、库房和批次模拟数量账漏记，不伪造追溯码或业务接口响应。
    const affected=Number(sql(`UPDATE inventory SET quantity=${fixture.count-1},total_amount=${(fixture.count-1)*10}
      WHERE drug_id=${fixture.drugId} AND location=${q(target)} AND batch_no=${q('UAT5-'+tag+'-A')} AND quantity=${fixture.count}; SELECT ROW_COUNT();`));
    assert.equal(affected,1,'盘盈夹具必须且只能命中本次非临床库存');
    const beforeCodes=Number(sql(`SELECT COUNT(*) FROM trace_code_lifecycle WHERE drug_id=${fixture.drugId}`));
    const beforeUploads=Number(sql(`SELECT COUNT(*) FROM trace_upload_log WHERE trace_code IN (${fixture.codes.map(q).join(',')})`));
    const {check,details}=await createReviewedCount(fixture.count);
    assert(details.lossOrder,'盘盈必须生成损溢单');
    await page.getByRole('dialog',{name:'盘点审核通过',exact:true}).getByRole('button',{name:'去损溢单管理',exact:true}).click();
    const row=page.locator('.el-table__row').filter({hasText:details.lossOrder.orderNo});
    await row.getByRole('button',{name:'详情',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'扫码核销',exact:true});
    const finish=dialog.getByRole('button',{name:'完成损溢单 · 库存调整',exact:true});
    await expect(finish).toBeDisabled();
    const input=dialog.getByPlaceholder('将光标置于输入框，扫码枪扫描即可（任意药品）',{exact:true});
    const scan=dialog.getByRole('button',{name:'扫码确认',exact:true});
    await input.fill('99999999999999999999');await scan.click();
    await expect(dialog.locator('.loss-alert')).toContainText('无入库来源的药盒请先补验收入库');
    await expect(scan).not.toHaveClass(/is-loading/);await expect(finish).toBeDisabled();
    for(let n=0;n<fixture.codes.length;n++) {
      await input.fill(fixture.codes[n]);await clickRequest(page,scan,'/codes/confirm');
      await expect(scan).not.toHaveClass(/is-loading/);
      if(n+1<fixture.count)await expect(finish).toBeDisabled();
    }
    await expect(finish).toBeEnabled();
    await expect(dialog.locator('.loss-alert')).toHaveCount(0);
    await page.screenshot({path:'output/stage5-gain-before-complete.png',fullPage:true,animations:'disabled'});
    await clickRequest(page,finish,'/orders/'+details.lossOrder.id+'/complete');
    const stock=await api('/inventory/batch-detail/page?drugId='+fixture.drugId);
    assert.equal(stock.content.reduce((sum,row)=>sum+row.quantity,0),fixture.count);
    assert.equal(stock.content.reduce((sum,row)=>sum+Number(row.totalAmount),0),fixture.count*10);
    assert.equal((await api('/inventory-check/checks/'+check.id)).check.status,'ADJUSTED');
    assert.equal(Number(sql(`SELECT COUNT(*) FROM trace_code_lifecycle WHERE drug_id=${fixture.drugId}`)),beforeCodes);
    assert.equal(Number(sql(`SELECT COUNT(*) FROM trace_upload_log WHERE trace_code IN (${fixture.codes.map(q).join(',')})`)),beforeUploads);
    gain={checkId:check.id,lossId:details.lossOrder.id,bookQuantity:fixture.count-1,actualQuantity:fixture.count,stockAmount:fixture.count*10,
      unknownCodeBlocked:true,everyPhysicalCodeRequired:true,noNewLifecycle:true,noRepeatedInboundUpload:true,passed:true};
    await page.screenshot({path:'output/stage5-gain-completed.png',fullPage:true,animations:'disabled'});
  }
  for (const actual of [fixture.count, fixture.count - 1, 0]) {
    log('院内盘点：实盘 ' + actual + '，页面提交、审核和损溢收尾');
    const {check,checkRow,details}=await createReviewedCount(actual);
    if (!details.lossOrder) {
      await checkRow.getByRole('button', { name: '调整库存', exact: true }).click();
      await clickRequest(page, page.getByRole('dialog', { name: '调整库存', exact: true }).getByRole('button', { name: '确认调整', exact: true }), '/checks/' + check.id + '/adjust');
    } else {
      const lossId = details.lossOrder.id;
      await page.getByRole('dialog', { name: '盘点审核通过', exact: true }).getByRole('button', { name: '去损溢单管理', exact: true }).click();
      const lossRow = page.locator('.el-table__row').filter({ hasText: details.lossOrder.orderNo });
      if (actual === fixture.count - 1) {
        // 只中断一次实际详情请求；失败时不能把空明细当成已核对，重试读取真实数据库。
        await page.route('**/inventory-loss/orders/' + lossId, route => route.abort(), { times: 1 });
      }
      await lossRow.getByRole('button', { name: '详情', exact: true }).click();
      const lossDrawer = page.getByRole('dialog', { name: '扫码核销', exact: true });
      if (actual === fixture.count - 1) {
        await lossDrawer.getByText('损溢详情加载失败，请重试后再操作', { exact: true }).waitFor();
        await expect(lossDrawer.getByRole('button', { name: '完成损溢单 · 库存调整', exact: true })).toBeDisabled();
        await lossDrawer.getByRole('button', { name: '重试加载详情', exact: true }).click();
        await expect(lossDrawer.getByText('损溢详情加载失败，请重试后再操作', { exact: true })).toHaveCount(0);
        lossDetailFailureRecovery = true;
      }
      let retainedCodes = fixture.codes.slice(0, actual);
      if (fixture.count > 20 && actual > 0) {
        const lossState = await api('/inventory-loss/orders/' + lossId);
        const firstPage = await api('/inventory-loss/orders/' + lossId + '/items/' + lossState.items[0].item.id + '/codes/page?size=20');
        assert.equal(firstPage.content.length, 20);
        // 同批入库时间可能相同，按实际 SQL 页选择边界样本，不能假定输入顺序等于页排序。
        const outside = retainedCodes.find(code => !firstPage.content.some(item => item.traceCode === code));
        assert(outside, '保留码中必须存在当前20条码页以外的真实样本');
        retainedCodes = [outside, ...retainedCodes.filter(code => code !== outside)];
      }
      for (let n = 0; n < actual; n++) {
        const scanButton = lossDrawer.getByRole('button', { name: '扫码确认', exact: true });
        const scanInput = lossDrawer.getByPlaceholder('将光标置于输入框，扫码枪扫描即可（任意药品）', { exact: true });
        await scanInput.fill(retainedCodes[n]);
        if (actual > 1 && n === 0) {
          let release, reached, requests = 0, searchedExactCode = false;
          const gate = new Promise(resolve => { release = resolve; });
          const intercepted = new Promise(resolve => { reached = resolve; });
          const onRequest = request => {
            if (request.method() === 'POST' && request.url().includes('/inventory-loss/orders/' + lossId + '/') && request.url().endsWith('/codes/confirm')) requests++;
            if (request.method() === 'GET' && request.url().includes('/inventory-loss/orders/' + lossId + '/') && new URL(request.url()).searchParams.get('keyword') === retainedCodes[0]) searchedExactCode = true;
          };
          page.on('request', onRequest);
          await page.route('**/inventory-loss/orders/' + lossId + '/items/*/codes/confirm', async route => {
            const response = await route.fetch(); reached(); await gate; await route.fulfill({ response });
          }, { times: 1 });
          const pending = clickRequest(page, scanButton, '/codes/confirm');
          try {
            await Promise.race([intercepted, pending.then(() => { throw new Error('扫码延迟路由未命中'); })]);
            await scanInput.fill(retainedCodes[1]); await scanInput.press('Enter');
            await page.getByText('上一盒正在核对，请稍后重试', { exact: true }).waitFor();
            release(); await pending;
            await expect(scanButton).not.toHaveClass(/is-loading/);
            assert.equal(await scanInput.inputValue(), retainedCodes[1]);
            assert.equal(requests, 1, '进行中回车不应重复提交或重复计数');
            if (fixture.count > 20) { assert(searchedExactCode, '分页外药盒应通过真实 SQL 检索定位'); paginationBeyondFirstPage = true; }
            lossFastScanInputPreserved = true;
          } finally { release(); page.off('request', onRequest); }
        } else await clickRequest(page, scanButton, '/codes/confirm');
        await expect(scanButton).not.toHaveClass(/is-loading/);
        if (n + 1 < actual) await expect(lossDrawer.getByRole('button', { name: '完成损溢单 · 库存调整', exact: true })).toBeDisabled();
      }
      await expect(lossDrawer.getByRole('button', { name: '完成损溢单 · 库存调整', exact: true })).toBeEnabled();
      await clickRequest(page, lossDrawer.getByRole('button', { name: '完成损溢单 · 库存调整', exact: true }), '/orders/' + lossId + '/complete');
      await lossRow.getByRole('button', { name: '详情', exact: true }).click();
      const completedDialog = page.getByRole('dialog', { name: '扫码核销', exact: true });
      const completedDetail = await api('/inventory-loss/orders/' + lossId);
      const written = completedDetail.items.reduce((sum, item) => sum + item.writtenOffCount, 0);
      await expect(completedDialog.locator('.loss-stat-box').filter({ hasText: '已销账码数' }).locator('.stat-num')).toHaveText(String(written));
      assert.equal(written, actual ? 1 : fixture.count - 1);
      await completedDialog.getByRole('button', { name: '关闭', exact: true }).click();
    }
    const done = await api('/inventory-check/checks/' + check.id);
    assert.equal(done.check.status, 'ADJUSTED');
    const stock = await api('/inventory/batch-detail/page?drugId=' + fixture.drugId);
    assert.equal(stock.content.reduce((sum, row) => sum + row.quantity, 0), actual);
    assert.equal(stock.content.reduce((sum, row) => sum + Number(row.totalAmount), 0), actual * 10);
    assert.equal((await trace()).status, actual ? 'IN_STOCK' : 'LOSS_WRITTEN_OFF');
    assert.equal((await trace()).location, target);
    results.push({ checkId: check.id, checkNumber: check.checkNumber, actual, status: done.check.status, stockAmount: actual * 10 });
    await page.screenshot({ path: 'output/stage5-warehouse-check-' + actual + '.png', fullPage: true, animations: 'disabled' });
  }
  if (!apiCheckSetup) {
    // 只模拟请求中断，不伪造业务选项；重试重新读取真实上游，确认失败时不能用旧授权创建。
    await page.route('**/inventory-check/storage-options', route => route.abort(), { times: 1 });
    await page.getByRole('button', { name: '新建盘点', exact: true }).click();
    const create = page.getByRole('dialog', { name: '新建盘点', exact: true });
    await create.getByText('库房或盘点类型加载失败，请重试后再创建', { exact: true }).waitFor();
    await expect(create.getByRole('button', { name: '创建', exact: true })).toBeDisabled();
    await create.getByRole('button', { name: '重试加载', exact: true }).click();
    await expect(create.getByRole('button', { name: '创建', exact: true })).toBeEnabled();
    await create.locator('.el-select__wrapper').nth(1).click();
    await page.getByRole('option', { name: target, exact: true }).click();
    await create.getByRole('button', { name: '取消', exact: true }).click();
  }
  return { target, orderId: order.id, orderNumber: order.reqNumber, gain, results, lossDetailFailureRecovery, lossFastScanInputPreserved, paginationBeyondFirstPage,
    lookupFailureRecovery: !apiCheckSetup, checkCreation: apiCheckSetup ? 'normal-api' : 'page',
    requiresRestartForCheckLookup: apiCheckSetup, passed: true };
}
