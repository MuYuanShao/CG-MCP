import fs from 'node:fs';import assert from 'node:assert/strict';
import {env,mcpRead,spdRead,jsonRows,api,ok} from './master_live_support.mjs';
const mcp='http://127.0.0.1:18081',spd='http://127.0.0.1:28080',instance='spd-z-local-drugs';
const headers={'x-api-key':env.APP_API_KEY};
const evidence={startedAt:new Date().toISOString(),checks:[]};
const save=()=>fs.writeFileSync('output/admin-catalog-live-evidence-20261125.json',JSON.stringify(evidence,null,2));
try{
 const root=ok(await api(mcp,'/api/auth/login',null,'POST',{username:env.APP_ADMIN_USERNAME,password:env.APP_ADMIN_PASSWORD},headers));
 const supplier=ok(await api(mcp,'/api/auth/login',null,'POST',{username:'testMCP',password:env.MCP_TEST_PASSWORD},headers));
 const local=jsonRows(mcpRead("SELECT JSON_OBJECT('id',u.id,'tenant',u.tenant_id,'username',u.username) FROM sys_user u JOIN sys_user_role ur ON ur.user_id=u.id JOIN sys_role r ON r.id=ur.role_id WHERE u.username='root' AND r.role_code='admin' AND u.status=1 AND u.deleted=0"));assert.equal(local.length,1);assert.equal(local[0].id,1002);assert.equal(local[0].tenant,1);
 const existing=jsonRows(spdRead("SELECT JSON_OBJECT('clientId',client_id,'tenantId',cg_tenant_id,'userId',cg_user_id,'enabled',enabled,'canExport',can_export) FROM mcp_catalog_admin_binding"));
 if(!existing.some(x=>x.clientId==='cg-mcp-local'&&x.tenantId===1&&x.userId===1002&&x.enabled)){
  const denied=await api(mcp,'/api/drug-catalog?origin=HOSPITAL',root.token,'GET',undefined,headers);assert.equal(denied.status,403);evidence.checks.push('SPD端未授权时管理员全量读取默认拒绝');
 }
 const anonymous=await api(spd,'/api/v1/system/mcp-catalog-admins',null,'PUT',{clientId:'cg-mcp-local',tenantId:1,userId:1002,enabled:true,canExport:true});assert([401,403].includes(anonymous.status));
 const hospital=ok(await api('http://127.0.0.1:8082','/api/v1/auth/login',null,'POST',{username:'admin',password:'admin123'}));assert(hospital.userInfo.roles.includes('R01'));
 const canExport=root.permissions.includes('drugs:export');
 const grant={clientId:'cg-mcp-local',tenantId:1,userId:1002,enabled:true,canExport};
 ok(await api(spd,'/api/v1/system/mcp-catalog-admins',hospital.token,'PUT',grant));
 assert(ok(await api(spd,'/api/v1/system/mcp-catalog-admins',hospital.token)).some(x=>x.clientId===grant.clientId&&x.userId===grant.userId&&x.enabled));
 evidence.checks.push('院方真实管理员通过SYS管理接口为root单独授权；匿名配置被拒绝');
 async function catalog(token,query=''){return ok(await api(mcp,'/api/drug-catalog?origin=HOSPITAL'+query,token,'GET',undefined,headers));}
 const full=await catalog(root.token),own=await catalog(supplier.token);assert.equal(full.hospitalScope,'ADMIN');assert.equal(own.hospitalScope,'SUPPLIER');
 const expected=Number(spdRead('SELECT COUNT(*) FROM drug_dict WHERE deleted=0'));assert.equal(full.total,expected);
 const baseline=ok(await api('http://127.0.0.1:18080','/api/drug-catalog?origin=HOSPITAL',supplier.token,'GET',undefined,headers));assert.equal(own.total,baseline.total);
 const fullRows=[...full.records],ownRows=[...own.records];for(let page=1;page<Math.ceil(full.total/20);page++)fullRows.push(...(await catalog(root.token,'&page='+page)).records);for(let page=1;page<Math.ceil(own.total/20);page++)ownRows.push(...(await catalog(supplier.token,'&page='+page)).records);
 assert.equal(new Set(fullRows.map(x=>x.key)).size,expected);assert(fullRows.every(x=>x.values.catalogReadOnly===true&&!Object.hasOwn(x.values,'supplyContractBlocks')));
 const outOfScope=fullRows.find(x=>!ownRows.some(y=>x.key===y.key));assert(outOfScope,'需要至少一条他企/未供货药品验证隔离');
 const detailPath=`/api/spd-instances/${instance}/drugs/${outOfScope.drugId}`;
 assert.equal(ok(await api(mcp,detailPath,root.token,'GET',undefined,headers)).catalogReadOnly,true);
 ok(await api(mcp,detailPath+'/code-mappings',root.token,'GET',undefined,headers));
 for(const suffix of ['','/code-mappings']){const r=await api(mcp,detailPath+suffix,supplier.token,'GET',undefined,{...headers,'x-mcp-user':'1002','x-admin':'true'});assert([403,404].includes(r.status));}
 const filtered=await catalog(root.token,'&keyword='+encodeURIComponent(outOfScope.values.hospitalDrugCode));assert(filtered.records.some(x=>x.drugId===outOfScope.drugId));assert.equal((await catalog(supplier.token,'&keyword='+encodeURIComponent(outOfScope.values.hospitalDrugCode))).total,0);
 evidence.checks.push('管理员列表/分页/总数与院方未删除正式目录一致；testMCP范围与旧版完全一致');
 evidence.checks.push('他企或无供货药品的详情/编码/搜索仅管理员可读；供应商伪造header无效');
 const selection={source:'HOSPITAL',instanceId:instance,drugId:outOfScope.drugId,platformItemId:null,catalogCategory:null};
 const download=await fetch(mcp+'/api/drug-catalog/export',{method:'POST',headers:{...headers,Authorization:'Bearer '+root.token,'Content-Type':'application/json'},body:JSON.stringify({selections:[selection]})});
 if(canExport){assert.equal(download.status,200);const bytes=Buffer.from(await download.arrayBuffer());assert.equal(bytes.subarray(0,2).toString(),'PK');fs.writeFileSync('output/admin-catalog-live-export-20261125.xlsx',bytes);}else{assert.equal(download.status,403);}
 const supplierExport=await api(mcp,'/api/drug-catalog/export',supplier.token,'POST',{selections:[selection]},headers);assert([403,404].includes(supplierExport.status));
 for(const path of [detailPath+'/contracts',`/api/spd-instances/${instance}/drugs/inventory`,`/api/spd-instances/${instance}/drug-submissions/edits/${outOfScope.drugId}`]){const r=await api(mcp,path,root.token,'GET',undefined,headers);assert.equal(r.status,403,'管理读取不得继承附件、库存或编辑范围: '+path);}
 evidence.checks.push(canExport?'管理员按独立导出权限导出正式目录':'root未配置独立导出权限，保留403，不因全量查看自动开放导出');
 evidence.checks.push('普通供应商越权导出拒绝；管理员未获得合同、库存或编辑资料权限');
 // Revoke via the normal management endpoint, verify live behavior, and restore only this exact grant.
 try{ok(await api(spd,'/api/v1/system/mcp-catalog-admins',hospital.token,'PUT',{...grant,enabled:false}));assert.equal((await api(mcp,detailPath,root.token,'GET',undefined,headers)).status,403);}
 finally{ok(await api(spd,'/api/v1/system/mcp-catalog-admins',hospital.token,'PUT',grant));}
 assert.equal((await catalog(root.token)).total,expected);evidence.checks.push('院方撤销管理授权立即生效，恢复后可读；没有添加供应商绑定或供货关系');
 evidence.adminCount=full.total;evidence.supplierCount=own.total;evidence.protectedDrugId=outOfScope.drugId;evidence.success=true;save();console.log(JSON.stringify(evidence,null,2));
}catch(error){evidence.success=false;evidence.error=error.message;save();console.error(error);process.exitCode=1;}
