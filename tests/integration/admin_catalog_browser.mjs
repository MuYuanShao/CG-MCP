import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {preview} from 'vite';import {chromium,expect} from '@playwright/test';
import {env} from './master_live_support.mjs';
const live=JSON.parse(fs.readFileSync('output/admin-catalog-live-evidence-20261125.json','utf8'));assert(live.success);
const evidence={checks:[],pageErrors:[]};let server,browser,activePage;
try{
 server=await preview({configFile:false,root:process.cwd(),build:{outDir:path.resolve('dist')},preview:{host:'127.0.0.1',port:18173,strictPort:true,proxy:{'/api':{target:'http://127.0.0.1:18081',changeOrigin:true,headers:{'X-API-KEY':env.APP_API_KEY}}}}});
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--renderer-process-limit=1','--js-flags=--max-old-space-size=128']});
 async function visit(username,password,count,isAdmin){
  const context=await browser.newContext({viewport:{width:1680,height:1100}});const page=await context.newPage();activePage=page;
  page.on('pageerror',e=>evidence.pageErrors.push(e.message));
  await page.goto('http://127.0.0.1:18173/');await page.getByPlaceholder('请输入用户名',{exact:true}).fill(username);await page.getByPlaceholder('请输入密码',{exact:true}).fill(password);await page.getByRole('button',{name:/登\s*录/}).click();
  await page.getByRole('button',{name:'药品目录',exact:true}).click();
  const section=page.getByRole('region',{name:'统一药品目录'});await expect(section).toBeVisible();
  await section.getByRole('button',{name:'更多筛选',exact:true}).click();
  await page.locator('select[aria-label="数据来源"]').selectOption('HOSPITAL',{timeout:10000});await section.getByRole('button',{name:'查询',exact:true}).click();
  await expect(section.getByText(`每页20条 · 共${count}条`,{exact:true})).toBeVisible({timeout:20000});
  if(isAdmin){await expect(section.getByText(/管理员目录：显示已授权接入医院/)).toBeVisible();for(const button of await section.getByRole('button',{name:'编辑',exact:true}).all())await expect(button).toBeDisabled();}
  else{await expect(section.getByText(/管理员目录：显示已授权接入医院/)).toHaveCount(0);}
  await page.screenshot({path:`output/admin-catalog-${isAdmin?'administrator':'supplier'}-20261125.png`,fullPage:true});
  await section.getByRole('button',{name:'详情',exact:true}).first().click();await expect(page.getByRole('dialog').getByText('药品详情',{exact:true})).toBeVisible();await expect(page.getByRole('dialog').locator('dl')).toBeVisible();await expect(page.getByRole('dialog').getByRole('alert')).toHaveCount(0);
  evidence.checks.push(`${username}实际登录、医院来源筛选${count}条、详情正常；${isAdmin?'显示管理只读且编辑全部禁用':'保持供应商范围'}`);
  await context.close();
 }
 await visit(env.APP_ADMIN_USERNAME,env.APP_ADMIN_PASSWORD,live.adminCount,true);
 await visit('testMCP',env.MCP_TEST_PASSWORD,live.supplierCount,false);
 assert.equal(evidence.pageErrors.length,0);evidence.success=true;
}catch(error){evidence.success=false;evidence.error=error.message;process.exitCode=1;if(activePage&&!activePage.isClosed()){await activePage.screenshot({path:'output/admin-catalog-browser-failure-20261125.png',fullPage:true});fs.writeFileSync('output/admin-catalog-browser-failure-body-20261125.txt',await activePage.locator('body').innerText());}}
finally{if(browser)await browser.close();if(server)await new Promise(resolve=>server.httpServer.close(resolve));fs.writeFileSync('output/admin-catalog-browser-evidence-20261125.json',JSON.stringify(evidence,null,2));console.log(JSON.stringify(evidence,null,2));}
