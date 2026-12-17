import fs from 'node:fs';import assert from 'node:assert/strict';
import {chromium,expect} from '@playwright/test';import {env} from './master_live_support.mjs';
const evidence={checks:[],pageErrors:[]};let browser,page;
try{
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--renderer-process-limit=1','--js-flags=--max-old-space-size=128']});
 page=await browser.newPage({viewport:{width:1440,height:1000}});page.on('pageerror',e=>evidence.pageErrors.push(e.message));
 await page.goto('http://localhost:17173/');await page.getByPlaceholder('请输入用户名',{exact:true}).fill('testMCP');await page.getByPlaceholder('请输入密码',{exact:true}).fill(env.MCP_TEST_PASSWORD);await page.getByRole('button',{name:/登\s*录/}).click();
 await page.getByRole('button',{name:'药品目录',exact:true}).click();
 await page.getByRole('button',{name:'新增药品',exact:true}).click();
 const workspace=page.getByRole('dialog',{name:'新增药品',exact:true});
 await workspace.getByRole('combobox',{name:'提交审批至',exact:true}).selectOption('spd-z-local-drugs');
 await workspace.getByRole('tab',{name:'本人提交记录',exact:true}).click();
 const table=page.getByRole('table',{name:'本人提交记录',exact:true});await expect(table).toBeVisible({timeout:20000});
 assert.deepEqual(await table.getByRole('columnheader').allTextContents(),['提交号','受理','业务状态','操作']);
 const nav=page.getByRole('navigation',{name:'提交记录分页'});await nav.scrollIntoViewIfNeeded();
 const geometry=await table.evaluate(el=>{const container=el.parentElement;return {height:container.clientHeight,max:window.innerHeight*.6,overflow:getComputedStyle(container).overflowY,scrollHeight:container.scrollHeight};});
 assert(geometry.height<=geometry.max+1);assert.equal(geometry.overflow,'auto');evidence.geometry=geometry;
 const head=table.locator('thead');const top=(await head.boundingBox()).y;
 await table.evaluate(el=>el.parentElement.scrollTop=100);assert(Math.abs((await head.boundingBox()).y-top)<=1,'表头应固定在滚动区顶部');await table.evaluate(el=>el.parentElement.scrollTop=0);
 evidence.checks.push('四列表格、上方分页、60vh独立滚动区与固定表头正常');
 await page.screenshot({path:'output/submission-record-table-20261125.png',fullPage:false});
 const actions=table.getByRole('button',{name:'查看资料与历史',exact:true});const count=await actions.count();assert(count<=20);evidence.visibleRecords=count;
 if(count){await actions.first().click();const dialog=page.getByRole('dialog',{name:'资料与变更历史',exact:true});await expect(dialog.getByRole('heading',{name:'资料与变更历史',exact:true,level:3})).toBeVisible();await expect(dialog.getByText(/当前查看提交号：/)).toBeVisible({timeout:15000});await dialog.getByRole('button',{name:'关闭资料查看',exact:true}).click();await expect(dialog).toHaveCount(0);await expect(table).toBeVisible();evidence.checks.push('行内查看资料与历史打开真实申请，关闭后返回列表');}
 if(await nav.getByRole('button',{name:'下一页记录',exact:true}).isEnabled()){
  await nav.getByRole('button',{name:'下一页记录',exact:true}).click();await expect(page.getByText('第 2 页',{exact:true})).toBeVisible();
  await page.getByRole('navigation',{name:'提交记录分页'}).getByRole('button',{name:'首页记录',exact:true}).click();await expect(page.getByText('第 1 页',{exact:true})).toBeVisible();evidence.checks.push('下一页及首页使用实际后端分页，单页记录不超过20条');
 }
 assert.equal(evidence.pageErrors.length,0);evidence.success=true;
}catch(error){evidence.success=false;evidence.error=error.message;process.exitCode=1;if(page&&!page.isClosed())await page.screenshot({path:'output/submission-record-table-failure-20261125.png',fullPage:true});}
finally{if(browser)await browser.close();fs.writeFileSync('output/submission-record-table-browser-20261125.json',JSON.stringify(evidence,null,2));console.log(JSON.stringify(evidence,null,2));}
