import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {preview} from 'vite';
import {chromium,expect} from '@playwright/test';
import {env,api,ok} from './master_live_support.mjs';

const backend='http://127.0.0.1:18081',origin='http://127.0.0.1:18173';
const evidence={startedAt:new Date().toISOString(),checks:[],pageErrors:[]};
let server,browser,page;
const headers={'X-API-KEY':env.APP_API_KEY,Origin:'http://localhost:17173'};
const mark=label=>evidence.checks.push(label);
async function read(token,url){return ok(await api(backend,'/api'+url,token,'GET',undefined,headers));}
try{
 const supplier=ok(await api(backend,'/api/auth/login',null,'POST',{username:'testMCP',password:env.MCP_TEST_PASSWORD},headers));
 const root=ok(await api(backend,'/api/auth/login',null,'POST',{username:env.APP_ADMIN_USERNAME||'root',password:env.APP_ADMIN_PASSWORD||'admin123'},headers));
 const status=await read(supplier.token,'/drug-sources/hunan/status');assert(status.publishedRunId);assert(status.publishedRows>0);assert(status.publishedAt);assert(status.syncState);
 const own=await read(supplier.token,'/drug-catalog?origin=HOSPITAL');
 const all=await read(root.token,'/drug-catalog?origin=HOSPITAL');assert.equal(own.hospitalScope,'SUPPLIER');assert.equal(all.hospitalScope,'ADMIN');assert(all.total>=own.total);
 const publicPage=await read(supplier.token,'/drug-catalog?origin=HUNAN');assert.equal(publicPage.total,status.publishedRows);assert(publicPage.records.every(r=>r.publishedRunId===publicPage.sourcePublishedRunId));
 const sourceFirst=publicPage.records[0];const last=await read(supplier.token,`/drug-catalog?origin=HUNAN&page=${Math.ceil(publicPage.total/20)-1}`);assert(last.records.length>0);assert.notEqual(sourceFirst.key,last.records.at(-1).key);
 const manufacturer=String(sourceFirst.values.manufacturer),specification=String(sourceFirst.values.specification);
 const filtered=await read(supplier.token,'/drug-catalog?origin=HUNAN&manufacturer='+encodeURIComponent(manufacturer)+'&specification='+encodeURIComponent(specification));assert(filtered.total>0);assert(filtered.records.every(r=>r.values.manufacturer.includes(manufacturer)&&r.values.specification.includes(specification)));
 mark('真实API：管理员全部医院目录、testMCP本人目录、公开参考首末页及组合筛选；来源行绑定实际发布版本');
 if(supplier.permissions.includes('drugs:export')){
  const selection={source:'HUNAN',platformItemId:sourceFirst.values.platformItemId,catalogCategory:sourceFirst.values.catalogCategory,publishedRunId:sourceFirst.publishedRunId};
  const response=await fetch(backend+'/api/drug-catalog/export',{method:'POST',headers:{...headers,Authorization:'Bearer '+supplier.token,'Content-Type':'application/json'},body:JSON.stringify({selections:[selection]})});assert.equal(response.status,200);const bytes=Buffer.from(await response.arrayBuffer());assert.equal(bytes.subarray(0,2).toString(),'PK');fs.writeFileSync('output/d01/selected-source.xlsx',bytes);
  const stale=await api(backend,'/api/drug-catalog/export',supplier.token,'POST',{selections:[{...selection,publishedRunId:'stale-version'}]},headers);assert.equal(stale.status,409);assert.equal(stale.body.code,'SOURCE_RECORD_CHANGED');mark('真实导出：实际来源版本可导出Excel，旧版本整体409拒绝');
 }
 const denied=await api(backend,'/api/drug-sources/hunan/settings',supplier.token,'PUT',{enabled:true,intervalSeconds:3600},headers);assert.equal(denied.status,403);mark('普通供应商不能更改全局同步周期（403）');
 evidence.counts={supplierHospital:own.total,administratorHospital:all.total,publicSource:publicPage.total};evidence.sourceVersion=publicPage.sourcePublishedRunId;
 server=await preview({configFile:false,root:process.cwd(),build:{outDir:path.resolve('dist')},preview:{host:'127.0.0.1',port:18173,strictPort:true,proxy:{'/api':{target:backend,changeOrigin:true,headers}}}});
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--renderer-process-limit=1','--js-flags=--max-old-space-size=192']});
 async function visit(username,password,admin){
  const context=await browser.newContext({viewport:{width:1680,height:1100}});page=await context.newPage();page.on('pageerror',e=>evidence.pageErrors.push(e.message));
  await page.goto(origin);await page.getByPlaceholder('请输入用户名',{exact:true}).fill(username);await page.getByPlaceholder('请输入密码',{exact:true}).fill(password);await page.getByRole('button',{name:/登\s*录/}).click();await page.getByRole('button',{name:'药品目录',exact:true}).click();
  const section=page.getByRole('region',{name:'统一药品目录'});await expect(section.getByLabel('招采来源状态')).toBeVisible();await expect(section).toContainText(`已发布${publicPage.total}条`);await expect(section.getByLabel('医院',{exact:true})).toHaveCount(0);
  await section.getByRole('button',{name:'更多筛选',exact:true}).click();await section.getByLabel('数据来源',{exact:true}).selectOption('HOSPITAL');await section.getByRole('button',{name:'查询',exact:true}).click();await expect(section.getByText(`每页20条 · 共${admin?all.total:own.total}条`,{exact:true})).toBeVisible({timeout:20000});
  if(admin){await expect(section.getByText(/管理员目录：显示已授权接入医院/)).toBeVisible();for(const button of await section.getByRole('button',{name:'编辑',exact:true}).all())await expect(button).toBeDisabled();}
  await section.getByRole('button',{name:'详情',exact:true}).first().click();const detail=page.getByRole('dialog',{name:'药品详情'});await expect(detail.locator('dl')).toBeVisible();await expect(detail.getByRole('region',{name:'药品编码映射'})).toBeVisible();await expect(detail.getByRole('alert')).toHaveCount(0);await expect(detail.getByText('正在读取编码映射…')).toHaveCount(0);await page.keyboard.press('Escape');
  await section.getByLabel('数据来源',{exact:true}).selectOption('HUNAN');await section.getByRole('button',{name:'查询',exact:true}).click();await expect(section.getByText(`每页20条 · 共${publicPage.total}条`,{exact:true})).toBeVisible({timeout:20000});await section.getByRole('button',{name:'详情',exact:true}).first().click();await expect(page.getByRole('dialog').getByText('交易编码',{exact:true})).toBeVisible();await expect(page.getByRole('region',{name:'药品编码映射'})).toHaveCount(0);await page.keyboard.press('Escape');
  if(admin){await section.getByRole('button',{name:'同步设置',exact:true}).click();await expect(page.getByRole('dialog',{name:'招采目录同步设置'})).toBeVisible();await expect(page.getByLabel('同步周期（秒）')).toBeVisible();await page.keyboard.press('Escape');}
  await page.screenshot({path:`output/d01/catalog-${admin?'admin':'supplier'}.png`,fullPage:true});await page.setViewportSize({width:390,height:844});await expect(section).toBeVisible();await page.screenshot({path:`output/d01/catalog-${admin?'admin':'supplier'}-mobile.png`,fullPage:true});
  mark(`${admin?'管理员':'testMCP'}真实登录及页面：医院/湖南来源筛选、完整详情和医院编码映射、只读边界、来源状态、窄屏显示${admin?'及同步设置只读走查':''}`);
  await context.close();
 }
 await visit('testMCP',env.MCP_TEST_PASSWORD,false);await visit(env.APP_ADMIN_USERNAME||'root',env.APP_ADMIN_PASSWORD||'admin123',true);assert.equal(evidence.pageErrors.length,0);evidence.passed=true;
}catch(error){evidence.passed=false;evidence.error=error.message;process.exitCode=1;if(page&&!page.isClosed())await page.screenshot({path:'output/d01/browser-failure.png',fullPage:true});}
finally{if(browser)await browser.close();if(server){server.httpServer.closeAllConnections();await new Promise(r=>server.httpServer.close(r));}evidence.finishedAt=new Date().toISOString();fs.writeFileSync('output/d01/browser-evidence.json',JSON.stringify(evidence,null,2));console.log(JSON.stringify(evidence,null,2));}
