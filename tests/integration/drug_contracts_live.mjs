import fs from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
const values=Object.fromEntries(fs.readFileSync(new URL('../../.env',import.meta.url),'utf8').split(/\r?\n/).filter(line=>/^[A-Z_]+=/.test(line)).map(line=>[line.slice(0,line.indexOf('=')),line.slice(line.indexOf('=')+1).trim()]));
const bytes=fs.readFileSync('output/testMCP-invalid-test-specimen.pdf');
const host='http://localhost:18080',root=`${host}/api/spd-instances/spd-z-local-drugs/drugs/49/contracts`;
const name='testMCP-无效联调合同样张.pdf',expiry='2027-11-05';
let token='',cookie='',checks=0;const evidence={contracts:[],attempts:[],checks:[]};
async function get(path){const response=await fetch(path,{headers:{'x-api-key':values.APP_API_KEY,Authorization:`Bearer ${token}`}});return{status:response.status,body:await response.json()};}
async function upload(key,body=bytes,date=expiry,drug=49){const form=new FormData();form.append('file',new File([body],name,{type:'application/pdf'}));form.append('expiryDate',date);
  const response=await fetch(`${host}/api/spd-instances/spd-z-local-drugs/drugs/${drug}/contracts/uploads`,{method:'POST',headers:{'x-api-key':values.APP_API_KEY,Authorization:`Bearer ${token}`,'Idempotency-Key':key},body:form});return{status:response.status,body:await response.json()};}
function check(condition,message){if(!condition)throw new Error(message);checks++;evidence.checks.push(message);console.log('PASS: '+message);}
try{
  const response=await fetch(`${host}/api/auth/login`,{method:'POST',headers:{'Content-Type':'application/json','x-api-key':values.APP_API_KEY},body:JSON.stringify({username:'testMCP',password:values.MCP_TEST_PASSWORD})});
  const login=await response.json();check(response.ok&&login.data.permissions.includes('drugs:contracts:upload'),'explicit contract upload permission');
  token=login.data.token;cookie=response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
  const key=randomUUID();evidence.attempts.push({key,drugId:49,fileName:name,expiryDate:expiry,sha256:createHash('sha256').update(bytes).digest('hex')});
  fs.writeFileSync('output/drug-contract-live-evidence.json',JSON.stringify(evidence,null,2));
  const created=await upload(key);check(created.status===200,`upload accepted (HTTP ${created.status}: ${created.body.message})`);
  const receipt=created.body.data;check(receipt.accepted&&receipt.available&&receipt.contractId,'contract saved with ownership');evidence.contracts.push({key,id:receipt.contractId,uploadId:receipt.id});
  const replay=await upload(key);check(replay.status===200&&replay.body.data.contractId===receipt.contractId,'same upload key returns same contract');
  check((await upload(key,bytes,'2028-11-05')).status===409,'same key different metadata rejected');
  check((await upload(key,Buffer.concat([bytes,Buffer.from('\nTEST-CHANGED')]))).status===409,'same key different bytes rejected');
  check((await upload(key,bytes,expiry,50)).status===409,'same key different drug rejected');
  const lookup=await get(`${root}/uploads/by-key/${key}`);check(lookup.status===200&&lookup.body.data.contractId===receipt.contractId,'original upload key lookup');
  const listing=await get(root);check(listing.status===200&&listing.body.data.some(item=>item.id===receipt.contractId),'owned contract appears in list');
  check(!JSON.stringify(listing.body.data).includes('filePath')&&!JSON.stringify(listing.body.data).includes('file_path'),'no storage path in metadata');
  const download=await fetch(`${root}/${receipt.contractId}/content`,{headers:{'x-api-key':values.APP_API_KEY,Authorization:`Bearer ${token}`}});
  const downloaded=Buffer.from(await download.arrayBuffer());check(download.ok&&createHash('sha256').update(downloaded).digest('hex')===createHash('sha256').update(bytes).digest('hex'),'download bytes exactly match original');
  check(download.headers.get('cache-control')==='no-store'&&download.headers.get('content-disposition')?.includes('attachment'),'safe download response headers');
  const invalidKey=randomUUID();check((await upload(invalidKey,Buffer.from('<html>not a PDF</html>'))).status===400,'wrong file magic rejected');
  check((await get(`${root}/uploads/by-key/${invalidKey}`)).status===404,'invalid file leaves no result');
  const parallelKey=randomUUID();evidence.attempts.push({key:parallelKey,drugId:49,fileName:name,expiryDate:expiry,sha256:createHash('sha256').update(bytes).digest('hex')});
  fs.writeFileSync('output/drug-contract-live-evidence.json',JSON.stringify(evidence,null,2));
  const parallel=await Promise.all([upload(parallelKey),upload(parallelKey)]);
  evidence.parallelResponses=parallel;
  check(parallel.every(value=>value.status===200)&&parallel[0].body.data.contractId===parallel[1].body.data.contractId,'concurrent upload creates one contract');
  evidence.contracts.push({key:parallelKey,id:parallel[0].body.data.contractId,uploadId:parallel[0].body.data.id});
  check((await get(`${host}/api/spd-instances/spd-z-local-drugs/drugs/1/contracts`)).status===404,'hidden drug contract list rejected');
  check((await get(`${root}/999999/content`)).status===404,'unknown contract rejected');
  console.log(`Completed ${checks} live contract checks.`);
}finally{
  fs.writeFileSync('output/drug-contract-live-evidence.json',JSON.stringify(evidence,null,2));
  if(token)await fetch(`${host}/api/auth/logout`,{method:'POST',headers:{'Content-Type':'application/json','x-api-key':values.APP_API_KEY,Authorization:`Bearer ${token}`,Cookie:cookie}});
}
