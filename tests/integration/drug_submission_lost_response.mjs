import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { chromium } from '@playwright/test';
const values=Object.fromEntries(fs.readFileSync(new URL('../../.env',import.meta.url),'utf8').split(/\r?\n/).filter(line=>/^[A-Z_]+=/.test(line)).map(line=>[line.slice(0,line.indexOf('=')),line.slice(line.indexOf('=')+1).trim()]));
const browser=await chromium.launch({headless:true,channel:'msedge'});
try {
  const context=await browser.newContext({viewport:{width:1440,height:1000}});context.setDefaultTimeout(20000);
  const response=await context.request.post('http://127.0.0.1:17173/api/auth/login',{data:{username:'testMCP',password:values.MCP_TEST_PASSWORD}});
  const login=await response.json();if(!response.ok())throw new Error('Test login failed');
  const {token:ignored,...user}=login.data;await context.addInitScript(user=>sessionStorage.setItem('spd_auth_user',JSON.stringify(user)),user);
  const page=await context.newPage();let posts=0,committed;
  await page.route('**/api/spd-instances/spd-z-local-drugs/drug-submissions',async route=>{
    if(route.request().method()!=='POST'){await route.continue();return;}
    posts++;const upstream=await route.fetch();const envelope=await upstream.json();
    if(!upstream.ok()||!envelope.data?.accepted){await route.fulfill({response:upstream});return;}
    committed=envelope.data;
    // 上游已经真实受理，仅向本测试浏览器丢弃响应，不影响其他用户网络。
    await route.abort('failed');
  });
  await page.goto('http://127.0.0.1:17173');await page.getByRole('button',{name:'药品目录',exact:true}).click();
  await page.getByRole('combobox').first().selectOption('spd-z-local-drugs');await page.getByText('资料提交与本人记录',{exact:true}).click();
  await page.getByLabel('通用名 *',{exact:true}).fill(`testMCP-响应丢失-${randomUUID().slice(0,8)}-非临床`);
  await page.getByLabel('规格 *',{exact:true}).fill('TEST-LOST-RESPONSE');await page.getByLabel('生产企业 *',{exact:true}).fill('testMCP非真实药厂');
  await page.getByLabel('采购价 *',{exact:true}).fill('1');await page.getByLabel('提交产品类别',{exact:true}).selectOption('CHEMICAL');
  await page.getByRole('button',{name:'提交资料',exact:true}).click();
  await page.getByText('提交结果待核实，请按原提交号查询，勿新建重复资料。',{exact:true}).waitFor();
  if(!committed||posts!==1)throw new Error('Lost-response test did not commit exactly once');
  if(await page.getByRole('button',{name:'开始另一份资料',exact:true}).count())throw new Error('Unknown result allowed a new submission');
  if(!await page.getByLabel('通用名 *',{exact:true}).isDisabled())throw new Error('Unknown draft not locked');
  await page.getByRole('button',{name:'按原提交号核实结果',exact:true}).click();
  await page.getByText(`提交号：${committed.submissionKey}`,{exact:true}).first().waitFor();
  await page.getByRole('button',{name:'开始另一份资料',exact:true}).waitFor();
  if(posts!==1)throw new Error('Lookup repeated the write');
  await page.screenshot({path:'output/drug-lost-response-review.png',fullPage:true,animations:'disabled'});
  fs.writeFileSync('output/drug-lost-response-evidence.json',JSON.stringify({id:committed.id,pendingId:committed.pendingId,key:committed.submissionKey,postCount:posts},null,2));
  console.log('PASS: actual SPD commit followed by browser response loss; original-key lookup recovered receipt with exactly one POST.');
}finally{await browser.close();}
