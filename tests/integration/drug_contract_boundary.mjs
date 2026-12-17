import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
const v=Object.fromEntries(fs.readFileSync('.env','utf8').split(/\r?\n/).filter(x=>/^[A-Z_]+=/.test(x)).map(x=>[x.slice(0,x.indexOf('=')),x.slice(x.indexOf('=')+1).trim()]));
const e=JSON.parse(fs.readFileSync('output/drug-contract-live-evidence.json','utf8')), fixture=e.contracts[0];
function sql(remote,query){const r=spawnSync(remote?'C:/Program Files/MySQL/MySQL Server 8.4/bin/mysql.exe':'docker',remote?['--host=127.0.0.1','--port=3306','--user=pengrui','--database=zlspd','--default-character-set=utf8mb4','--batch','--skip-column-names']:['exec','-i','spd-mysql','sh','-c','MYSQL_PWD="$MYSQL_PASSWORD" exec mysql -u"$MYSQL_USER" "$MYSQL_DATABASE" -N'],{input:query,encoding:'utf8'});if(r.status!==0)throw Error(r.stderr);return r.stdout.trim();}
if(!process.env.MYSQL_PWD)throw Error('MYSQL_PWD required');
let supplier,legacy,local=false,remote=false,relation=false;const sessions=[],checks=[];
function check(ok,msg){if(!ok)throw Error(msg);checks.push(msg);console.log('PASS: '+msg);}
async function login(base,username,password){const r=await fetch(base+'/api/'+(base.endsWith('8082')?'v1/':'')+'auth/login',{method:'POST',headers:{'Content-Type':'application/json','x-api-key':v.APP_API_KEY},body:JSON.stringify({username,password})});const b=await r.json();if(!r.ok)throw Error('login failed');const s={base,headers:{Authorization:`Bearer ${b.data.token}`,'x-api-key':v.APP_API_KEY},cookie:r.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ')};sessions.push(s);return s;}
async function req(s,path,method='GET',body){const r=await fetch(s.base+path,{method,headers:{...s.headers,...(body instanceof FormData?{}:{'Content-Type':'application/json'})},body:body?(body instanceof FormData?body:JSON.stringify(body)):undefined});let b;try{b=await r.json();}catch{}return{status:r.status,body:b};}
const base='/api/spd-instances/spd-z-local-drugs/drugs/49',contracts=base+'/contracts';
try{
 check(sql(false,"SELECT COUNT(*) FROM spd_drug_subject_binding WHERE tenant_id=1 AND instance_id='spd-z-local-drugs' AND user_id=1002;")==='0'&&sql(true,"SELECT COUNT(*) FROM mcp_external_subject WHERE client_id='cg-mcp-local' AND cg_tenant_id=1 AND cg_user_id=1002;")==='0','temporary user binding initially absent');
 const root=await login('http://127.0.0.1:18080',v.APP_ADMIN_USERNAME,v.APP_ADMIN_PASSWORD),test=await login('http://127.0.0.1:18080','testMCP',v.MCP_TEST_PASSWORD),admin=await login('http://127.0.0.1:8082','admin','admin123');admin.base='http://127.0.0.1:8080';delete admin.headers['x-api-key'];
 sql(false,"INSERT INTO spd_drug_subject_binding(tenant_id,instance_id,user_id,supplier_id,enabled) VALUES(1,'spd-z-local-drugs',1002,23,1);");local=true;
 sql(true,"INSERT INTO mcp_external_subject(client_id,cg_tenant_id,cg_user_id,supplier_id,enabled,can_submit,can_upload_contract) VALUES('cg-mcp-local',1,1002,23,1,0,0);");remote=true;
 let r=await req(root,contracts);check(r.status===200&&r.body.data.some(x=>x.id===fixture.id),'same supplier authorized user can read shared contract list');
 check((await req(root,contracts+'/uploads/by-key/'+fixture.key)).status===404,'same supplier other user cannot read private upload receipt');
 const form=()=>{const f=new FormData();f.append('file',new File([fs.readFileSync('output/testMCP-invalid-test-specimen.pdf')],'testMCP-unowned-invalid.pdf',{type:'application/pdf'}));return f;};
 r=await req(root,contracts+'/uploads','POST',form());check(r.status===400||r.status===403,'read-only subject cannot upload contract');
 r=await req(admin,'/api/v1/drug-catalog/49/contracts','POST',form());check(r.status===200&&r.body.data.id,'legacy test contract created through normal SPD API');legacy=r.body.data.id;
 r=await req(test,contracts);check(r.status===200&&!r.body.data.some(x=>x.id===legacy),'unowned legacy contract excluded from authorized list');check((await req(test,contracts+'/'+legacy+'/content')).status===404,'unowned legacy contract download denied');
 if(process.env.MCP_BOUNDARY_SUPPLIER_ID){supplier=Number(process.env.MCP_BOUNDARY_SUPPLIER_ID);if(!Number.isSafeInteger(supplier)||supplier<1)throw Error('invalid test supplier');check(sql(true,`SELECT COUNT(*) FROM supplier WHERE id=${supplier} AND name LIKE 'testMCP-合同隔离-%';`)==='1','reuse explicitly named isolated test supplier');}
 else{r=await req(admin,'/api/v1/license/suppliers','POST',{name:'testMCP-合同隔离-'+randomUUID().slice(0,8),creditCode:'TEST-INVALID-'+randomUUID().slice(0,8),contactPerson:'仅供联调测试',enabled:true});check(r.status===200&&r.body.data.id,'isolated test supplier created through normal SPD API');supplier=r.body.data.id;}
 r=await req(admin,`/api/v1/license/suppliers/${supplier}/drugs`,'POST',{drugId:49,priority:'TEMPORARY',status:'ACTIVE'});check(r.status===200,'test supplier authorized for same test drug');relation=true;
 sql(false,`UPDATE spd_drug_subject_binding SET supplier_id=${supplier} WHERE tenant_id=1 AND instance_id='spd-z-local-drugs' AND user_id=1002;`);sql(true,`UPDATE mcp_external_subject SET supplier_id=${supplier} WHERE client_id='cg-mcp-local' AND cg_tenant_id=1 AND cg_user_id=1002;`);
 check((await req(root,base)).status===200,'other supplier can access same drug fixture');r=await req(root,contracts);check(r.status===200&&r.body.data.length===0,'other supplier cannot list testMCP contracts despite visible drug');check((await req(root,contracts+'/'+fixture.id+'/content')).status===404,'other supplier cannot download testMCP contract');check((await req(root,contracts+'/uploads/by-key/'+fixture.key)).status===404,'other supplier cannot lookup original upload receipt');
}finally{
 if(local)sql(false,"DELETE FROM spd_drug_subject_binding WHERE tenant_id=1 AND instance_id='spd-z-local-drugs' AND user_id=1002;");if(remote)sql(true,"DELETE FROM mcp_external_subject WHERE client_id='cg-mcp-local' AND cg_tenant_id=1 AND cg_user_id=1002;");
 const admin=sessions.find(x=>x.base==='http://127.0.0.1:8080');if(admin){if(legacy){const r=await req(admin,`/api/v1/drug-catalog/contracts/${legacy}`,'DELETE');if(r.status!==200)throw Error('legacy fixture cleanup failed: '+JSON.stringify(r));}if(relation){const r=await req(admin,`/api/v1/license/suppliers/${supplier}/drugs/49`,'DELETE');if(r.status!==200)throw Error('relation cleanup failed');}}
 fs.writeFileSync('output/drug-contract-boundary-evidence.json',JSON.stringify({checks,supplierId:supplier,removedLegacyContract:legacy,temporaryBindingsRemoved:true},null,2));
 for(const s of sessions.filter(x=>x.base.endsWith('18080')))await fetch(s.base+'/api/auth/logout',{method:'POST',headers:{...s.headers,'Content-Type':'application/json',Cookie:s.cookie}});
}


