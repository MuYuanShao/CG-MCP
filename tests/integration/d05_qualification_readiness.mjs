import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mcpRead,spdRead} from './master_live_support.mjs';
const out='output/d05',isolated='zlspd_display_upgrade_20261008';
const evidence={date:'2026-11-26',sharedBusinessWrites:false,passed:false};
const read=file=>fs.readFileSync(path.join(out,file),'utf8');
const count=file=>{const text=read(file);assert.match(text,/\[\s*0 tests failed\s*\]/);assert.match(text,/\[\s*0 tests skipped\s*\]/);return Number(text.match(/\[\s*(\d+) tests successful\s*\]/)[1]);};
const sum=sql=>Number(spdRead(`SELECT (${sql})`));
try{
 evidence.sharedVersions={mcp:Number(mcpRead('SELECT MAX(CAST(version AS UNSIGNED)) FROM flyway_schema_history WHERE success=1')),spd:Number(spdRead('SELECT MAX(CAST(version AS UNSIGNED)) FROM flyway_schema_history WHERE success=1'))};assert.equal(evidence.sharedVersions.mcp,46);assert([229,232].includes(evidence.sharedVersions.spd));
 evidence.isolatedVersion=Number(spdRead(`SELECT MAX(CAST(version AS UNSIGNED)) FROM ${isolated}.flyway_schema_history WHERE success=1`));assert.equal(evidence.isolatedVersion,232);
 evidence.isolatedRemainingRows={};for(const [label,table,where] of [['scope','supplier_drug_scope_review','supplier_id=98121'],['scopeHistory','supplier_drug_scope_history','supplier_id=98121'],['certification','supplier_certification_policy','supplier_id=98121'],['certificationHistory','supplier_certification_policy_history','supplier_id=98121'],['testContracts','drug_contract',"file_name LIKE 'D05%'"],['testLicenses','supplier_license',"license_no LIKE 'D05%'"],['testRegistration','drug_product_license',"license_no LIKE 'D05%'"],['testSupplier','supplier','id=98121']]){const n=sum(`SELECT COUNT(*) FROM ${isolated}.${table} WHERE ${where}`);assert.equal(n,0,label+' test residue');evidence.isolatedRemainingRows[label]=n;}
 evidence.tests={mcp:count('mcp-tests.log'),spdUnit:count('spd-unit.log'),spdD05:count('spd-integration.log'),spdPriorRegression:count('spd-prior-regression.log')};const ui=read('ui-tests.log');assert.match(ui,/Test Files\s+23 passed/);evidence.tests.frontend=Number(ui.match(/Tests\s+(\d+) passed/)[1]);evidence.totalTests=Object.values(evidence.tests).reduce((a,b)=>a+b,0);
 for(const name of ['typecheck.log','spd-typecheck.log'])assert.equal(read(name).trim(),'');for(const name of ['mcp-build.log','spd-build.log'])assert.match(read(name),/built in/);assert.match(read('mcp-compile.log'),/BUILD SUCCESS/);assert.match(read('dependencies.log'),/BUILD SUCCESSFUL/);evidence.buildsAndTypesPassed=true;
 evidence.browser=JSON.parse(read('browser-evidence.json'));assert(evidence.browser.passed);assert.equal(evidence.browser.realBusinessWrites.length,0);assert.equal(evidence.browser.pageErrors.length,0);
 const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');evidence.appliedSpdFiles=[];function compare(directory){for(const entry of fs.readdirSync(directory,{withFileTypes:true})){const file=path.join(directory,entry.name);if(entry.isDirectory())compare(file);else{const target=path.join('D:/spd-Z-deploy/spd-Z-deploy/backend/trace-service/src',path.relative('output/d05/spd',file));assert.equal(hash(file),hash(target),file);evidence.appliedSpdFiles.push(path.relative('output/d05/spd',file).replaceAll('\\','/'));}}}compare('output/d05/spd');
 for(const [name,target] of [['SupplierDrugScopeDialog.vue','components/license/SupplierDrugScopeDialog.vue'],['supplierDrugScope.ts','services/supplierDrugScope.ts'],['LicenseManagement.vue','views/LicenseManagement.vue']])assert.equal(hash(path.join(out,'spd-ui',name)),hash(path.join('D:/spd-Z-deploy/spd-Z-deploy/web-vue/src',target)));
 assert.equal(hash(path.join(out,'DrugContract.java')),hash('D:/spd-Z-deploy/spd-Z-deploy/backend/common-shared/src/main/java/com/zlspd/shared/domain/DrugContract.java'));evidence.sourceCopiesVerified=true;
 evidence.completionScope='development-and-automated-acceptance';evidence.dailyRestartRequired=['MCP后端：18080','SPD-Z trace-service：8080'];
 if(fs.existsSync(path.join(out,'restart-api-evidence.json'))&&fs.existsSync(path.join(out,'restart-browser-evidence.json'))){const api=JSON.parse(read('restart-api-evidence.json')),browser=JSON.parse(read('restart-browser-evidence.json'));evidence.dailyRuntime={readChecksPassed:api.functionalReadsPassed===true,browserPassed:browser.passed===true,errorStatusesPassed:api.passed===true,versions:api.versions,catalogCount:api.catalogCount,scopeStates:api.scopeStates,certification:api.certification,businessWrites:false,invalidHistoryPageStatuses:api.invalidHistoryPageStatuses};if(api.functionalReadsPassed&&browser.passed)evidence.dailyRestartRequired=api.passed?[]:['SPD-Z trace-service：8080（院方核验/认证400/404/409错误状态补丁）'];}
 evidence.migrations={mcp:[],spd:['V230','V231','V232'],sharedApplied:evidence.sharedVersions.spd===232};
 evidence.passed=true;
}catch(error){evidence.error=error.message;process.exitCode=1;}
fs.writeFileSync(path.join(out,'final-evidence.json'),JSON.stringify(evidence,null,2));console.log(JSON.stringify(evidence,null,2));
