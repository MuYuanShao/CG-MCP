import fs from 'node:fs';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mcpRead,spdRead} from './master_live_support.mjs';

// 最终证据仅SELECT；不执行迁移、写入、清理业务或启停服务。
const evidence={date:'2026-11-26',sharedWrites:false,newMigrations:false,passed:false};
try{
 evidence.sharedVersions={mcp:Number(mcpRead('SELECT MAX(CAST(version AS UNSIGNED)) FROM flyway_schema_history WHERE success=1;')),spd:Number(spdRead('SELECT MAX(CAST(version AS UNSIGNED)) FROM flyway_schema_history WHERE success=1;'))};
 assert.equal(evidence.sharedVersions.mcp,46);assert.equal(evidence.sharedVersions.spd,229);
 const yaml=fs.readFileSync('D:/spd-Z-deploy/spd-Z-deploy/backend/trace-service/src/main/resources/application.yml','utf8');
 const queries="SELECT DATABASE(); SELECT COUNT(*) FROM drug_dict WHERE generic_name LIKE 'D04%'; SELECT COUNT(*) FROM drug_dict_pending WHERE generic_name LIKE 'D04%'; SELECT COUNT(*) FROM mcp_drug_submission WHERE submission_key LIKE 'd04%'; SELECT COUNT(*) FROM mcp_drug_edit_request WHERE submission_key LIKE 'd04%'; SELECT COUNT(*) FROM sys_dict_item WHERE dict_code IN ('D04_ACTIVE_UNUSED','D04_DISABLED'); SELECT COUNT(*) FROM code_mapping_history WHERE operator_id='D04-TEST-OPERATOR';";
 const result=spawnSync('mysql.exe',['--host=127.0.0.1','--port=3306','--user='+yaml.match(/\$\{DB_USER:([^}]+)\}/)[1],'--database=zlspd_display_upgrade_20261008','--batch','--raw','--skip-column-names','--default-character-set=utf8mb4'],{input:queries,encoding:'utf8',windowsHide:true,env:{...process.env,MYSQL_PWD:yaml.match(/\$\{DB_PASSWORD:([^}]+)\}/)[1]}});
 assert.equal(result.status,0,'独立库只读核对失败');const rows=result.stdout.trim().split(/\r?\n/);assert.equal(rows.shift(),'zlspd_display_upgrade_20261008');evidence.isolatedRemainingD04Rows=rows.map(Number);assert(evidence.isolatedRemainingD04Rows.every(n=>n===0));
 const counts={};for(const [name,file] of Object.entries({mcp:'mcp-tests.log',spdUnit:'spd-unit.log',spdIntegration:'spd-integration.log',spdD03Regression:'spd-regression.log'})){
  const log=fs.readFileSync('output/d04/'+file,'utf8');assert.match(log,/0 tests failed/);assert.match(log,/0 tests skipped/);const count=Number(log.match(/(\d+) tests successful/)[1]);counts[name]=count;
 }
 const ui=fs.readFileSync('output/d04/ui-tests.log','utf8');assert.match(ui,/Tests\s+131 passed \(131\)/);counts.frontend=131;evidence.tests=counts;evidence.totalTests=Object.values(counts).reduce((a,b)=>a+b,0);assert.equal(evidence.totalTests,255);
 const browser=JSON.parse(fs.readFileSync('output/d04/browser-evidence.json','utf8'));assert.equal(browser.passed,true);assert.equal(browser.businessWrites.length,0);assert.equal(browser.pageErrors.length,0);evidence.browser={passed:true,readFixtures:true,businessWrites:0,pageErrors:0};
 for(const file of ['typecheck-final.log','spd-typecheck.log'])assert.equal(fs.readFileSync('output/d04/'+file,'utf8').trim(),'');for(const file of ['mcp-build.log','spd-build.log'])assert.match(fs.readFileSync('output/d04/'+file,'utf8'),/built in/);
 const meta=JSON.parse(fs.readFileSync('output/d04/contract-metadata.json','utf8'));evidence.fields={catalog:meta.catalogFields.length,draft:meta.draftFields.length,currentMapping:meta.codeMappingFields.length,history:meta.codeMappingHistoryFields.length};
 const ts=fs.readFileSync('app/services/drugCatalogFields.ts','utf8').split('export const')[0];const missing=meta.catalogFields.map(f=>f.name).filter(name=>!new RegExp('\\b'+name+'\\?:').test(ts));assert.deepEqual(missing,[]);evidence.missingFrontendFields=missing;
 const source='output/d04/spd',target='D:/spd-Z-deploy/spd-Z-deploy/backend/trace-service/src';const java=fs.readdirSync(source+'/main/java/com/zlspd/trace/integration/mcp').filter(f=>f.endsWith('.java'));for(const file of java)assert.equal(fs.readFileSync(source+'/main/java/com/zlspd/trace/integration/mcp/'+file,'utf8'),fs.readFileSync(target+'/main/java/com/zlspd/trace/integration/mcp/'+file,'utf8'));evidence.appliedSpdFiles=java;
 evidence.buildsAndTypesPassed=true;const live=JSON.parse(fs.readFileSync('output/d04/restart-api-evidence.json','utf8'));evidence.dailyRuntime={readChecksPassed:live.functionalReadChecksPassed,stableSchemaVersionLoaded:live.stableSchemaVersionLoaded,browserPassed:JSON.parse(fs.readFileSync('output/d04/restart-browser-evidence.json','utf8')).passed,exportPassed:JSON.parse(fs.readFileSync('output/d04/restart-export-evidence.json','utf8')).passed};evidence.dailyRestartRequired=live.restartRequired??[];evidence.passed=true;
}catch(error){evidence.error=error.message;process.exitCode=1;}
finally{fs.writeFileSync('output/d04/final-evidence.json',JSON.stringify(evidence,null,2));console.log(JSON.stringify(evidence,null,2));}
