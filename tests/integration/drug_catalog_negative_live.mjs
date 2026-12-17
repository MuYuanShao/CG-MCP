import fs from 'node:fs';import assert from 'node:assert/strict';import{randomUUID}from'node:crypto';
const e=JSON.parse(fs.readFileSync('output/drug-catalog-rebuild-live-20261123.json','utf8'));assert(e.passed);
const v=Object.fromEntries(fs.readFileSync('.env','utf8').split(/\r?\n/).filter(l=>/^[A-Z_]+=/.test(l)).map(l=>[l.slice(0,l.indexOf('=')),l.slice(l.indexOf('=')+1).trim()]));
const root='http://127.0.0.1:18081/api';
async function call(path,token,method='GET',data,headers={}){const r=await fetch(root+path,{method,headers:{'Content-Type':'application/json','x-api-key':v.APP_API_KEY,...(token?{Authorization:'Bearer '+token}:{}),...headers},body:data===undefined?undefined:JSON.stringify(data)});return{status:r.status,body:await r.json()};}
const user=(await call('/auth/login',null,'POST',{username:'testMCP',password:v.MCP_TEST_PASSWORD})).body.data;const admin=(await call('/auth/login',null,'POST',{username:v.APP_ADMIN_USERNAME,password:v.APP_ADMIN_PASSWORD})).body.data;
const outcomes=[];
for(const[name,patch]of[['伪造医保来源',{catalogSource:'HUNAN_TPS'}],['伪造供应商',{supplierId:999999}],['超过实际金额小数精度',{purchasePrice:10.251}],['手动入口伪造医保类别',{insuranceCategory:'甲类'}]]){
 const key=randomUUID();const result=await call('/spd-instances/'+e.instance+'/drug-submissions',user.token,'POST',{...e.draft,...patch},{'Idempotency-Key':key});assert.equal(result.status,400,name);outcomes.push({name,rejected:true});
}
const foreign=await call('/suppliers/999999/drug-hospitals',user.token);assert.equal(foreign.status,403);outcomes.push({name:'其他供应商医院目录',rejected:true});
const forbidden=await call('/drug-sources/hunan/settings',user.token,'PUT',{enabled:true,intervalSeconds:3600});assert.equal(forbidden.status,403);outcomes.push({name:'供应商擅改官网同步任务',rejected:true});
const before=(await call('/drug-sources/hunan/status',admin.token)).body.data;
assert.equal((await call('/drug-sources/hunan/settings',admin.token,'PUT',{enabled:false,intervalSeconds:7200})).status,200);
assert.equal((await call('/drug-sources/hunan/status',admin.token)).body.data.intervalSeconds,7200);
await call('/drug-sources/hunan/settings',admin.token,'PUT',{enabled:Boolean(before.enabled),intervalSeconds:before.intervalSeconds});
outcomes.push({name:'官网同步周期可保存回读且恢复原配置',passed:true});
const result={checkedAt:new Date().toISOString(),passed:true,outcomes};fs.writeFileSync('output/drug-catalog-negative-live-20261123.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
