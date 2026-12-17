import fs from 'node:fs';import {spawnSync} from 'node:child_process';
const v=Object.fromEntries(fs.readFileSync('.env','utf8').split(/\r?\n/).filter(x=>/^[A-Z_]+=/.test(x)).map(x=>[x.slice(0,x.indexOf('=')),x.slice(x.indexOf('=')+1).trim()]));
function sql(remote,query){const r=spawnSync(remote?'C:/Program Files/MySQL/MySQL Server 8.4/bin/mysql.exe':'docker',remote?['--host=127.0.0.1','--port=3306','--user=pengrui','--database=zlspd','--batch','--skip-column-names']:['exec','-i','spd-mysql','sh','-c','MYSQL_PWD="$MYSQL_PASSWORD" exec mysql -u"$MYSQL_USER" "$MYSQL_DATABASE" --default-character-set=utf8mb4 -N'],{input:query,encoding:'utf8'});if(r.status!==0)throw Error('SQL failed: '+r.stderr);return r.stdout.trim();}
const base='http://127.0.0.1:18080',url=base+'/api/spd-instances/spd-z-local-drugs/drugs/export';const sessions=[],checks=[];function check(x,m){if(!x)throw Error(m);checks.push(m);console.log('PASS: '+m);}
async function login(){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json','x-api-key':v.APP_API_KEY},body:JSON.stringify({username:'testMCP',password:v.MCP_TEST_PASSWORD})});const b=await r.json();if(!r.ok)throw Error('Login failed');const s={headers:{Authorization:`Bearer ${b.data.token}`,'x-api-key':v.APP_API_KEY},cookie:r.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ')};sessions.push(s);return s;}
if(!process.env.MYSQL_PWD)throw Error('MYSQL_PWD required');
let enable=false;
try{
 check(sql(false,"SELECT COUNT(*) FROM sys_user WHERE id=1003 AND tenant_id=1 AND username='testMCP' AND deleted=0;")==='1','test identity verified');
 check(sql(true,"SELECT can_export FROM mcp_external_subject WHERE client_id='cg-mcp-local' AND cg_tenant_id=1 AND cg_user_id=1003 AND supplier_id=23;")==='0','SPD export initially disabled');
 const first=await login();check((await fetch(url,{headers:first.headers})).status===403,'existing read and submit permissions do not grant export');
 check(sql(false,"SELECT COUNT(*) FROM sys_role WHERE tenant_id=1 AND role_code='drug_exporter';")==='0','dedicated export role initially absent');
 sql(false,"START TRANSACTION; INSERT INTO sys_role(id,tenant_id,role_code,role_name,data_scope,status) SELECT next_id,1,'drug_exporter','药品目录导出（联调）','DATA_SCOPE_TENANT',1 FROM sys_id_sequence WHERE table_name='sys_role'; UPDATE sys_id_sequence SET next_id=next_id+1 WHERE table_name='sys_role'; INSERT INTO sys_role_permission(role_id,permission_id) SELECT r.id,p.id FROM sys_role r JOIN sys_permission p ON p.permission_code='drugs:export' WHERE r.tenant_id=1 AND r.role_code='drug_exporter'; INSERT INTO sys_user_role(user_id,role_id) SELECT 1003,id FROM sys_role WHERE tenant_id=1 AND role_code='drug_exporter'; COMMIT;");
 const authorized=await login();check((await fetch(url,{headers:authorized.headers})).status===403,'local grant alone cannot bypass SPD export authorization');
 sql(true,"UPDATE mcp_external_subject SET can_export=1 WHERE client_id='cg-mcp-local' AND cg_tenant_id=1 AND cg_user_id=1003 AND supplier_id=23;");enable=true;
 const result=spawnSync(process.execPath,['tests/integration/drug_export_live.mjs'],{stdio:'inherit'});check(result.status===0,'real file exports passed');
 sql(true,"UPDATE mcp_external_subject SET can_export=0 WHERE client_id='cg-mcp-local' AND cg_tenant_id=1 AND cg_user_id=1003 AND supplier_id=23;");
 check((await fetch(url,{headers:authorized.headers})).status===403,'revoking SPD grant immediately denies existing session export');
}finally{
 if(enable)sql(true,"UPDATE mcp_external_subject SET can_export=1 WHERE client_id='cg-mcp-local' AND cg_tenant_id=1 AND cg_user_id=1003 AND supplier_id=23;");
 fs.writeFileSync('output/drug-export-authorization-evidence.json',JSON.stringify({checks,testUser:1003,enabledForTest:enable},null,2));
 for(const s of sessions)await fetch(base+'/api/auth/logout',{method:'POST',headers:{...s.headers,'Content-Type':'application/json',Cookie:s.cookie}});
}
