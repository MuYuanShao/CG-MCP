import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {preview as startPreview} from 'vite';
import {chromium,expect} from '@playwright/test';

const env=Object.fromEntries(fs.readFileSync('.env','utf8').split(/\r?\n/).filter(l=>/^[A-Z_]+=/.test(l)).map(l=>[l.slice(0,l.indexOf('=')),l.slice(l.indexOf('=')+1).trim().replace(/^["']|["']$/g,'')]));
const origin='http://127.0.0.1:18173',backend='http://127.0.0.1:18081';
const evidence={startedAt:new Date().toISOString(),checks:[],pageErrors:[]};
let preview,browser;
try{
 for(let i=0;i<30;i++){
  try{if((await fetch(backend+'/actuator/health')).ok)break;}catch{}
  if(i===29)throw new Error('临时MCP后端未就绪');
  await new Promise(r=>setTimeout(r,1000));
 }
 preview=await startPreview({configFile:false,root:process.cwd(),build:{outDir:path.resolve('output/unified-drug-catalog-ui-dist')},preview:{host:'127.0.0.1',port:18173,strictPort:true,proxy:{'/api':{target:backend,changeOrigin:true,headers:{'X-API-KEY':env.APP_API_KEY}}}}});
 browser=await chromium.launch({channel:'msedge',headless:true,args:['--renderer-process-limit=1','--js-flags=--max-old-space-size=192']});
 const ctx=await browser.newContext({viewport:{width:1600,height:1050}});
 const login=await ctx.request.post(origin+'/api/auth/login',{data:{username:'testMCP',password:env.MCP_TEST_PASSWORD}});
 assert(login.ok(),'测试账号登录失败');const {token,...user}=(await login.json()).data;assert(token);
 await ctx.addInitScript(value=>sessionStorage.setItem('spd_auth_user',JSON.stringify(value)),user);
 async function read(url){const r=await ctx.request.get(origin+'/api'+url,{headers:{Authorization:'Bearer '+token}});const body=await r.json();assert(r.ok(),JSON.stringify({status:r.status(),message:body.message}));assert.equal(body.code,'SUCCESS');return body.data;}
 const first=await read('/drug-catalog'),hospital=await read('/drug-catalog?origin=HOSPITAL'),source=await read('/drug-catalog?origin=HUNAN');
 assert.equal(source.total,31946);assert(hospital.total>0);assert.equal(first.total,hospital.total+source.total);assert.equal(first.records.length,20);
 assert(first.records.some(r=>r.source==='HOSPITAL'));assert(first.records.some(r=>r.source==='HUNAN'));
 const second=await read('/drug-catalog?page=1');
 const sourceKeys=[...first.records,...second.records].filter(r=>r.source==='HUNAN').slice(0,20).map(r=>r.key);
 assert.deepEqual(sourceKeys,source.records.map(r=>r.key));
 assert.equal(new Set([...first.records,...second.records].map(r=>r.key)).size,first.records.length+second.records.length);
 const lastPage=Math.floor((first.total-1)/20),last=await read('/drug-catalog?page='+lastPage);
 assert.equal(last.records.length,first.total-lastPage*20);
 const code=source.records[0].values.platformItemId;
 const searched=await read('/drug-catalog?keyword='+encodeURIComponent(code));assert(searched.records.some(r=>r.values.platformItemId===code));
 evidence.counts={total:first.total,hospital:hospital.total,hunan:source.total,lastPage:lastPage+1,lastRows:last.records.length};
 evidence.checks.push('真实库双来源总数一致，跨来源分页无重复，首末页及平台编码搜索通过');

 const p=await ctx.newPage();p.on('pageerror',e=>evidence.pageErrors.push(e.message));await p.goto(origin);
 await p.getByRole('button',{name:'药品目录',exact:true}).click();
 await expect(p.getByText(`每页20条 · 共${first.total}条`,{exact:true})).toBeVisible();
 const section=p.getByRole('region',{name:'统一药品目录'}),table=section.getByRole('table');
 await expect(table.getByRole('row')).toHaveCount(21);
 assert.equal(await section.getByRole('combobox',{name:'医院',exact:true}).count(),0);
 assert.equal(await section.getByRole('columnheader',{name:'医院',exact:true}).count(),0);
 assert.equal(await section.getByText('院方药品采购单',{exact:true}).count(),0);
 await expect(table).toContainText('湖南招采');await expect(table).toContainText('医院维护');
 await p.screenshot({path:'output/unified-drug-catalog-20261123.png',fullPage:true});
 evidence.checks.push('主目录采用查询区、操作栏、表格与分页布局，两种来源同表且没有医院选择或采购内容');

 const hospitalRow=first.records.find(r=>r.source==='HOSPITAL');
 await table.getByRole('row').filter({hasText:hospitalRow.values.hospitalDrugCode}).getByRole('button',{name:'详情',exact:true}).click();
 const detail=p.getByRole('dialog',{name:'药品详情'});await expect(detail.locator('dt')).toHaveCount(Object.keys((await read(`/spd-instances/${encodeURIComponent(hospitalRow.instanceId)}/drugs/${hospitalRow.drugId}`))).length);
 await p.keyboard.press('Escape');
 await section.getByRole('combobox',{name:'数据来源'}).selectOption('HUNAN');
 await expect(p.getByText('每页20条 · 共31946条',{exact:true})).toBeVisible();
 await table.getByRole('button',{name:'详情',exact:true}).first().click();
 await expect(p.getByRole('dialog',{name:'药品详情'}).getByText('交易编码',{exact:true})).toBeVisible();await p.keyboard.press('Escape');
 evidence.checks.push('来源筛选及两种详情可用，医院详情通过原授权接口实时回查全部字段');

 await section.getByRole('button',{name:'新增非医保药品'}).click();
 const create=p.getByRole('dialog',{name:'新增非医保药品'});
 await expect(create.getByRole('combobox',{name:'提交审批至'})).toBeVisible();
 await expect(create.getByLabel('采购价 *',{exact:true})).toHaveValue('');
 await p.keyboard.press('Escape');
 evidence.checks.push('新增非医保药品保留审批接收单位与采购价空值必填，不做未经审批的全院投递');
 assert.equal(evidence.pageErrors.length,0);evidence.passed=true;
}catch(error){evidence.passed=false;evidence.error=error.message;throw error;}
finally{
 await browser?.close();
 if(preview){preview.httpServer.closeAllConnections();await new Promise(r=>preview.httpServer.close(r));evidence.previewStopped=true;}
 evidence.finishedAt=new Date().toISOString();fs.writeFileSync('output/unified-drug-catalog-browser-20261123.json',JSON.stringify(evidence,null,2));
}
console.log(JSON.stringify(evidence,null,2));
