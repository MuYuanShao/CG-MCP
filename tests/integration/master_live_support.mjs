import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
export const env={...process.env};
for(const file of ['.env','.env.drug-backend'])if(fs.existsSync(file))for(const line of fs.readFileSync(file,'utf8').split(/\r?\n/)){const m=line.match(/^([A-Z0-9_]+)=(.*)$/);if(m)env[m[1]]=m[2].trim().replace(/^["']|["']$/g,'');}
const yaml=fs.readFileSync('D:/spd-Z-deploy/spd-Z-deploy/backend/trace-service/src/main/resources/application.yml','utf8');
// 验收数据库连接只作读取；业务变更通过正常鉴权API完成。
export function mcpRead(sql){assert(/^\s*SELECT\b/i.test(sql));const r=spawnSync('docker',['exec','-i','spd-mysql','sh','-c','MYSQL_PWD="$MYSQL_PASSWORD" exec mysql -u"$MYSQL_USER" "$MYSQL_DATABASE" -N --raw --default-character-set=utf8mb4'],{input:sql,encoding:'utf8',windowsHide:true});assert.equal(r.status,0,'MCP只读核对失败');return r.stdout.trim();}
export function spdRead(sql){assert(/^\s*SELECT\b/i.test(sql));const r=spawnSync('mysql.exe',['--host=127.0.0.1','--port=3306','--user='+yaml.match(/\$\{DB_USER:([^}]+)\}/)[1],'--database=zlspd','--batch','--raw','--skip-column-names','--default-character-set=utf8mb4'],{input:sql,encoding:'utf8',windowsHide:true,env:{...process.env,MYSQL_PWD:yaml.match(/\$\{DB_PASSWORD:([^}]+)\}/)[1]}});assert.equal(r.status,0,'SPD-Z只读核对失败');return r.stdout.trim();}
export function jsonRows(text){return text?text.split(/\r?\n/).map(line=>JSON.parse(line)):[];}
export async function api(base,path,token,method='GET',body,headers={}){const response=await fetch(base+path,{method,headers:(()=>{const values=new Headers(headers);if(!values.has('Content-Type'))values.set('Content-Type','application/json');if(token)values.set('Authorization','Bearer '+token);return values;})(),body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(20000)});const data=await response.json();return {status:response.status,body:data};}
export function ok(result){assert.equal(result.status,200,result.body.message);assert(result.body.code==='SUCCESS'||result.body.success===true,result.body.message);return result.body.data;}
