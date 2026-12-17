import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
const evidence={checks:[]};
function check(ok,message){if(!ok)throw Error(message);evidence.checks.push(message);console.log('PASS: '+message);fs.writeFileSync('output/drug-contract-scheduler-evidence.json',JSON.stringify(evidence,null,2));}
function sql(query){const r=spawnSync('C:/Program Files/MySQL/MySQL Server 8.4/bin/mysql.exe',['--host=127.0.0.1','--port=3306','--user=pengrui','--database=zlspd','--default-character-set=utf8mb4','--batch','--skip-column-names'],{input:query,encoding:'utf8'});if(r.status!==0)throw Error('SQL failed: '+r.stderr);return r.stdout.trim();}
function mc(args,input){return spawnSync('docker',['exec',...(input?['-i']:[]),'dt-minio','mc',...args],{input,maxBuffer:2*1024*1024});}
function digest(bytes){return createHash('sha256').update(bytes).digest('hex');}
async function until(predicate,message){const deadline=Date.now()+95000;while(Date.now()<deadline){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,3000));}throw Error(message);}
if(!process.env.MYSQL_PWD)throw Error('MYSQL_PWD required');
const id=randomUUID(),key=`mcp-cleanup-test/${id}-invalid-test.pdf`,bucket='spd-contracts',missing='mcp-missing-'+randomUUID();
const fixture=JSON.parse(fs.readFileSync('output/drug-contract-live-evidence.json','utf8')).contracts[0];
const row=sql(`SELECT u.id,c.file_path FROM mcp_contract_upload u JOIN drug_contract c ON c.id=u.contract_id WHERE c.id=${Number(fixture.id)} AND u.cg_user_id=1003 AND c.file_name LIKE 'testMCP-%';`).split('\t');
if(row.length!==2)throw Error('Committed test contract missing');
const [committedId,committedKey]=row;
check(sql('SELECT COUNT(*) FROM mcp_contract_cleanup;')==='0','no pre-existing cleanup jobs touched');
const before=mc(['cat',`local/${bucket}/${committedKey}`]);if(before.status!==0)throw Error('Committed sample unavailable');
const created=mc(['pipe',`local/${bucket}/${key}`],fs.readFileSync('output/testMCP-invalid-test-specimen.pdf'));if(created.status!==0)throw Error('Orphan test object creation failed');
evidence.orphanUploadId=id;evidence.committedContractId=fixture.id;
try{
 sql(`INSERT INTO mcp_contract_cleanup(upload_id,bucket_name,object_key,created_at) VALUES('${id}','${missing}','${key}',DATE_SUB(NOW(),INTERVAL 6 MINUTE));`);
 sql(`INSERT INTO mcp_contract_cleanup(upload_id,bucket_name,object_key,created_at) SELECT u.id,'spd-contracts',c.file_path,DATE_SUB(NOW(),INTERVAL 6 MINUTE) FROM mcp_contract_upload u JOIN drug_contract c ON c.id=u.contract_id WHERE u.id='${committedId}';`);
 await until(()=>sql(`SELECT last_error FROM mcp_contract_cleanup WHERE upload_id='${id}';`)==='DELETE_FAILED','Scheduled failure was not retained; keep evidence for inspection');
 check(true,'running scheduler retained DELETE_FAILED after real missing-bucket failure');
 check(mc(['stat',`local/${bucket}/${key}`]).status===0,'orphan test file remains until correct storage target restored');
 check(sql(`SELECT COUNT(*) FROM mcp_contract_cleanup WHERE upload_id='${committedId}';`)==='0','running scheduler removed committed contract intent without deleting its file');
 sql(`UPDATE mcp_contract_cleanup SET bucket_name='spd-contracts' WHERE upload_id='${id}' AND last_error='DELETE_FAILED';`);
 await until(()=>sql(`SELECT COUNT(*) FROM mcp_contract_cleanup WHERE upload_id='${id}';`)==='0','Scheduled retry did not complete');
 check(mc(['stat',`local/${bucket}/${key}`]).status!==0,'running scheduler retried and removed only orphan test object');
 const after=mc(['cat',`local/${bucket}/${committedKey}`]);check(after.status===0&&digest(after.stdout)===digest(before.stdout),'committed contract preserved byte-for-byte after scheduled cleanup');
 check(sql('SELECT COUNT(*) FROM mcp_contract_cleanup;')==='0','cleanup queue empty after real scheduled recovery');
 evidence.completed=true;
}finally{
 fs.writeFileSync('output/drug-contract-scheduler-evidence.json',JSON.stringify(evidence,null,2));
 // 唯一对象键仅属于本次测试，不触及其他合同。失败任务保留供核实。
 if(evidence.completed)mc(['rm',`local/${bucket}/${key}`]);
}
