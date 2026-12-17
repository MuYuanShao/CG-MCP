import fs from 'node:fs';
import assert from 'node:assert/strict';
import {chromium,expect} from '@playwright/test';
import {env} from './master_live_support.mjs';

// 真实登录及导航；D04新增读取接口用明确隔离样本，不对共享业务库提交或审批。
const id='102140196706844728',instance='d04-read-fixture';
const metadata=JSON.parse(fs.readFileSync('output/d04/contract-metadata.json','utf8'));
metadata.dictionaries={INSURANCE_CATEGORY:['非医保']};
metadata.draftProductCategoryOptions=[{code:'D04_ACTIVE_UNUSED',label:'D04启用未供货类别'}];
metadata.productCategoryOptions=[{code:'D04_OLD',label:'D04历史停用类别',enabled:false}];
const values=Object.fromEntries(metadata.catalogFields.map(f=>[f.name,null]));
Object.assign(values,{id,hospitalDrugCode:'D04-TEST-ONLY',genericName:'D04无效联调页面样本',specification:'D04-10mg',manufacturer:'D04测试企业',purchasePrice:'10.01',listingPricePrep:'0.1000',referencePreparation:false,shortageDrugFlag:null,splitPolicy:'MANUAL',productCategory:'D04_OLD',vbp:false,nationalNegotiated:false,temporary:false,innovative:false,insuranceMark:'UNKNOWN'});
const evidence={date:'2026-11-26',readFixtures:true,checks:[],pageErrors:[],businessWrites:[],exactIdRequests:[],passed:false};
let browser,page,denied=false;
try{
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--renderer-process-limit=1','--js-flags=--max-old-space-size=192']});
 const context=await browser.newContext({viewport:{width:1550,height:1050}});page=await context.newPage();page.on('pageerror',e=>evidence.pageErrors.push(e.message));
 page.on('request',request=>{const path=new URL(request.url()).pathname;if(path.includes(instance))evidence.exactIdRequests.push(path);if((path.includes('/drug-submissions')||path.includes('/code-mappings'))&&!['GET','HEAD','OPTIONS'].includes(request.method()))evidence.businessWrites.push(path);});
 await page.route('**/api/drug-catalog?**',route=>route.fulfill({json:{code:'SUCCESS',data:{records:[{key:instance+':'+id,source:'HOSPITAL',instanceId:instance,drugId:id,values}],hospitalScope:'SUPPLIER',total:1,hospitalRecords:1,hunanRecords:0,page:0,pageSize:20}}}));
 await page.route('**/api/spd-instances/drug-authorized',route=>route.fulfill({json:{code:'SUCCESS',data:[{id:instance,name:'D04明确隔离页面样本'}]}}));
 await page.route('**/api/spd-instances/'+instance+'/**',route=>{
  const url=new URL(route.request().url());let data;
  if(url.pathname.endsWith('/drug-capabilities'))data={read:true,submit:true,export:true,contractUpload:false};
  else if(url.pathname.endsWith('/edits/'+id))data={expectedHash:'a'.repeat(64),values,pending:false,metadata};
  else if(url.pathname.endsWith('/code-mappings/history')){
   if(denied)return route.fulfill({status:403,json:{code:'DENIED',message:'D04撤权读取样本'}});
   const page=Number(url.searchParams.get('page'));data={content:[{id:page+1,mappingId:10,drugId:id,insuranceCode:'00000001',version:page+1,nonInsurance:false,status:'ACTIVE',operatorId:'D04-TEST-OPERATOR'}],totalElements:21,page,size:20};
  }else if(url.pathname.endsWith('/code-mappings'))data=[{id:10,drugId:id,insuranceCode:'00000001',version:2,nonInsurance:false,status:'ACTIVE',changeReason:'D04当前映射样本'}];
  else if(url.pathname.endsWith('/drugs/'+id))data=values;
  else return route.fulfill({status:404,json:{code:'NOT_FOUND',message:'无D04读取样本'}});
  return route.fulfill({json:{code:'SUCCESS',data}});
 });
 await page.goto('http://localhost:17173/');await page.getByPlaceholder('请输入用户名',{exact:true}).fill('testMCP');await page.getByPlaceholder('请输入密码',{exact:true}).fill(env.MCP_TEST_PASSWORD);await page.getByRole('button',{name:/登\s*录/}).click();await page.getByRole('button',{name:'药品目录',exact:true}).click();await expect(page.getByText('D04-TEST-ONLY',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'详情',exact:true}).click();let detail=page.getByRole('dialog',{name:'药品详情',exact:true});await expect(detail.getByText('D04当前映射样本',{exact:true})).toBeVisible();await expect(detail.getByText('0.1000',{exact:true})).toBeVisible();
 await detail.getByRole('button',{name:'查看编码历史',exact:true}).click();await expect(detail.getByText('D04-TEST-OPERATOR',{exact:true})).toBeVisible();await detail.getByRole('button',{name:'下一页编码历史'}).click();await expect(detail.getByText('历史共 21 条，第 2 页')).toBeVisible();await expect(detail.getByRole('button',{name:'下一页编码历史'})).toBeDisabled();await page.screenshot({path:'output/d04/browser-history.png',fullPage:true});
 denied=true;await detail.getByRole('button',{name:'刷新编码及历史'}).click();await expect(detail.getByText(/当前品规或编码历史无权访问/)).toBeVisible();await expect(detail.getByText('D04当前映射样本')).toHaveCount(0);await expect(detail.getByText('D04-TEST-OPERATOR')).toHaveCount(0);await page.keyboard.press('Escape');
 evidence.checks.push('真实testMCP登录、目录导航、完整详情、编码历史翻页及403后隐藏旧映射/历史');
 await page.getByRole('button',{name:'编辑',exact:true}).click();const edit=page.getByRole('dialog',{name:'编辑药品',exact:true});await expect(edit.getByLabel('通用名',{exact:true})).toHaveValue(values.genericName);await expect(edit.getByLabel('产品类别')).toHaveValue('D04_OLD');await expect(edit.getByRole('option',{name:'D04启用未供货类别'})).toHaveCount(1);await expect(edit.getByRole('option',{name:'D04_OLD（历史值，未启用）'})).toHaveAttribute('disabled','');
 const price=edit.getByLabel('挂网价（制剂）');await expect(price).toHaveAttribute('step','0.0001');await expect(price).toHaveAttribute('max','99999999.9999');await price.fill('0.10001');assert.equal(await price.evaluate(el=>el.validity.stepMismatch),true);await price.fill('0.1000');await edit.getByLabel('采购价',{exact:true}).fill('');await edit.getByRole('button',{name:'提交修改申请'}).click();assert.equal(await edit.getByLabel('采购价',{exact:true}).evaluate(el=>el.validity.valueMissing),true);await page.screenshot({path:'output/d04/browser-edit.png',fullPage:true});
 evidence.checks.push('编辑弹窗保留停用历史类别、提供全部启用类别；四位金额精度、范围和采购价必填均由浏览器阻止无效提交');
 assert(evidence.exactIdRequests.some(path=>path.endsWith('/drugs/'+id)));assert(evidence.exactIdRequests.some(path=>path.endsWith('/edits/'+id)));assert.equal(evidence.businessWrites.length,0);assert.equal(evidence.pageErrors.length,0);evidence.passed=true;
}catch(error){evidence.error=error.message;process.exitCode=1;if(page&&!page.isClosed())await page.screenshot({path:'output/d04/browser-failure.png',fullPage:true});}
finally{if(browser)await browser.close();fs.writeFileSync('output/d04/browser-evidence.json',JSON.stringify(evidence,null,2));console.log(JSON.stringify(evidence,null,2));}
