import fs from 'node:fs';import assert from 'node:assert/strict';
const file='output/drug-catalog-rebuild-live-20261123.json',e=JSON.parse(fs.readFileSync(file,'utf8'));assert(e.passed&&/^TEST-INVALID-CATALOG-[a-f0-9]{8}$/.test(e.marker));
const v=Object.fromEntries(fs.readFileSync('.env','utf8').split(/\r?\n/).filter(l=>/^[A-Z_]+=/.test(l)).map(l=>[l.slice(0,l.indexOf('=')),l.slice(l.indexOf('=')+1).trim()]));
async function api(root,path,token,method='GET',data){const r=await fetch(root+path,{method,headers:{'Content-Type':'application/json','x-api-key':v.APP_API_KEY,...(token?{Authorization:'Bearer '+token}:{})},body:data===undefined?undefined:JSON.stringify(data)});const b=await r.json();assert(r.ok&&(b.success===true||b.code==='SUCCESS'),b.message);return b.data;}
const spd='http://127.0.0.1:28080/api/v1',mcp='http://127.0.0.1:18081/api';
const admin=await api('http://127.0.0.1:8082/api/v1','/auth/login',null,'POST',{username:'admin',password:'admin123'});const user=await api(mcp,'/auth/login',null,'POST',{username:'testMCP',password:v.MCP_TEST_PASSWORD});
const before=(await api(spd,'/drug-catalog/'+e.formalDrugId+'/detail',admin.token)).drug;assert(before.genericName.startsWith(e.marker));
await api(spd,'/drug-catalog/'+e.formalDrugId,admin.token,'PUT',{minSaleUnit:'盒',unitConversion:'1箱=10盒'});
const hospital=(await api(spd,'/drug-catalog/'+e.formalDrugId+'/detail',admin.token)).drug;assert.equal(hospital.minSaleUnit,'盒');assert.equal(hospital.unitConversion,'1箱=10盒');
const remote=await api(mcp,'/spd-instances/'+e.instance+'/drugs/'+e.formalDrugId,user.token);
for(const[k,value]of Object.entries(hospital))assert.deepEqual(remote[k],value,'院方修改后字段不一致:'+k);
e.hospitalChangeReadback={passed:true,minSaleUnit:remote.minSaleUnit,unitConversion:remote.unitConversion};e.steps.push('院方正常维护增补字段后，MCP全字段回读立即一致；未回退审批或伪造修改结果');fs.writeFileSync(file,JSON.stringify(e,null,2));console.log('PASS 院方后续变更和MCP全字段即时回查');
