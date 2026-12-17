import fs from 'node:fs';import {spawnSync} from 'node:child_process';import {chromium} from '@playwright/test';
const v=Object.fromEntries(fs.readFileSync('.env','utf8').split(/\r?\n/).filter(x=>/^[A-Z_]+=/.test(x)).map(x=>[x.slice(0,x.indexOf('=')),x.slice(x.indexOf('=')+1).trim()]));
const browser=await chromium.launch({headless:true,channel:'msedge'});const checks=[],exports=[];let writes=0;function check(x,m){if(!x)throw Error(m);checks.push(m);console.log('PASS: '+m);}
try{
 const context=await browser.newContext({viewport:{width:1440,height:1100}});context.setDefaultTimeout(20000);const loginResponse=await context.request.post('http://127.0.0.1:17173/api/auth/login',{data:{username:'testMCP',password:v.MCP_TEST_PASSWORD}});const login=await loginResponse.json();check(loginResponse.ok()&&login.data.permissions.includes('drugs:export'),'testMCP has explicit browser export permission');const {token,...user}=login.data;await context.addInitScript(user=>sessionStorage.setItem('spd_auth_user',JSON.stringify(user)),user);
 const page=await context.newPage();page.on('request',r=>{if(r.url().includes('/drugs/export'))exports.push(r.url());if(r.url().includes('/spd-instances/')&&!['GET','HEAD','OPTIONS'].includes(r.method()))writes++;});
 await page.goto('http://127.0.0.1:17173');await page.getByRole('button',{name:'药品目录',exact:true}).click();await page.getByRole('combobox').first().selectOption('spd-z-local-drugs');await page.getByRole('button',{name:'导出授权目录',exact:true}).waitFor();
 async function exportAndCheck(name,filters){const response=await context.request.get('http://127.0.0.1:17173/api/spd-instances/spd-z-local-drugs/drugs?'+new URLSearchParams({...filters,current:'1',pageSize:'100'}),{headers:{Authorization:`Bearer ${token}`}});const listing=await response.json();if(!response.ok())throw Error('Source query failed');const event=page.waitForEvent('download');await page.getByRole('button',{name:'导出授权目录',exact:true}).click();const download=await event;check(download.suggestedFilename()==='授权药品目录.xlsx','safe Chinese export filename: '+name);const file='output/drug-export-browser-'+name+'.xlsx',expected='output/drug-export-browser-'+name+'-expected.json';await download.saveAs(file);fs.writeFileSync(expected,JSON.stringify(listing.data.records));const result=spawnSync('C:/Users/Admin/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe',['tests/integration/check_drug_export.py',file,expected],{encoding:'utf8',env:{...process.env,PYTHONIOENCODING:'utf-8'}});check(result.status===0,'browser workbook equals real authorized query: '+name);}
 await page.getByLabel('药品名称',{exact:true}).fill('testMCP-no-unsubmitted-search');await exportAndCheck('applied-query',{});check(new URL(exports.at(-1)).searchParams.get('keyword')==='','unsubmitted search text does not change applied export query');
 await page.getByRole('button',{name:'查询',exact:true}).click();await page.getByText('共 0 条',{exact:true}).waitFor();await exportAndCheck('empty',{keyword:'testMCP-no-unsubmitted-search'});
 await page.getByRole('button',{name:'重置筛选',exact:true}).click();await page.getByLabel('筛选产品类别',{exact:true}).selectOption('MCP_TEST_ONLY');await page.getByLabel('筛选剂型',{exact:true}).selectOption('联调测试剂型');await page.getByText('共 1 条',{exact:true}).waitFor();await exportAndCheck('filtered',{productCategory:'MCP_TEST_ONLY',dosageForm:'联调测试剂型'});check(writes===0&&exports.length===3,'three browser exports issue only reads and no duplicate download requests');await page.screenshot({path:'output/drug-export-browser-review.png',fullPage:true,animations:'disabled'});
 if (process.argv.includes('--scope-refresh')) {
   const exportPath = '**/drugs/export?*';
   let intercepted;
   const started = new Promise(resolve => { intercepted = resolve; });
   let release;
   const delayed = new Promise(resolve => { release = resolve; });
   await page.route(exportPath, async route => {
     intercepted();
     await delayed;
     await route.abort();
   }, { times: 1 });
   const failed = page.waitForEvent('requestfailed', request => request.url().includes('/drugs/export'));
   await page.getByRole('button', { name: '导出授权目录', exact: true }).click();
   try {
     await started;
     await page.getByRole('button', { name: '重置筛选' }).click();
     const aborted = await failed;
     check(/abort/i.test(aborted.failure()?.errorText ?? ''), 'changing applied filters cancels the old workbook request');
   } finally {
     release();
   }
   await exportAndCheck('reset-after-cancel', {});
   check(new URL(exports.at(-1)).searchParams.get('productCategory') === '', 'new export uses the reset filter scope');

   const capabilityPath = '**/drug-capabilities';
   await page.route(capabilityPath, route => route.fulfill({
     status: 403, json: { code: 'TEST_ACCESS_REVOKED', message: '测试注入：医院药品访问权限已撤销' },
   }));
   const refresh = page.getByRole('button', { name: '刷新可用功能' });
   await refresh.click();
   await page.getByText('当前账号没有该医院的药品访问权限。', { exact: true }).waitFor();
   check(await page.getByRole('table').count() === 0 && await page.getByRole('button', { name: '导出授权目录', exact: true }).count() === 0,
     'definitive hospital denial hides catalog and export');
   await page.unroute(capabilityPath);
   await refresh.click();
   await page.getByRole('table').waitFor();
   await page.getByRole('button', { name: '导出授权目录', exact: true }).waitFor();
   check(writes === 0, 'live catalog and export recover after permission recheck with no business writes');
 }
}finally{fs.writeFileSync('output/drug-export-browser-evidence.json',JSON.stringify({checks,exportCount:exports.length,businessWriteCount:writes},null,2));await browser.close();}
