import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {preview as startPreview} from 'vite';
import {chromium,expect} from '@playwright/test';

const env=Object.fromEntries(fs.readFileSync('.env','utf8').split(/\r?\n/).filter(l=>/^[A-Z_]+=/.test(l)).map(l=>[l.slice(0,l.indexOf('=')),l.slice(l.indexOf('=')+1).trim().replace(/^["']|["']$/g,'')]));
const origin='http://127.0.0.1:18173',backend='http://127.0.0.1:18081';
const evidence={startedAt:new Date().toISOString(),checks:[],pageErrors:[]};let preview,browser;
try{
 for(let i=0;i<30;i++){
  try{if((await fetch(backend+'/actuator/health')).ok)break;}catch{}
  if(i===29)throw new Error('临时MCP未就绪');await new Promise(r=>setTimeout(r,1000));
 }
 preview=await startPreview({configFile:false,root:process.cwd(),build:{outDir:path.resolve('output/drug-edit-export-ui-dist')},preview:{host:'127.0.0.1',port:18173,strictPort:true,proxy:{'/api':{target:backend,changeOrigin:true,headers:{'X-API-KEY':env.APP_API_KEY}}}}});
 browser=await chromium.launch({channel:'msedge',headless:true,args:['--renderer-process-limit=1','--js-flags=--max-old-space-size=192']});
 const context=await browser.newContext({viewport:{width:1600,height:1050}});
 const login=await context.request.post(origin+'/api/auth/login',{data:{username:'testMCP',password:env.MCP_TEST_PASSWORD}});assert(login.ok());
 const {token,...user}=(await login.json()).data;await context.addInitScript(value=>sessionStorage.setItem('spd_auth_user',JSON.stringify(value)),user);
 async function request(query,status=200){const r=await context.request.get(origin+'/api/drug-catalog?'+new URLSearchParams(query),{headers:{Authorization:'Bearer '+token}});const body=await r.json();assert.equal(r.status(),status,body.message);return body;}
 const raw=fs.readFileSync('output/hunan-catalog-20261123/rows.jsonl','utf8').trim().split(/\r?\n/).map(JSON.parse);
 const sample=raw.find(r=>r.insuranceCode&&r.manufacturer&&r.approvalNo&&r.dosageForm&&r.specification);assert(sample);
 const filters={manufacturer:sample.manufacturer,approvalNo:sample.approvalNo,insuranceCode:sample.insuranceCode,dosageForm:sample.dosageForm,specification:sample.specification};
 const expected=raw.filter(row=>Object.entries(filters).every(([key,value])=>row[key]?.includes(value)));
 const found=(await request({origin:'HUNAN',...filters})).data;assert.equal(found.total,expected.length);assert(found.total>0);
 assert.deepEqual(found.records.map(r=>r.values.platformItemId).sort(),expected.map(r=>r.platformItemId).sort());
 assert.equal((await request({origin:'HUNAN',...filters,manufacturer:'TEST-NO-SUCH-MANUFACTURER-20261123'})).data.total,0);
 assert.equal((await request({origin:'HUNAN',state:'ENABLED'})).data.total,0);
 assert.equal((await request({origin:'ALL',state:'REFERENCE'})).data.total,31946);
 await request({origin:'HUNAN',state:'INVALID'},400);await request({origin:'HUNAN',manufacturer:'x'.repeat(101)},400);
 evidence.sampleCode=sample.platformItemId;evidence.matched=found.total;evidence.checks.push('真实31,946条来源组合筛选、无匹配、状态边界、非法条件400及总数校验通过');

 const page=await context.newPage();page.on('pageerror',e=>evidence.pageErrors.push(e.message));await page.goto(origin);await page.getByRole('button',{name:'药品目录',exact:true}).click();
 const section=page.getByRole('region',{name:'统一药品目录'});
 await expect(section.getByText(/每页20条 · 共31955条/)).toBeVisible();
 for(const label of ['生产厂家','批准文号','医保编码'])await expect(section.getByRole('textbox',{name:label,exact:true})).toBeVisible();
 assert.equal(await section.getByRole('textbox',{name:'剂型',exact:true}).count(),0);
 await section.getByRole('button',{name:'更多筛选',exact:true}).click();
 await section.getByLabel('数据来源',{exact:true}).selectOption('HUNAN');
 for(const [key,label] of Object.entries({manufacturer:'生产厂家',approvalNo:'批准文号',insuranceCode:'医保编码',dosageForm:'剂型',specification:'规格'}))await section.getByRole('textbox',{name:label,exact:true}).fill(filters[key]);
 await section.getByLabel('目录状态',{exact:true}).selectOption('REFERENCE');
 await section.getByRole('button',{name:'查询',exact:true}).click();
 await expect(section.getByText(`每页20条 · 共${expected.length}条`,{exact:true})).toBeVisible();
 await expect(section.getByRole('table')).toContainText(sample.platformItemId);
 await page.screenshot({path:'output/drug-edit-export-20261123.png',fullPage:true});
 await section.getByRole('button',{name:/收起筛选/}).click();await expect(section.getByRole('table')).toContainText(sample.platformItemId);
 evidence.checks.push('四项常用条件与四项展开条件布局、真实组合查询及收起后保留已应用条件通过');
 await section.getByRole('button',{name:'重置',exact:true}).click();await expect(section.getByText('每页20条 · 共31955条',{exact:true})).toBeVisible();
 for(const label of ['生产厂家','批准文号','医保编码'])await expect(section.getByRole('textbox',{name:label,exact:true})).toHaveValue('');
 await section.getByRole('button',{name:'更多筛选',exact:true}).click();await expect(section.getByLabel('数据来源',{exact:true})).toHaveValue('ALL');await expect(section.getByLabel('目录状态',{exact:true})).toHaveValue('ALL');
 assert.equal(await section.getByRole('combobox',{name:'医院',exact:true}).count(),0);
 evidence.checks.push('一键重置所有条件恢复统一目录，主页面仍无医院选择');
 await section.getByLabel('数据来源',{exact:true}).selectOption('HUNAN');await section.getByRole('button',{name:'查询',exact:true}).click();await expect(section.getByText('每页20条 · 共31946条',{exact:true})).toBeVisible();
 const choices=section.getByRole('checkbox',{name:/^选择药品 /});await choices.nth(0).check();await choices.nth(1).check();await expect(section.getByRole('button',{name:'批量导出（2）',exact:true})).toBeEnabled();
 await section.getByRole('button',{name:'下一页',exact:true}).click();await expect(section.getByText('第2页 / 共1598页',{exact:true})).toBeVisible();await choices.nth(0).check();
 const downloadPromise=page.waitForEvent('download');await section.getByRole('button',{name:'批量导出（3）',exact:true}).click();const download=await downloadPromise;assert(download.suggestedFilename().endsWith('.xlsx'));await download.saveAs('output/drug-edit-export-selected-20261123.xlsx');await expect(section.getByRole('button',{name:'批量导出（0）',exact:true})).toBeVisible();
 for(const edit of await section.getByRole('button',{name:'编辑',exact:true}).all())await expect(edit).toBeDisabled();
 await page.screenshot({path:'output/drug-edit-export-20261123.png',fullPage:true});evidence.checks.push('真实浏览器跨页勾选3条、Excel下载、导出后清空选择、官网来源编辑禁用通过');
 assert.equal(evidence.pageErrors.length,0);evidence.passed=true;
}catch(error){evidence.passed=false;evidence.error=error.message;throw error;}
finally{await browser?.close();if(preview){preview.httpServer.closeAllConnections();await new Promise(r=>preview.httpServer.close(r));evidence.previewStopped=true;}evidence.finishedAt=new Date().toISOString();fs.writeFileSync('output/drug-edit-export-browser-20261123.json',JSON.stringify(evidence,null,2));}
console.log(JSON.stringify(evidence,null,2));
