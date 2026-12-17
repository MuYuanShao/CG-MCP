import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {preview} from 'vite';
import {chromium,expect} from '@playwright/test';
import {env} from './master_live_support.mjs';

// Daily backends remain untouched. Only new D05 endpoints use explicit UI fixtures;
// persisted business rules are tested separately against the isolated MySQL schema.
const evidence={date:'2026-11-26',newApiMode:'explicit-invalid-test-fixtures',realBusinessWrites:[],fixtureWrites:[],pageErrors:[],checks:[],passed:false};
let browser,mcpPreview,spdPreview,page;
const wrapper=data=>({success:true,code:'SUCCESS',message:'D05仅供交互验收、非正式业务记录',data});
const reply=(route,data,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(status===200?wrapper(data):{success:false,code:'D05_TEST_CONFLICT',message:'核验记录已更新，请刷新后再提交',data:null})});
try{
 mcpPreview=await preview({configFile:false,root:process.cwd(),build:{outDir:path.resolve('dist')},preview:{host:'127.0.0.1',port:18175,strictPort:true,proxy:{'/api':{target:'http://127.0.0.1:18080',changeOrigin:true,headers:{'X-API-KEY':env.APP_API_KEY,Origin:'http://localhost:17173'}}}}});
 const proxy={};for(const name of ['auth','users','roles','permissions','organizations','storage','dual-operations'])proxy['/api/v1/'+name]={target:'http://127.0.0.1:8082',changeOrigin:true,headers:{Origin:'http://localhost:5173'}};
 proxy['/api']={target:'http://127.0.0.1:8080',changeOrigin:true,headers:{Origin:'http://localhost:5173'}};
 spdPreview=await preview({configFile:false,root:'D:/spd-Z-deploy/spd-Z-deploy/web-vue',build:{outDir:'D:/CG-MCP/CG-MCP/output/d05/spd-ui-dist'},preview:{host:'127.0.0.1',port:15175,strictPort:true,proxy}});
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--renderer-process-limit=1','--js-flags=--max-old-space-size=192']});
 const context=await browser.newContext({viewport:{width:1660,height:1100}});page=await context.newPage();
 page.on('pageerror',error=>evidence.pageErrors.push(error.message));
 let admissionState='blocked';
 await page.route('**/api/spd-instances/*/drugs/*/admission',async route=>{
  const drugId=new URL(route.request().url()).pathname.split('/').at(-2);
  if(admissionState==='error')return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({code:'D05_TEST_UNAVAILABLE',message:'D05交互样本：院方暂时不可用'})});
  return reply(route,{drugId,allPassed:admissionState==='passed',hasWarnings:true,checkedAt:'2026-11-26T12:00:00+08:00',includesOrderChecks:false,checks:[{code:'SCOPE',name:'品种经营范围校验',passed:admissionState==='passed',level:'hard',detail:admissionState==='passed'?'D05交互样本：院方核验有效':'D05交互样本：未核验，请联系院方',action:'HOSPITAL_SCOPE_REVIEW',responsibility:'院方逐品规核验'},{code:'TRACE_MAPPING',name:'追溯码备案',passed:false,level:'warn',detail:'D05交互样本：需院方确认',action:'HOSPITAL_LICENSE',responsibility:'院方维护'}]});
 });
 await page.route('**/api/spd-instances/*/drugs/*/contracts',route=>reply(route,[{id:995051,fileName:'D05-仅供交互验收-无效合同.pdf',fileSize:100,contractCode:'D05-INVALID',expiryDate:'2027-11-26',fileSha256:'a'.repeat(64)}]));
 await page.route('**/api/spd-instances/*/drug-capabilities',route=>reply(route,{read:true,submit:true,contractUpload:false,export:true}));
 await page.goto('http://127.0.0.1:18175/');await page.getByPlaceholder('请输入用户名',{exact:true}).fill('testMCP');await page.getByPlaceholder('请输入密码',{exact:true}).fill(env.MCP_TEST_PASSWORD);await page.getByRole('button',{name:/登\s*录/}).click();await page.getByRole('button',{name:'药品目录',exact:true}).click();
 const catalog=page.getByRole('region',{name:'统一药品目录'});await catalog.getByRole('button',{name:'更多筛选',exact:true}).click();await catalog.getByLabel('数据来源',{exact:true}).selectOption('HOSPITAL');await catalog.getByRole('button',{name:'查询',exact:true}).click();await catalog.getByRole('button',{name:'详情',exact:true}).first().click();
 const panel=page.getByRole('region',{name:'采购准入核验'});
 await expect(panel.getByText('新采购受限，请按下列原因补正资料；存在院方提示')).toBeVisible();await expect(panel.getByRole('cell',{name:'阻断新采购',exact:true})).toBeVisible();await expect(panel.getByRole('cell',{name:'警告',exact:true})).toBeVisible();
 await panel.getByRole('button',{name:'查看或补充本人合同'}).click();const contract=page.getByRole('dialog',{name:'本人药品合同与资料补正'});await expect(contract.getByText('合同上传需单独授权，药品资料提交权限不包含合同上传。')).toBeVisible();await expect(contract.getByText('原文件SHA-256：'+'a'.repeat(64))).toBeVisible();await page.keyboard.press('Escape');
 admissionState='error';await panel.getByRole('button',{name:'重新核验准入'}).click();await expect(panel.getByRole('alert')).toContainText('未查到结果不代表可以采购');await expect(panel.getByText('当前资质与供货资格核验通过')).toHaveCount(0);
 admissionState='passed';await panel.getByRole('button',{name:'重新核验准入'}).click();await expect(panel.getByText('当前资质与供货资格核验通过；存在院方提示')).toBeVisible();await page.screenshot({path:'output/d05/mcp-admission-browser.png',fullPage:true});
 evidence.checks.push('MCP真实testMCP登录及目录导航；D05明确样本验证阻断/警告、合同弹窗及摘要、独立上传权限、读取失败不显示旧通过、重新核验');await context.close();

 const hospital=await browser.newContext({viewport:{width:1700,height:1200}});page=await hospital.newPage();page.on('pageerror',error=>evidence.pageErrors.push(error.message));
 const policy={revision:0,profile_code:'GSP',reason:'D05交互样本：默认GSP',requiredTypes:['GSP_CERT'],options:[{code:'GSP',label:'GSP认证'},{code:'GMP',label:'GMP认证'},{code:'BOTH',label:'GSP与GMP认证'}]};
 let scope={revision:0,decision:'UNREVIEWED',state:'UNREVIEWED',stateLabel:'尚未核验',passed:false,reason:'D05仅供交互验收、无效核验',stateOptions:[{code:'APPROVED',label:'核验通过'},{code:'REJECTED',label:'超出经营范围'},{code:'REVOKED',label:'已撤销核验'}],licenseOptions:[{id:995052,licenseNo:'D05-INVALID-TEST-ONLY',issueDate:'2026-01-01',expiryDate:'2027-11-26',attachmentName:'D05无效测试样张.pdf'}],certificationPolicy:policy};
 const emptyHistory={content:[],totalElements:0,page:0,size:20};let conflict=true;
 await page.route('**/api/v1/license/suppliers/*/drugs/*/scope-review**',async route=>{
  if(route.request().method()==='GET')return reply(route,route.request().url().includes('/history')?emptyHistory:scope);
  assert.equal(route.request().method(),'PUT');const body=route.request().postDataJSON();evidence.fixtureWrites.push({kind:'scope',revision:body.revision});if(conflict){conflict=false;return reply(route,null,409);}scope={...scope,...body,revision:1,passed:false,state:'REJECTED',stateLabel:'超出经营范围'};return reply(route,scope);
 });
 await page.route('**/api/v1/license/suppliers/*/qualification-policy**',async route=>{
  if(route.request().method()==='GET')return reply(route,route.request().url().includes('/history')?emptyHistory:policy);
  const body=route.request().postDataJSON();evidence.fixtureWrites.push({kind:'certification',profile:body.profile});Object.assign(policy,{profile_code:body.profile,reason:body.reason,revision:1,requiredTypes:['GMP_CERT']});return reply(route,policy);
 });
 await page.route('**/api/v1/license/**',route=>{const req=route.request();if(!['GET','HEAD','OPTIONS'].includes(req.method())&&!/\/(scope-review|qualification-policy)(\/history)?$/.test(new URL(req.url()).pathname)){evidence.realBusinessWrites.push(req.method()+' '+new URL(req.url()).pathname);return route.abort();}return route.fallback();});
 await page.goto('http://127.0.0.1:15175/login?redirect=/license');await page.getByPlaceholder('请输入用户名',{exact:true}).fill('admin');await page.getByPlaceholder('请输入密码',{exact:true}).fill('admin123');await page.getByRole('button',{name:/登\s*录/}).click();await page.waitForURL('**/license');await page.getByPlaceholder('搜索供应商名称...').fill('testMCP');await page.getByRole('button',{name:'搜索',exact:true}).click();
 const supplier=page.getByRole('row').filter({has:page.getByText('testMCP',{exact:true})});await supplier.getByRole('button',{name:'详情',exact:true}).click();await page.getByRole('button',{name:'许可范围核验',exact:true}).first().click();const dialog=page.getByRole('dialog',{name:'品规许可经营范围核验'});await expect(dialog.getByText(/当前结果：尚未核验/)).toBeVisible();
 await dialog.getByLabel('院方核验结论').locator('xpath=ancestor::div[contains(@class,"el-select__wrapper")]').click();await page.getByRole('option',{name:'超出经营范围',exact:true}).click();await dialog.getByLabel('核验依据或变更原因').fill('D05仅供交互验收、无效记录：核对超范围原因');await dialog.getByRole('button',{name:'保存院方核验',exact:true}).click();await expect(page.getByText(/此结果影响新采购资格/)).toBeVisible();await page.getByRole('button',{name:'取消',exact:true}).last().click();assert.equal(evidence.fixtureWrites.length,0);
 await dialog.getByRole('button',{name:'保存院方核验',exact:true}).click();await page.getByRole('button',{name:'确认保存核验',exact:true}).click();await expect(page.getByText('核验记录已更新，请刷新后再提交',{exact:true})).toBeVisible();await dialog.getByRole('button',{name:'刷新核验资料'}).click();await dialog.getByLabel('院方核验结论').locator('xpath=ancestor::div[contains(@class,"el-select__wrapper")]').click();await page.getByRole('option',{name:'超出经营范围',exact:true}).click();await dialog.getByLabel('核验依据或变更原因').fill('D05仅供交互验收、无效记录：刷新后记录核验');await dialog.getByRole('button',{name:'保存院方核验',exact:true}).click();await page.getByRole('button',{name:'确认保存核验',exact:true}).click();await expect(dialog.getByText(/当前结果：超出经营范围；版本 1/)).toBeVisible();
 await dialog.locator('summary').click();await dialog.getByLabel('企业适用认证规则',{exact:true}).locator('xpath=ancestor::div[contains(@class,"el-select__wrapper")]').click();await page.getByRole('option',{name:'GMP认证',exact:true}).click();await dialog.getByLabel('适用认证变更原因').fill('D05交互测试、非正式业务：院方确认适用GMP');await dialog.getByRole('button',{name:'保存企业适用认证',exact:true}).click();await expect(page.getByText(/不会自动解除黑名单或锁定/)).toBeVisible();await page.getByRole('button',{name:'取消',exact:true}).last().click();assert.equal(evidence.fixtureWrites.filter(item=>item.kind==='certification').length,0);
 await dialog.getByRole('button',{name:'保存企业适用认证',exact:true}).click();await page.getByRole('button',{name:'确认变更适用认证',exact:true}).click();await expect(dialog.getByText(/当前结果：超出经营范围；版本 1/)).toBeVisible();await dialog.locator('summary').click();await expect(dialog.getByText(/当前要求：GMP证书/)).toBeVisible();await dialog.getByRole('button',{name:'查看认证规则历史'}).click();await expect(dialog.getByText('暂无认证规则变更记录')).toBeVisible();await page.screenshot({path:'output/d05/spd-scope-browser.png',fullPage:true});
 evidence.checks.push('SPD真实admin登录及证照管理导航；D05明确样本验证逐品规核验弹窗、DB选项展示、确认/取消、409冲突、刷新、保存后回读、企业GMP规则及历史空态');await hospital.close();
 assert.equal(evidence.realBusinessWrites.length,0);assert.equal(evidence.pageErrors.length,0);evidence.passed=true;
}catch(error){evidence.error=error.message;process.exitCode=1;if(page&&!page.isClosed())await page.screenshot({path:'output/d05/browser-failure.png',fullPage:true});}
finally{await browser?.close();await mcpPreview?.httpServer.close();await spdPreview?.httpServer.close();fs.writeFileSync('output/d05/browser-evidence.json',JSON.stringify(evidence,null,2));console.log(JSON.stringify(evidence,null,2));}

