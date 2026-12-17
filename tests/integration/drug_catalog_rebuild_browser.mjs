import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {preview as startPreview} from 'vite';import {chromium,expect} from '@playwright/test';
const v=Object.fromEntries(fs.readFileSync('.env','utf8').split(/\r?\n/).filter(l=>/^[A-Z_]+=/.test(l)).map(l=>[l.slice(0,l.indexOf('=')),l.slice(l.indexOf('=')+1).trim()]));
const live=JSON.parse(fs.readFileSync('output/drug-catalog-rebuild-live-20261123.json','utf8'));assert(live.passed);
const instance=live.instance,origin='http://127.0.0.1:18173';const e={startedAt:new Date().toISOString(),checks:[],pageErrors:[]};
let preview,browser;async function login(context,username,password){const r=await context.request.post(origin+'/api/auth/login',{data:{username,password}});assert(r.ok());const{token,...user}=(await r.json()).data;assert(token);await context.addInitScript(value=>sessionStorage.setItem('spd_auth_user',JSON.stringify(value)),user);const p=await context.newPage();p.on('pageerror',error=>e.pageErrors.push(error.message));await p.goto(origin);return p;}
try{
 preview=await startPreview({configFile:false,root:process.cwd(),build:{outDir:path.resolve('output/drug-catalog-ui-dist')},preview:{host:'127.0.0.1',port:18173,strictPort:true,proxy:{'/api':{target:'http://127.0.0.1:18081',changeOrigin:true,headers:{'X-API-KEY':v.APP_API_KEY}}}}});
 browser=await chromium.launch({channel:'msedge',headless:true,args:['--renderer-process-limit=2','--js-flags=--max-old-space-size=256']});
 const ctx=await browser.newContext({viewport:{width:1600,height:1100}});const p=await login(ctx,'testMCP',v.MCP_TEST_PASSWORD);
 await p.getByRole('button',{name:'药品目录',exact:true}).click();await p.getByRole('combobox',{name:'医院',exact:true}).selectOption(instance);
 assert.equal(await p.getByText('院方药品采购单',{exact:true}).count(),0);assert.equal(await p.getByText('资料提交与本人记录',{exact:true}).count(),0);assert.equal(await p.getByText('药品接入配置与用户绑定',{exact:true}).count(),0);
 await p.getByRole('textbox',{name:'药品名称',exact:true}).fill(live.marker);await p.getByRole('button',{name:'查询',exact:true}).click();
 await p.getByRole('button',{name:'详情',exact:true}).click();const detail=p.getByRole('dialog',{name:'药品详情',exact:true});
 await expect(detail.getByText('完整药品字段',{exact:true})).toBeVisible();await expect(detail.getByText('仅供联调测试修正后生产地址',{exact:true})).toBeVisible();await expect(detail.getByText('MCP_MANUAL',{exact:true})).toBeVisible();
 await p.screenshot({path:'output/drug-catalog-full-fields-20261123.png',fullPage:true});await p.keyboard.press('Escape');e.checks.push('药品目录未混入采购/本人资料/接入管理，详情显示完整字段和已审批修正内容');
 await p.getByRole('button',{name:'新增非医保药品',exact:true}).click();const create=p.getByRole('dialog',{name:'新增非医保药品',exact:true});
 await expect(create.getByLabel('采购价 *',{exact:true})).toHaveValue('');await create.getByText('更多药品目录字段',{exact:true}).click();await expect(create.getByRole('textbox',{name:'生产地址',exact:true})).toBeVisible();
 await expect(create.getByText('定时同步与审批结果回查',{exact:true})).toBeVisible();assert.equal(await create.getByText('本人提交记录',{exact:true}).count(),0);await p.keyboard.press('Escape');e.checks.push('新增非医保弹窗价格初始为空，提供完整附加字段和定时入口，不混入本人记录');
 await p.getByRole('button',{name:'湖南招采来源目录',exact:true}).click();await expect(p.getByText('共 31946 条',{exact:true})).toBeVisible();await expect(p.getByRole('table')).toContainText('交易编码');await p.screenshot({path:'output/drug-catalog-hunan-31946-20261123.png',fullPage:true});e.checks.push('官网31,946条真实来源数据可查询，字段完整且与维护目录分开');
 await p.getByRole('button',{name:'药品资料申报',exact:true}).click();await p.getByRole('combobox',{name:'医院',exact:true}).selectOption(instance);await expect(p.getByText('资料提交与本人记录',{exact:true})).toBeVisible();e.checks.push('原资料与对接记录已迁到独立药品资料申报菜单');
 const ac=await browser.newContext({viewport:{width:1600,height:1100}});const admin=await login(ac,v.APP_ADMIN_USERNAME,v.APP_ADMIN_PASSWORD);
 await admin.getByRole('button',{name:'供应商管理',exact:true}).click();const row=admin.getByRole('row').filter({has:admin.getByRole('cell',{name:'testMCP',exact:true})});await row.getByRole('button',{name:'维护医院药品目录',exact:true}).click();const hospitals=admin.getByRole('dialog',{name:'testMCP的医院药品目录',exact:true});await expect(hospitals.getByRole('button',{name:'SPD-Z本机联调医院',exact:true})).toBeVisible();await hospitals.getByRole('button',{name:'SPD-Z本机联调医院',exact:true}).click();await expect(hospitals.getByText(/合作医院关系本身不代表药品授权/)).toBeVisible();await admin.screenshot({path:'output/drug-catalog-supplier-hospitals-20261123.png',fullPage:true});e.checks.push('供应商行内入口展示真实合作医院，管理员没有冒用供应商读取目录');
 assert.equal(e.pageErrors.length,0);e.passed=true;
}catch(error){e.passed=false;e.error=error.message;throw error;}
finally{await browser?.close();if(preview){preview.httpServer.closeAllConnections();await new Promise(r=>preview.httpServer.close(r));e.previewStopped=true;}e.finishedAt=new Date().toISOString();fs.writeFileSync('output/drug-catalog-rebuild-browser-20261123.json',JSON.stringify(e,null,2));}
console.log(JSON.stringify(e,null,2));
