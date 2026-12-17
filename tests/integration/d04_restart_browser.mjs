import fs from 'node:fs';
import assert from 'node:assert/strict';
import {chromium,expect} from '@playwright/test';
import {env} from './master_live_support.mjs';

// 使用真实日常数据，不拦截、不提交任何业务；与独立库审批回归证据分别记录。
const live=JSON.parse(fs.readFileSync('output/d04/restart-api-evidence.json','utf8'));
const evidence={date:'2026-11-26',interceptedReads:false,pageErrors:[],businessWrites:[],checks:[],passed:false};
let browser,page;
async function login(username,password){
 const context=await browser.newContext({viewport:{width:1550,height:1000}});page=await context.newPage();page.on('pageerror',error=>evidence.pageErrors.push(error.message));
 page.on('request',r=>{const path=new URL(r.url()).pathname;if((path.startsWith('/api/drug-')||path.startsWith('/api/spd-instances/'))&&!['GET','HEAD','OPTIONS'].includes(r.method()))evidence.businessWrites.push({path,method:r.method()});});
 await page.goto('http://localhost:17173/');await page.getByPlaceholder('请输入用户名',{exact:true}).fill(username);await page.getByPlaceholder('请输入密码',{exact:true}).fill(password);await page.getByRole('button',{name:/登\s*录/}).click();await page.getByRole('button',{name:'药品目录',exact:true}).click();
 const catalog=page.getByRole('region',{name:'统一药品目录'});await catalog.getByRole('button',{name:'更多筛选',exact:true}).click();await catalog.getByLabel('数据来源',{exact:true}).selectOption('HOSPITAL');await catalog.getByRole('button',{name:'查询',exact:true}).click();return {context,catalog};
}
try{
 assert(live.functionalReadChecksPassed);browser=await chromium.launch({channel:'chrome',headless:true,args:['--renderer-process-limit=1','--js-flags=--max-old-space-size=192']});
 const {context,catalog}=await login('testMCP',env.MCP_TEST_PASSWORD);await expect(catalog.getByText(new RegExp('共'+live.catalogCounts.supplier+'条'))).toBeVisible();
 const row=catalog.getByRole('row').filter({has:page.getByRole('cell',{name:live.sample.hospitalDrugCode,exact:true})});await expect(row).toHaveCount(1);await row.getByRole('button',{name:'详情',exact:true}).click();
 const detail=page.getByRole('dialog',{name:'药品详情',exact:true});await expect(detail.getByRole('button',{name:'查看编码历史',exact:true})).toBeVisible();await detail.getByRole('button',{name:'查看编码历史',exact:true}).click();await expect(detail.getByText(`历史共 ${live.sample.historyRows} 条，第 1 页`)).toBeVisible();await expect(detail.getByRole('alert')).toHaveCount(0);await expect(detail.getByRole('columnheader',{name:'操作人',exact:true})).toBeVisible();
 await page.screenshot({path:'output/d04/restart-supplier-history.png',fullPage:true});await page.keyboard.press('Escape');
 await row.getByRole('button',{name:'编辑',exact:true}).click();const edit=page.getByRole('dialog',{name:'编辑药品',exact:true});const price=edit.getByLabel('采购价',{exact:true});await expect(price).toBeEnabled();await expect(price).toHaveAttribute('required','');await expect(price).toHaveAttribute('step','0.01');await expect(price).toHaveAttribute('max','9999999999.99');await expect(edit.getByLabel('挂网价（制剂）')).toHaveAttribute('step','0.0001');
 assert.equal(await edit.locator('fieldset > label').count(),44);assert.equal(await edit.getByLabel('集采中选').locator('option[value=""]').count(),0);await expect(edit.getByRole('alert')).toHaveCount(0);await page.screenshot({path:'output/d04/restart-supplier-edit.png',fullPage:true});await page.keyboard.press('Escape');
 evidence.checks.push('真实testMCP目录'+live.catalogCounts.supplier+'条，原有品规'+live.sample.hospitalDrugCode+'详情及编码历史正常；编辑44字段、采购价必填/两位精度及制剂价四位精度已加载');await context.close();
 const admin=await login(env.APP_ADMIN_USERNAME||'root',env.APP_ADMIN_PASSWORD||'admin123');await expect(admin.catalog.getByText(new RegExp('共'+live.catalogCounts.administrator+'条'))).toBeVisible();await expect(admin.catalog.getByText(/管理员目录：显示已授权接入医院的全部正式药品/)).toBeVisible();for(const button of await admin.catalog.getByRole('button',{name:'编辑',exact:true}).all())await expect(button).toBeDisabled();
 await admin.catalog.getByRole('button',{name:'详情',exact:true}).first().click();const adminDetail=page.getByRole('dialog',{name:'药品详情',exact:true});await adminDetail.getByRole('button',{name:'查看编码历史',exact:true}).click();await expect(adminDetail.getByText(/历史共 \d+ 条，第 1 页/)).toBeVisible();await expect(adminDetail.getByRole('alert')).toHaveCount(0);await page.screenshot({path:'output/d04/restart-admin-history.png',fullPage:true});
 evidence.checks.push('真实root目录'+live.catalogCounts.administrator+'条、管理员只读提示及禁止代理编辑正常，编码历史可正常打开');await admin.context.close();assert.equal(evidence.pageErrors.length,0);assert.equal(evidence.businessWrites.length,0);evidence.passed=true;
}catch(error){evidence.error=error.message;process.exitCode=1;if(page&&!page.isClosed())await page.screenshot({path:'output/d04/restart-browser-failure.png',fullPage:true});}
finally{if(browser)await browser.close();fs.writeFileSync('output/d04/restart-browser-evidence.json',JSON.stringify(evidence,null,2));console.log(JSON.stringify(evidence,null,2));}
