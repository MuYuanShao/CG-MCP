import fs from 'node:fs';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
const values=Object.fromEntries(fs.readFileSync('.env','utf8').split(/\r?\n/).filter(l=>/^[A-Z_]+=/.test(l)).map(l=>[l.slice(0,l.indexOf('=')),l.slice(l.indexOf('=')+1).trim()]));
const instance=JSON.parse(fs.readFileSync('output/drug-catalog-live-instance.json','utf8')).instance;
const mcp='http://127.0.0.1:18081/api',spd='http://127.0.0.1:28080/api/v1',base='/spd-instances/'+instance;
const marker='TEST-INVALID-CATALOG-'+randomUUID().slice(0,8),file='output/drug-catalog-rebuild-live-20261123.json';
const evidence={startedAt:new Date().toISOString(),marker,instance,steps:[]};const save=()=>fs.writeFileSync(file,JSON.stringify(evidence,null,2));
async function request(root,path,token,method='GET',data,headers={}){const r=await fetch(root+path,{method,headers:{'Content-Type':'application/json','x-api-key':values.APP_API_KEY,...(token?{Authorization:'Bearer '+token}:{}),...headers},body:data===undefined?undefined:JSON.stringify(data)});const body=await r.json();assert(r.ok,`${r.status}: ${body.message}`);assert(body.code==='SUCCESS'||body.success===true,body.message);return body.data;}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function poll(fn,predicate,seconds=60){for(let i=0;i<seconds;i++){const v=await fn();if(predicate(v))return v;await pause(1000);}throw new Error('等待状态超时');}
try{
 const user=await request(mcp,'/auth/login',null,'POST',{username:'testMCP',password:values.MCP_TEST_PASSWORD});
 const admin=await request('http://127.0.0.1:8082/api/v1','/auth/login',null,'POST',{username:'admin',password:'admin123'});
 const token=user.token,st=admin.token;
 const meta=await request(mcp,base+'/drugs/metadata',token);assert(meta.catalogFields.length>=74);assert(meta.draftFields.length>=44);
 const options=await request(mcp,base+'/drug-submissions/form-options',token);
 const draft={genericName:marker+'非临床',tradeName:marker,manufacturer:'仅供联调测试厂',specification:'TEST-ONLY-24',dosageForm:'片剂',productCategory:options.productCategories[0].code,purchasePrice:10.25,retailPrice:10.25,insuranceCategory:'非医保',englishName:'Invalid integration sample',mahAddress:'仅供联调测试',productionUnit:'仅供联调测试生产单位',productionAddress:'仅供联调测试生产地址',originalApprovalNo:'TEST-INVALID-ORIGINAL',approvalDate:'2026-11-01',validityMonths:36,minReceiptExpiryDays:365,minPackageQty:24,splitRatio:24,splitPolicy:'MANUAL',referencePreparation:false,shortageDrugFlag:false};
 evidence.draft=draft;save();
 const schedule=base+'/drug-sync';
 await request(mcp,schedule+'/settings',token,'PUT',{defaultDelaySeconds:60,pollSeconds:15});
 let settings=await request(mcp,schedule+'/settings',token);assert.equal(settings.pollSeconds,15);
 const cancelKey=randomUUID();const queued=await request(mcp,schedule+'/jobs',token,'POST',{requestKey:cancelKey,draft,runAt:new Date(Date.now()+120000).toISOString()});evidence.cancelJob=queued;save();
 await request(mcp,schedule+'/jobs/'+queued.id+'/schedule',token,'PUT',{runAt:new Date(Date.now()+180000).toISOString()});
 await request(mcp,schedule+'/jobs/'+queued.id+'/cancel',token,'POST');
 assert.equal((await request(mcp,schedule+'/jobs',token)).find(j=>j.id===queued.id).state,'CANCELLED');evidence.steps.push('默认延迟/回查周期、指定时间、调整时间和取消待触发任务通过');save();
 const key=randomUUID();const active=await request(mcp,schedule+'/jobs',token,'POST',{requestKey:key,draft,runAt:new Date(Date.now()+2500).toISOString()});evidence.activeJob={...active,key};save();
 const job=await poll(()=>request(mcp,schedule+'/jobs',token),jobs=>jobs.find(j=>j.id===active.id)?.state==='SUBMITTED');
 const receipt=JSON.parse(job.find(j=>j.id===active.id).receipt);assert.equal(receipt.businessStatus,'PENDING');evidence.parent=receipt;save();
 const parent=await request(mcp,base+'/drug-submissions/'+receipt.id+'/draft',token);
 for(const[k,v]of Object.entries(draft))assert.deepEqual(parent.draft[k],v,'待审字段不一致:'+k);
 evidence.steps.push('关闭页面无关的后台提交真实进入SPD待审，全可维护字段回查一致');save();
 async function decide(id,action){
  const rows=await request(spd,'/approvals?type=new-drug&status=PENDING&size=100&page=0',st);const task=rows.content.find(t=>t.id===id);assert(task,'缺少当前审批任务');
  assert(task.taskId&&Number.isInteger(task.decisionVersion));const query=new URLSearchParams({type:'new-drug',expectedTaskId:task.taskId,expectedVersion:String(task.decisionVersion)});
  await request(spd,'/approvals/'+id+'/'+action+'?'+query,st,'POST');
 }
 await decide(receipt.pendingId,'reject');
 const rejected=await poll(()=>request(mcp,base+'/drug-submissions/'+receipt.id+'/draft',token),value=>value.receipt.businessStatus==='REJECTED');
 const childKey=randomUUID(),corrected={...rejected.draft,productionAddress:'仅供联调测试修正后生产地址'};
 const child=await request(mcp,base+'/drug-submissions/'+receipt.id+'/resubmissions',token,'POST',{expectedRevision:rejected.receipt.revision,draft:corrected},{'Idempotency-Key':childKey});evidence.child={...child,key:childKey};save();
 let current=child;
 for(let i=0;i<20&&current.businessStatus==='PENDING';i++){await decide(child.pendingId,'approve');current=await request(mcp,base+'/drug-submissions/by-key/'+childKey,token);}
 assert.equal(current.businessStatus,'IMPORTED');evidence.formalDrugId=current.formalDrugId;save();
 const formal=await request(mcp,base+'/drugs/'+current.formalDrugId,token);const hospital=(await request(spd,'/drug-catalog/'+current.formalDrugId+'/detail',st)).drug;
 for(const[k,v]of Object.entries(hospital))assert.deepEqual(formal[k],v,'双端正式字段不一致:'+k);
 for(const[k,v]of Object.entries(corrected))if(v!==null)assert.deepEqual(formal[k],v,'审批后资料丢失:'+k);
 assert.equal(formal.catalogSource,'MCP_MANUAL');assert.equal(formal.insuranceCategory,'非医保');
 const maps=await request(mcp,base+'/drugs/'+current.formalDrugId+'/code-mappings',token);assert(maps.some(v=>v.nonInsurance===true||v.nonInsurance===1));
 evidence.steps.push('真实驳回重提、完整院方审批纳入后74字段和计算属性两端一致，非医保编码真实落库');
 const parentJob=await poll(()=>request(mcp,schedule+'/jobs',token),jobs=>jobs.find(j=>j.id===active.id)?.state==='REJECTED',25);assert(parentJob);evidence.steps.push('后台按配置周期回查到原申请已驳回，未将重提子申请冒充原审批结果');
 const source=await request(mcp,'/drug-sources/hunan',token);assert.equal(source.totalElements,31946);assert.equal(source.content.length,20);assert(!JSON.stringify(source.content).includes('...'),'官网原字段不应是显示省略文本');
 const last=await request(mcp,'/drug-sources/hunan?page=1597',token);assert.equal(last.content.length,6);evidence.steps.push('官网全量31,946条发布，分页首20/末6条真实可查');
 evidence.passed=true;save();
}catch(e){evidence.passed=false;evidence.error=e.message;save();throw e;}
console.log(JSON.stringify({passed:evidence.passed,marker,steps:evidence.steps},null,2));
