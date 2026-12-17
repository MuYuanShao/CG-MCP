import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {env,api,ok,mcpRead,spdRead} from './master_live_support.mjs';

// 只读核验日常重启后的真实接口；除登录外没有POST，也不拦截/伪造API读取。
const evidence={date:'2026-11-26',interceptedReads:false,businessWrites:false,checks:[],passed:false};
const origin='http://localhost:17173',headers={Origin:origin,'X-API-KEY':env.APP_API_KEY};
const read=(path,token)=>api(origin,'/api'+path,token,'GET',undefined,headers).then(ok);
const exactId=value=>{assert.match(String(value),/^[1-9]\d*$/);if(BigInt(String(value))>9007199254740991n)assert.equal(typeof value,'string','长ID必须无损传递');return String(value);};
try{
 evidence.versions={mcp:Number(mcpRead('SELECT MAX(CAST(version AS UNSIGNED)) FROM flyway_schema_history WHERE success=1;')),spd:Number(spdRead('SELECT MAX(CAST(version AS UNSIGNED)) FROM flyway_schema_history WHERE success=1;'))};assert.deepEqual(evidence.versions,{mcp:46,spd:229});
 const root=ok(await api(origin,'/api/auth/login',null,'POST',{username:env.APP_ADMIN_USERNAME||'root',password:env.APP_ADMIN_PASSWORD||'admin123'},headers));
 const supplier=ok(await api(origin,'/api/auth/login',null,'POST',{username:'testMCP',password:env.MCP_TEST_PASSWORD},headers));
 const instances=await read('/spd-instances/drug-authorized',supplier.token);assert(instances.length>0);const instance=instances.find(i=>i.id==='spd-z-local-drugs')?.id??instances[0].id;evidence.instance=instance;
 const prefix='/spd-instances/'+encodeURIComponent(instance)+'/drugs';
 const metadata=await read(prefix+'/metadata',supplier.token),expected=JSON.parse(fs.readFileSync('output/d04/contract-metadata.json','utf8'));
 const byName=fields=>[...fields].sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
 for(const field of ['catalogFields','draftFields','codeMappingFields','codeMappingHistoryFields'])assert.deepEqual(byName(metadata[field]),byName(expected[field]),'日常服务字段契约未对齐：'+field);
 assert.equal(metadata.catalogTimeZone,'Asia/Shanghai');assert.match(metadata.dictionaryVersion,/^[a-f0-9]{64}$/);
 const version=createHash('sha256').update(JSON.stringify({catalogTimeZone:metadata.catalogTimeZone,schema:expected.contractVersion})).digest('hex');evidence.stableSchemaVersionLoaded=metadata.contractVersion===version;
 const purchase=metadata.draftFields.find(f=>f.name==='purchasePrice'),prep=metadata.draftFields.find(f=>f.name==='listingPricePrep');assert.equal(purchase.required,true);assert.equal(purchase.fraction,2);assert.equal(prep.fraction,4);
 evidence.fields={catalog:metadata.catalogFields.length,draft:metadata.draftFields.length,currentMapping:metadata.codeMappingFields.length,history:metadata.codeMappingHistoryFields.length};evidence.contractVersion=metadata.contractVersion;evidence.dictionaryVersion=metadata.dictionaryVersion;
 const enabled=Number(spdRead("SELECT COUNT(*) FROM sys_dict_item WHERE dict_type='PRODUCT_CATEGORY' AND status='ENABLED';"));assert.equal(metadata.draftProductCategoryOptions.length,enabled);evidence.enabledProductCategories=enabled;
 evidence.checks.push('真实testMCP登录，日常77/44/16/16字段与D04编译契约逐项相同，金额/必填/时区/版本及全部启用类别正确');
 async function rows(token){const first=await read('/drug-catalog?origin=HOSPITAL',token),rows=[...first.records];for(let page=1;page<Math.ceil(first.total/20);page++)rows.push(...(await read('/drug-catalog?origin=HOSPITAL&page='+page,token)).records);assert.equal(rows.length,first.total);return {page:first,rows};}
 const own=await rows(supplier.token),all=await rows(root.token);assert.equal(own.page.hospitalScope,'SUPPLIER');assert.equal(all.page.hospitalScope,'ADMIN');assert(all.rows.length>=own.rows.length);evidence.catalogCounts={supplier:own.rows.length,administrator:all.rows.length};
 const expectedIds=new Set(spdRead('SELECT CAST(id AS CHAR) FROM drug_dict WHERE deleted=0;').split(/\r?\n/));assert.deepEqual(new Set(all.rows.map(r=>exactId(r.drugId))),expectedIds);evidence.largeIdentifiers=all.rows.filter(r=>BigInt(exactId(r.drugId))>9007199254740991n).length;
 assert(own.rows.length>0);const eligible=own.rows.filter(r=>r.instanceId===instance);const sampleId=spdRead('SELECT CAST(d.id AS CHAR) FROM drug_dict d WHERE d.id IN ('+eligible.map(r=>exactId(r.drugId)).join(',')+') ORDER BY (SELECT COUNT(*) FROM code_mapping_history h WHERE h.drug_id=d.id) DESC,(SELECT COUNT(*) FROM code_mapping c WHERE c.drug_id=d.id) DESC,d.id LIMIT 1;');const sample=eligible.find(r=>exactId(r.drugId)===sampleId);assert(sample);const id=exactId(sample.drugId),detail=await read(prefix+'/'+id,supplier.token);assert.equal(exactId(detail.id),id);
 const form=await read('/spd-instances/'+encodeURIComponent(instance)+'/drug-submissions/edits/'+id,supplier.token);assert.equal(form.metadata.contractVersion,metadata.contractVersion);assert.equal(form.metadata.draftFields.length,44);assert.match(form.expectedHash,/^[a-f0-9]{64}$/);
 const current=await read(prefix+'/'+id+'/code-mappings',supplier.token);for(const row of current)for(const field of metadata.codeMappingFields)assert(Object.hasOwn(row,field.name),'映射缺少字段：'+field.name);
 const history=await read(prefix+'/'+id+'/code-mappings/history?page=0&size=20',supplier.token);assert(Array.isArray(history.content));assert.equal(history.page,0);assert.equal(history.size,20);assert(history.content.length<=20);for(const row of history.content)for(const field of metadata.codeMappingHistoryFields)assert(Object.hasOwn(row,field.name),'历史缺少字段：'+field.name);
 const actualHistoryCount=Number(spdRead('SELECT COUNT(*) FROM code_mapping_history WHERE drug_id='+id+';'));assert.equal(history.totalElements,actualHistoryCount);if(actualHistoryCount>20){const last=await read(prefix+'/'+id+'/code-mappings/history?page='+Math.floor((actualHistoryCount-1)/20)+'&size=20',supplier.token);assert(last.content.length>0);}
 evidence.sample={drugId:id,hospitalDrugCode:sample.values.hospitalDrugCode,currentMappings:current.length,historyRows:history.totalElements,pendingEdit:form.pending};
 if(supplier.permissions.includes('drugs:export')){
  const response=await fetch(origin+'/api'+prefix+'/export',{headers:{...headers,Authorization:'Bearer '+supplier.token},signal:AbortSignal.timeout(20000)});assert.equal(response.status,200,'真实授权导出失败');const bytes=Buffer.from(await response.arrayBuffer());assert.equal(bytes.subarray(0,2).toString(),'PK');assert(bytes.length<=10*1024*1024);fs.writeFileSync('output/d04/restart-authorized.xlsx',bytes);evidence.legacyExport={available:true,bytes:bytes.length,expectedRows:eligible.length,expectedIds:eligible.map(r=>exactId(r.drugId))};
 }else evidence.legacyExport={available:false,reason:'当前testMCP无独立导出权限，不借用管理员身份导出本人范围'};
 const invalid=await api(origin,'/api'+prefix+'/'+id+'/code-mappings/history?page=-1&size=20',supplier.token,'GET',undefined,headers);assert.equal(invalid.status,400);
 evidence.checks.push('本人真实药品详情、44字段编辑表单、完整当前编码及历史接口可读；历史总数等于数据库，非法分页400；管理员目录长ID与院方主键逐条一致');
 const ownKeys=new Set(own.rows.map(r=>r.key));const foreign=all.rows.find(r=>r.instanceId===instance&&!ownKeys.has(r.key));assert(foreign,'需要现有其他供货范围验证隔离');const foreignId=exactId(foreign.drugId);
 const adminHistory=await read(prefix+'/'+foreignId+'/code-mappings/history?page=0&size=20',root.token);assert(Array.isArray(adminHistory.content));
 for(const suffix of ['','/code-mappings','/code-mappings/history?page=0&size=20']){const denied=await api(origin,'/api'+prefix+'/'+foreignId+suffix,supplier.token,'GET',undefined,{...headers,'x-admin':'true','x-mcp-user':'1002'});assert([403,404].includes(denied.status));}
 evidence.checks.push('管理员真实医院范围可读其他药品历史；testMCP详情/映射/历史仍拒绝越权，伪造身份头无效');
 const hospital=ok(await api('http://localhost:5173','/api/v1/auth/login',null,'POST',{username:'admin',password:'admin123'},{Origin:'http://localhost:5173'}));const notices=ok(await api('http://localhost:5173','/api/v1/drug-catalog/source-notices?page=0',hospital.token,'GET',undefined,{Origin:'http://localhost:5173'}));evidence.sourceNotices=notices.total;
 evidence.checks.push('院方日常登录及来源提醒查询正常；没有申报、审批、修改字典或启动同步');evidence.functionalReadChecksPassed=true;evidence.passed=evidence.stableSchemaVersionLoaded;
 if(!evidence.passed){evidence.restartRequired=['SPD-Z trace-service（契约版本稳定性修复）'];process.exitCode=1;}
}catch(error){evidence.error=error.message;process.exitCode=1;}
finally{fs.writeFileSync('output/d04/restart-api-evidence.json',JSON.stringify(evidence,null,2));console.log(JSON.stringify(evidence,null,2));}
