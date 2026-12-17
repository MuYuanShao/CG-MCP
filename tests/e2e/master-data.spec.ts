import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';

// 仅页面交互使用明确的测试接口样本；签名、数据库及审批正确性由独立MySQL集成测试验证。
test.beforeEach(async({page})=>{
 const user={accountId:'1',username:'master-ui-test',role:'admin',permissions:['integration:manage','drugs:read','drugs:submit']};
 await page.addInitScript(user=>sessionStorage.setItem('spd_auth_user',JSON.stringify(user)),user);
 const hospitals:any[]=[{id:1,code:'TEST-LOCAL',name:'仅供界面测试医院',level:'三级',city:'长沙',contact:'测试联系人',phone:'123',status:'active',cooperationDate:'',identity:{revision:1,insuranceCode:'H43010000001',verificationStatus:'UNVERIFIED',testInstitution:false}}];
 const suppliers:any[]=[{id:1,code:'TEST-SUP',name:'仅供界面测试供应商',category:'配送',city:'长沙',contact:'测试',phone:'123',status:'active',cooperationDate:'',identity:{revision:1,creditCode:'914301000000000000',verificationStatus:'UNVERIFIED',testInstitution:false}}];
 let state='PENDING';let records:unknown[]=[];
 await page.route('**/api/**',async route=>{
  const request=route.request(),path=new URL(request.url()).pathname;let data:unknown=[];
  if(path==='/api/auth/refresh')data={...user,token:'TEST-ONLY-UI-TOKEN'};
  else if(path==='/api/master-data/hospitals'&&request.method()==='POST'){data={...request.postDataJSON(),id:2};hospitals.push(data);}
  else if(path==='/api/master-data/hospitals')data=hospitals;
  else if(path==='/api/master-data/hospitals/1'&&request.method()==='PUT'){hospitals[0]={...hospitals[0],...request.postDataJSON()};data=hospitals[0];}
  else if(path==='/api/master-data/suppliers'&&request.method()==='POST'){data={...request.postDataJSON(),id:2};suppliers.push(data);}
  else if(path==='/api/master-data/suppliers')data=suppliers;
  else if(path.endsWith('/cooperation-targets'))data=[{hospitalId:1,hospitalCode:'TEST-LOCAL',hospitalName:'仅供界面测试医院',instanceId:'test-instance',cooperating:state==='APPROVED'}];
  else if(path.endsWith('/cooperation')&&request.method()==='POST'){const key=request.headers()['idempotency-key'];records=[{id:'test-request',submissionKey:key,status:state,hospitalId:1,supplierId:1,receipt:JSON.stringify({approval_step:1,total_steps:2}),createdAt:'2026-11-24'}];data={accepted:true,submissionKey:key,status:state};}
  else if(path.includes('/cooperation/by-key/')){state='APPROVED';records=records.map((r:any)=>({...r,status:state,receipt:JSON.stringify({approval_step:2,total_steps:2})}));data={accepted:true,status:state};}
  else if(path.endsWith('/cooperation'))data=records;
  else if(path.endsWith('/identity-check'))data={matches:true,differences:[]};
  await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({code:'SUCCESS',message:'成功',data})});
 });
});
test('hospital navigation, identity edit and actual selected-row export',async({page})=>{
 await page.goto('/');await page.getByRole('button',{name:/医院管理/}).click();await expect(page.getByRole('main').getByRole('heading',{name:'医院管理',exact:true})).toBeVisible();
 await expect(page.getByText('H43010000001',{exact:true})).toBeVisible();await expect(page.getByText('TEST-LOCAL',{exact:true})).toHaveCount(0);await page.getByRole('button',{name:'编辑',exact:true}).click();
 const dialog=page.getByRole('dialog');await expect(dialog.getByLabel('医保机构编码',{exact:true})).toHaveValue('H43010000001');await dialog.getByLabel('核验依据').fill('仅供浏览器交互测试的资料编辑说明，不作为真实官网核验');
 await dialog.getByRole('button',{name:'保存资料'}).click();await expect(dialog).not.toBeVisible();
 await page.getByLabel('选择仅供界面测试医院',{exact:true}).check();const downloadPromise=page.waitForEvent('download');await page.getByRole('button',{name:'批量导出'}).click();const download=await downloadPromise;expect(download.suggestedFilename()).toBe('医院主档.csv');
 const exported=await readFile((await download.path())!,'utf-8');expect(exported).toContain('H43010000001');expect(exported).not.toContain('TEST-LOCAL');
 await page.screenshot({path:'output/master-hospital-ui-20261124.png',fullPage:true});
});
test('administrator creates a hospital by insurance code and a supplier by credit code',async({page})=>{
 await page.goto('/');await page.getByRole('button',{name:/医院管理/}).click();await page.getByRole('button',{name:'新增医院',exact:true}).click();
 let dialog=page.getByRole('dialog');await dialog.getByLabel('医院名称',{exact:true}).fill('仅供界面新增测试医院');
 await dialog.getByRole('button',{name:'保存资料'}).click();await expect(dialog.getByRole('alert')).toContainText('请填写医保机构编码');
 await dialog.getByLabel('医保机构编码',{exact:true}).fill('H43010000002');
 const hospitalPost=page.waitForRequest(r=>new URL(r.url()).pathname==='/api/master-data/hospitals'&&r.method()==='POST');
 await dialog.getByRole('button',{name:'保存资料'}).click();expect((await hospitalPost).postDataJSON().code).toBe('H43010000002');
 await expect(dialog).not.toBeVisible();await expect(page.getByText('仅供界面新增测试医院',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:/供应商管理/}).click();await page.getByRole('button',{name:'新增供应商',exact:true}).click();
 dialog=page.getByRole('dialog');await dialog.getByLabel('供应商名称',{exact:true}).fill('仅供界面新增测试供应商');await dialog.getByLabel('统一社会信用代码',{exact:true}).fill('914301000000000013');
 const supplierPost=page.waitForRequest(r=>new URL(r.url()).pathname==='/api/master-data/suppliers'&&r.method()==='POST');
 await dialog.getByRole('button',{name:'保存资料'}).click();expect((await supplierPost).postDataJSON().code).toBe('914301000000000013');
 await expect(dialog).not.toBeVisible();await expect(page.getByText('仅供界面新增测试供应商',{exact:true})).toBeVisible();
});
test('supplier navigation submits to hospital review and refreshes actual displayed result',async({page})=>{
 await page.goto('/');await page.getByRole('button',{name:/供应商管理/}).click();await expect(page.getByRole('main').getByRole('heading',{name:'供应商管理',exact:true})).toBeVisible();await page.getByRole('button',{name:'合作医院',exact:true}).click();
 const dialog=page.getByRole('dialog');await dialog.getByLabel('申请医院',{exact:true}).selectOption('1');await dialog.getByRole('button',{name:'核对两端医院资料'}).click();await expect(dialog.getByText('两端医院身份字段一致')).toBeVisible();
 await dialog.getByLabel('合作申请说明').fill('仅供界面自动化测试的合作申请说明，不用于正式业务');await dialog.getByRole('button',{name:'提交院方审批'}).click();await expect(dialog.getByRole('cell',{name:'院方审批中',exact:true})).toBeVisible();
 await dialog.getByRole('button',{name:'核实审批结果'}).click();await expect(dialog.getByRole('cell',{name:'合作已通过',exact:true})).toBeVisible();
 await page.screenshot({path:'output/master-supplier-cooperation-ui-20261124.png',fullPage:true});
});
