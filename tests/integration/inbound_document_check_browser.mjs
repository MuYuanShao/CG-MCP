import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {chromium, expect} from '@playwright/test';

// Read a real local receipt and intercept only its document routes. No receipt is changed.
const base = 'http://127.0.0.1:5173';
const yaml = fs.readFileSync('D:/spd-Z-deploy/spd-Z-deploy/backend/trace-service/src/main/resources/application.yml', 'utf8');
const dbSetting = name => yaml.match(new RegExp('\\$\\{' + name + ':([^}]+)\\}'))[1];
const receipt = spawnSync('mysql.exe', ['--host=127.0.0.1', '--port=3306', '--user=' + dbSetting('DB_USER'),
  '--database=zlspd', '--batch', '--skip-column-names'], {
  input: "SELECT id FROM inbound_receipt WHERE in_number='RKL-1';", encoding:'utf8',
  env: {...process.env, MYSQL_PWD:dbSetting('DB_PASSWORD')},
});
assert.equal(receipt.status, 0);
const id = receipt.stdout.trim();
assert.match(id, /^\d+$/);
const browser = await chromium.launch({channel:'msedge',headless:true});
try {
  const page = await browser.newPage();
  await page.goto(base + '/login');
  await page.getByPlaceholder('请输入用户名',{exact:true}).fill('admin');
  const password = page.getByPlaceholder('请输入密码',{exact:true});
  await password.fill(process.env.SPD_Z_TEST_PASSWORD || 'admin123');
  await password.press('Enter');
  await page.waitForURL(url=>!url.pathname.includes('login'));

  const template = {'随货同行单':['品名一致'], '药品检验报告书':['检验结论合格']};
  let status = 'PARTIAL_FAIL';
  const submissions = [];
  const routeBase = '**/api/v1/inbound/receipts/' + id + '/documents';
  const fulfill = (route,data) => route.fulfill({json:{success:true,code:'SUCCESS',data}});
  await page.route(routeBase, route=>fulfill(route,{
    status, template, checklistJson:JSON.stringify({checkedBy:'验收核对员',checkedAt:'2026-12-08T10:00:00'}),
  }));
  await page.route(routeBase+'/verify', route=>{
    submissions.push(route.request().postDataJSON().checklist);
    status='PASSED';
    return fulfill(route,{overallPassed:true});
  });
  await page.goto(base + '/inbound?receiptId=' + id);
  await page.getByRole('tab',{name:'单据核对',exact:true}).click();
  const panel = page.getByRole('tabpanel',{name:'单据核对',exact:true});
  await expect(panel.getByText('部分失败',{exact:true})).toBeVisible();
  await expect(panel.getByText('已核对通过',{exact:true})).toHaveCount(0);
  await expect(panel.getByText('验收核对员',{exact:true})).toBeVisible();
  await panel.getByRole('button',{name:'提交核对结果'}).click();
  const dialog = page.getByRole('dialog',{name:/随货单据核对/});
  await expect(dialog.getByText('冷链运输温度记录',{exact:true})).toHaveCount(0);
  await dialog.getByRole('button',{name:'一键核对'}).click();
  const confirm = page.locator('.el-message-box').filter({hasText:'一键核对'});
  await confirm.getByRole('button',{name:'取消'}).click();
  assert.equal(submissions.length,0);
  await dialog.getByRole('button',{name:'一键核对'}).click();
  await confirm.getByRole('button',{name:'确认全部通过'}).click();
  await expect(dialog).toBeHidden();
  await expect(panel.getByText('已核对通过',{exact:true})).toHaveCount(2);
  await expect(panel.getByText('部分失败',{exact:true})).toHaveCount(0);
  assert.deepEqual(submissions,[{'随货同行单':{'品名一致':true},'药品检验报告书':{'检验结论合格':true}}]);
  console.log('核对状态一致、取消不写入、确认只提交一份当前适用的核对结果。');
} finally {await browser.close();}
