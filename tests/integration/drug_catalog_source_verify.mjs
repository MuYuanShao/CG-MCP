import fs from 'node:fs';import assert from 'node:assert/strict';
const file='output/drug-catalog-rebuild-live-20261123.json';const evidence=JSON.parse(fs.readFileSync(file,'utf8'));
assert(evidence.formalDrugId&&evidence.steps.length===4);fs.copyFileSync(file,'output/drug-catalog-rebuild-live-before-source-ready-20261123.json');
const v=Object.fromEntries(fs.readFileSync('.env','utf8').split(/\r?\n/).filter(l=>/^[A-Z_]+=/.test(l)).map(l=>[l.slice(0,l.indexOf('=')),l.slice(l.indexOf('=')+1).trim()]));
const root='http://127.0.0.1:18081/api';
const login=await(await fetch(root+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json','x-api-key':v.APP_API_KEY},body:JSON.stringify({username:'testMCP',password:v.MCP_TEST_PASSWORD})})).json();assert(login.data.token);
async function get(path){const r=await fetch(root+path,{headers:{Authorization:'Bearer '+login.data.token,'x-api-key':v.APP_API_KEY}});const b=await r.json();assert(r.ok&&b.code==='SUCCESS',b.message);return b.data;}
let data,status;
for(let i=0;i<240;i++){
 status=await get('/drug-sources/hunan/status');if(status.publishedRunId){data=await get('/drug-sources/hunan');break;}
 await new Promise(r=>setTimeout(r,1000));
}
assert(data,'首轮来源快照尚未发布');assert.equal(data.totalElements,31946);assert.equal(data.content.length,20);
const last=await get('/drug-sources/hunan?page=1597');assert.equal(last.content.length,6);
for(const row of [...data.content,...last.content]){assert.equal(Object.keys(row).length,11);assert(row.platformItemId&&row.genericName);}
const formal=await get(`/spd-instances/${evidence.instance}/drugs/${evidence.formalDrugId}`);assert.equal(formal.catalogSource,'MCP_MANUAL');
evidence.steps.push('官网31,946条完整快照发布后，首20/末6条真实可查；发布前返回空而未暴露半轮数据');
evidence.source={status,total:data.totalElements,first:data.content[0],last:last.content.at(-1)};evidence.passed=true;
evidence.startupCheckNote='首次来源断言早于快照导入完成；等待完整发布后只重做来源核验，没有重复创建业务申请。';delete evidence.error;evidence.finishedAt=new Date().toISOString();fs.writeFileSync(file,JSON.stringify(evidence,null,2));
console.log(JSON.stringify({passed:true,sourceTotal:data.totalElements,steps:evidence.steps},null,2));
