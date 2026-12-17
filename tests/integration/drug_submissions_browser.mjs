import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { chromium } from '@playwright/test';
const values=Object.fromEntries(fs.readFileSync(new URL('../../.env',import.meta.url),'utf8').split(/\r?\n/)
  .filter(line=>/^[A-Z_]+=/.test(line)).map(line=>[line.slice(0,line.indexOf('=')),line.slice(line.indexOf('=')+1).trim()]));
const browser=await chromium.launch({headless:true,channel:'msedge'});
try {
  const context=await browser.newContext({viewport:{width:1440,height:1000}});context.setDefaultTimeout(20000);
  const loginResponse=await context.request.post('http://127.0.0.1:17173/api/auth/login',{data:{username:'testMCP',password:values.MCP_TEST_PASSWORD}});
  const login=await loginResponse.json();if(!loginResponse.ok()||!login.data.permissions.includes('drugs:submit'))throw new Error('Submission test permission unavailable');
  const {token:ignored,...user}=login.data;await context.addInitScript(user=>sessionStorage.setItem('spd_auth_user',JSON.stringify(user)),user);
  const page=await context.newPage();let posts=0;
  page.on('request',request=>{if(request.method()==='POST'&&request.url().endsWith('/drug-submissions'))posts++;});
  async function openForm(){
    await page.getByRole('button',{name:'药品目录',exact:true}).click();
    await page.getByRole('combobox').first().selectOption('spd-z-local-drugs');
    await page.getByText('资料提交与本人记录',{exact:true}).click();
  }
  await page.goto('http://127.0.0.1:17173');await openForm();
  const name=`testMCP-页面提交-${randomUUID().slice(0,8)}-非临床`;
  await page.getByLabel('通用名 *',{exact:true}).fill(name);
  await page.getByLabel('规格 *',{exact:true}).fill('TEST-ONLY-UI');
  await page.getByLabel('生产企业 *',{exact:true}).fill('testMCP页面测试非真实药厂');
  await page.getByLabel('采购价 *',{exact:true}).fill('1');
  await page.getByLabel('提交产品类别',{exact:true}).selectOption('CHEMICAL');
  const submitted=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith('/drug-submissions'));
  await page.getByRole('button',{name:'提交资料',exact:true}).click();
  const response=await submitted;const body=await response.json();if(!response.ok())throw new Error(`Submission failed: ${body.message}`);
  const key=body.data.submissionKey;
  await page.getByText(`提交号：${key}`,{exact:true}).first().waitFor();
  await page.getByText(name,{exact:true}).waitFor();
  if(!await page.getByLabel('通用名 *',{exact:true}).isDisabled())throw new Error('Accepted form was not locked');
  await page.screenshot({path:'output/drug-submission-browser-review.png',fullPage:true,animations:'disabled'});
  await page.reload();await openForm();
  await page.getByText(`原提交号：${key}`,{exact:true}).waitFor();
  if(posts!==1)throw new Error('Reload automatically submitted again');
  await page.getByRole('button',{name:'按原提交号核实结果',exact:true}).click();
  await page.getByText(`提交号：${key}`,{exact:true}).first().waitFor();
  if(posts!==1)throw new Error('Lookup issued a second submission');
  fs.writeFileSync('output/drug-submission-browser-evidence.json',JSON.stringify({key,id:body.data.id,pendingId:body.data.pendingId,genericName:name,postCount:posts},null,2));
  console.log('PASS: real browser submission, pending receipt, history, locked draft, reload persistence and original-key lookup; exactly one POST.');
}finally{await browser.close();}
