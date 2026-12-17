import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';

// 两次实际到货均走真实页面，故意中断一次已提交响应，验证重试及原单历史不被改写。
export async function runArrivalsFlow({ hospital, hospitalContext, supplier, supplierContext, auth, login, detail,
  fixture, tag, sql, q, api, checked, clickRequest, prompt, log }) {
  const origin = new URL(hospital.url()).origin;
  const { poId, drugId } = fixture;
  const rejectedFirst = fixture.accepted === 1;
  const receipts = [];
  const line = Number(sql(`SELECT id FROM purchase_order_item WHERE po_id=${poId}`));
  const supplierResult = async () => checked(await supplierContext.request.get(
    'http://127.0.0.1:17173/api/spd-instances/spd-z-local-drugs/drug-purchase-orders/' + poId + '/acceptance',
    { headers: { Authorization: 'Bearer ' + login.token } }));
  const postArrival = data => hospitalContext.request.post(origin + '/api/v1/inbound/receipts/generate/' + poId + '/arrival',
    { headers: { Authorization: 'Bearer ' + auth.token }, data });
  let firstRequest, lostResponseRecovered = false;
  for (let round = 0; round < 2; round++) {
    log(fixture.label + '：第 ' + (round + 1) + ' 次页面登记、扫码及确认');
    if (round) await hospital.goto(origin + '/purchase?purchaseId=' + poId);
    await hospital.getByRole('button', { name: '进入验收入库', exact: true }).click();
    const arrival = hospital.getByRole('dialog', { name: '登记本次到货', exact: true });
    await expect(arrival).toContainText(fixture.po);
    const quantity = arrival.getByRole('spinbutton');
    if (!round) {
      await quantity.fill('0');
      await arrival.getByRole('button', { name: '登记并进入验收', exact: true }).click();
      await expect(arrival.locator('.el-alert--error')).toContainText('请至少填写一项本次到货数量');
    }
    await quantity.fill('1');
    if (!round && rejectedFirst) {
      // 上游真实完成创建后中断浏览器响应，重试必须使用相同请求号并回到同一张单。
      await hospital.route('**/inbound/receipts/generate/' + poId + '/arrival', async route => {
        firstRequest = route.request().postDataJSON();
        const response = await route.fetch();
        assert(response.ok());
        await route.abort('failed');
      }, { times: 1 });
      await arrival.getByRole('button', { name: '登记并进入验收', exact: true }).click();
      await expect(arrival.locator('.el-alert--error')).toBeVisible();
      assert.equal(Number(sql(`SELECT COUNT(*) FROM inbound_receipt WHERE source_type='PURCHASE' AND source_id=${poId}`)), 1);
      lostResponseRecovered = true;
    }
    const receipt = await clickRequest(hospital, arrival.getByRole('button', { name: '登记并进入验收', exact: true }), '/receipts/generate/' + poId + '/arrival');
    if (!round && !firstRequest) firstRequest = { requestId: receipt.arrivalRequestId, quantities: { [line]: 1 } };
    if (!round && lostResponseRecovered) assert.equal(receipt.arrivalRequestId, firstRequest.requestId);
    receipts.push(receipt);
    fixture.receiptId = receipt.id;
    await hospital.waitForURL(url => url.pathname === '/inbound');
    if (round) {
      const pending = await supplierResult();
      assert.equal(pending.receipt.receiptCount, 2);
      assert.equal(pending.receipt.pendingReceiptCount, 1);
      assert.equal(pending.receipt.receivedQty, rejectedFirst ? 0 : 1);
      assert.equal(pending.items.filter(item => item.receivedQty === null).length, 1);
    }
    const drawer = hospital.locator('.el-drawer').filter({ hasText: '入库单详情' });
    await drawer.getByRole('button', { name: '扫码验收', exact: true }).click();
    const scan = hospital.getByRole('dialog', { name: '扫码验收', exact: true });
    await scan.locator('.el-select__wrapper').click();
    await hospital.getByRole('option').filter({ hasText: fixture.name }).click();
    const batch = 'UAT5-' + tag + '-ARR' + round;
    await scan.getByPlaceholder('扫码识别的实际到货批号（必填，PRD2 §8.3）').fill(batch);
    await scan.getByPlaceholder('yyyy-MM-dd，实物标签有效期（必填）').fill(round ? '2030-11-19' : '2029-11-19');
    await scan.getByPlaceholder('扫码枪扫入 20 位追溯码后回车（自动提交）').fill(fixture.codes[round]);
    const scanned = await clickRequest(hospital, scan.getByRole('button', { name: '扫码登记（1盒）', exact: true }), '/receipts/' + receipt.id + '/verify-code');
    assert(scanned.passed);
    await scan.getByRole('button', { name: '取消', exact: true }).click();
    const reject = rejectedFirst && !round;
    if (reject) {
      await drawer.getByRole('button', { name: '核对详情', exact: true }).last().click();
      const review = hospital.getByRole('dialog', { name: '入库明细核对', exact: true });
      await review.getByRole('button', { name: '拒收此码', exact: true }).click();
      await prompt(hospital, '码级拒收', '非临床分批验收：首批包装破损，原单该数量结束');
      await review.getByText('非临床分批验收：首批包装破损，原单该数量结束', { exact: true }).waitFor();
      await review.getByRole('button', { name: /关闭/ }).first().click();
    }
    await drawer.getByRole('button', { name: '确认入库', exact: true }).click();
    const confirm = hospital.getByRole('dialog', { name: '确认入库', exact: true });
    await confirm.locator('.el-select__wrapper').click();
    await hospital.getByRole('option').filter({ hasText: '中心药库' }).first().click();
    if (reject) await confirm.getByRole('spinbutton').last().fill('0');
    await clickRequest(hospital, confirm.getByRole('button', { name: '确认入库', exact: true }), '/receipts/' + receipt.id + '/confirm');
    const result = await supplierResult();
    assert.equal(result.receipt.receiptCount, round + 1);
    assert.equal(result.receipt.receivedQty, rejectedFirst ? round : round + 1);
    assert.equal(result.receipt.rejectedQty, rejectedFirst ? 1 : 0);
    assert.equal(result.receipt.remainingQty, round ? 0 : 1);
    assert.equal(result.receipt.fulfillmentComplete, Boolean(round));
    assert.equal(result.totalItems, round + 1);
    const state = !round ? 'PARTIALLY_RECEIVED' : rejectedFirst ? 'INBOUND_PARTIAL' : 'INBOUND_COMPLETE';
    assert.equal(sql(`SELECT logistics_status FROM purchase_order WHERE id=${poId}`), state);
    // 等待原单查询及新状态渲染完成，再操作可能被重新挂载的验收区域。
    await clickRequest(supplier, detail.getByRole('button', { name: '刷新采购单', exact: true }), '/drug-purchase-orders/' + poId + '?', 'GET');
    const label = !round ? '分批验收中' : rejectedFirst ? '部分入库' : '已入库';
    await detail.getByRole('status').filter({ hasText: new RegExp('^' + label + '$') }).waitFor();
    const listedOrder = supplier.getByRole('listitem').filter({ hasText: fixture.po });
    await expect(listedOrder).toContainText(label);
    const toggle = detail.getByRole('button', { name: /^(查看院方验收结果|收起验收结果)$/ });
    await toggle.waitFor();
    if ((await toggle.innerText()).includes('查看')) await toggle.click();
    else await detail.getByRole('button', { name: '刷新验收结果', exact: true }).click();
    const acceptance = detail.getByRole('region', { name: '院方验收结果', exact: true });
    await expect(acceptance).toContainText('实收 ' + (rejectedFirst ? round : round + 1) + ' · 拒收 ' + (rejectedFirst ? 1 : 0));
    await expect(acceptance).toContainText('原单待到货：' + (round ? 0 : 1));
    for (const item of receipts) await acceptance.getByRole('cell').filter({ hasText: item.inNumber }).waitFor();
    if (rejectedFirst) await expect(acceptance).toContainText('已拒收数量结束原单履约，补货须由院方重新创建采购单。');
    await supplier.screenshot({ path: 'output/stage5-arrivals-' + fixture.index + '-' + round + '-mcp.png', fullPage: true, animations: 'disabled' });
    if (!round) {
      const excessive = await postArrival({ requestId: randomUUID(), quantities: { [line]: 2 } });
      assert.equal((await excessive.json()).success, false);
      assert.equal(Number(sql(`SELECT COUNT(*) FROM inbound_receipt WHERE source_type='PURCHASE' AND source_id=${poId}`)), 1);
    }
  }
  const snapshot = () => sql(`SELECT CONCAT(id,'|',in_number,'|',status,'|',confirmed_at) FROM inbound_receipt WHERE source_type='PURCHASE' AND source_id=${poId} ORDER BY id`);
  const before = snapshot();
  const replay = await checked(await postArrival(firstRequest));
  assert.equal(replay.id, receipts[0].id);
  await api('/inbound/receipts/' + receipts[0].id + '/confirm', 'POST');
  const closed = await postArrival({ requestId: randomUUID(), quantities: { [line]: 1 } });
  const failure = await closed.json();
  assert.equal(failure.success, false);
  assert(failure.message.includes('补货须新建采购单'));
  assert.equal(snapshot(), before, '已确认验收单时间和事实不应被回查/重试改写');
  const batches = await api('/inventory/batch-detail/page?drugId=' + drugId);
  assert.equal(batches.content.reduce((sum, row) => sum + row.quantity, 0), fixture.accepted);
  assert.equal(batches.content.reduce((sum, row) => sum + Number(row.totalAmount), 0), fixture.accepted * 10);
  assert.equal(batches.totalElements, fixture.accepted);
  for (let n = 0; n < 2; n++) {
    const response = await hospitalContext.request.get(origin + '/api/v1/trace/' + fixture.codes[n], { headers: { Authorization: 'Bearer ' + auth.token } });
    const body = await response.json();
    if (rejectedFirst && !n) {
      assert.equal(body.success, false);
      assert.equal(Number(sql(`SELECT COUNT(*) FROM trace_upload_log WHERE trace_code=${q(fixture.codes[n])}`)), 0);
    } else { assert(body.success); assert.equal(body.data.status, 'IN_STOCK'); }
  }
  await hospital.goto(origin + '/inventory');
  await hospital.getByPlaceholder('通用名 / 拼音 / 编码', { exact: true }).fill(fixture.code);
  await hospital.getByPlaceholder('通用名 / 拼音 / 编码', { exact: true }).press('Enter');
  await hospital.locator('.drug-card').filter({ hasText: fixture.name }).click();
  const stock = hospital.locator('.el-drawer');
  await stock.getByRole('tab', { name: '批号 / 库房 / 货位明细', exact: true }).click();
  for (const batch of batches.content) await stock.getByText(batch.batchNo, { exact: true }).waitFor();
  await hospital.screenshot({ path: 'output/stage5-arrivals-' + fixture.index + '-inventory.png', fullPage: true, animations: 'disabled' });
  return { receipts: receipts.map(r => ({ id: r.id, number: r.inNumber })), received: fixture.accepted,
    rejected: rejectedFirst ? 1 : 0, stockAmount: fixture.accepted * 10, lostResponseRecovered,
    zeroQuantityBlocked: true, overQuantityBlocked: true, pendingNotCounted: true,
    oldReceiptPreserved: true, originalRejectedQuotaClosed: true, replayDidNotAddStock: true, passed: true };
}
