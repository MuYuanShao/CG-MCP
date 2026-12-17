import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
const values=Object.fromEntries(fs.readFileSync(new URL('../../.env',import.meta.url),'utf8').split(/\r?\n/).filter(line=>/^[A-Z_]+=/.test(line)).map(line=>[line.slice(0,line.indexOf('=')),line.slice(line.indexOf('=')+1).trim()]));
const previous=JSON.parse(fs.readFileSync('output/drug-submission-live-evidence.json','utf8'));
const parent=previous.created.find(value=>value.pendingId===24);
if(!parent)throw new Error('Expected rejected fixture24 not recorded');
const base='http://localhost:18080/api/spd-instances/spd-z-local-drugs/drug-submissions';
const loginResponse=await fetch('http://localhost:18080/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json','x-api-key':values.APP_API_KEY},body:JSON.stringify({username:'testMCP',password:values.MCP_TEST_PASSWORD})});
const login=await loginResponse.json();if(!loginResponse.ok)throw new Error('Test login failed');
const headers={'Content-Type':'application/json','x-api-key':values.APP_API_KEY,Authorization:`Bearer ${login.data.token}`};
let checks=0;const evidence={parent,checks:[]};
async function request(path,body,key){const response=await fetch(base+path,{method:body?'POST':'GET',headers:{...headers,...(key?{'Idempotency-Key':key}:{})},...(body?{body:JSON.stringify(body)}:{})});return{status:response.status,body:await response.json()};}
function check(condition,name){if(!condition)throw new Error(name);checks++;evidence.checks.push(name);console.log('PASS: '+name);}
try {
  const original=await request(`/${parent.id}`);check(original.status===200&&original.body.data.businessStatus==='REJECTED','original remains rejected');
  check(original.body.data.rejectionReason==='审批驳回','original workflow rejection reason visible');
  const snapshot=(await request(`/${parent.id}/draft`)).body.data;
  const command={expectedRevision:snapshot.receipt.revision,draft:{...snapshot.draft,specification:'TEST-ONLY-RESUBMITTED'}};
  const staleKey=randomUUID();const stale=await request(`/${parent.id}/resubmissions`,{...command,expectedRevision:command.expectedRevision+1},staleKey);
  check(stale.status===409,'stale original revision rejected');
  check((await request(`/by-key/${staleKey}`)).status===404,'stale revision rolls back reserved child');
  const key=randomUUID();const created=await request(`/${parent.id}/resubmissions`,command,key);
  check(created.status===200,`resubmission accepted (HTTP ${created.status}: ${created.body.message})`);
  const child=created.body.data;evidence.child={key,id:child.id,pendingId:child.pendingId};
  check(child.parentSubmissionId===parent.id&&child.pendingId!==parent.pendingId&&child.businessStatus==='PENDING','new pending linked to original');
  const replay=await request(`/${parent.id}/resubmissions`,command,key);
  check(replay.status===200&&replay.body.data.id===child.id,'resubmission replay returns same child');
  const conflict=await request(`/${parent.id}/resubmissions`,{...command,draft:{...command.draft,purchasePrice:2}},key);
  check(conflict.status===409,'same resubmission key different draft rejected');
  const duplicate=await request(`/${parent.id}/resubmissions`,command,randomUUID());check(duplicate.status===409,'original cannot be resubmitted twice');
  const crossParent=await request(`/${previous.created[0].id}/resubmissions`,command,key);check(crossParent.status===409,'same key cannot target another original');
  const old=(await request(`/${parent.id}`)).body.data;
  check(old.pendingId===parent.pendingId&&old.businessStatus==='REJECTED'&&old.supersededBy===child.id,'old pending and rejection preserved');
  const history=(await request(`/${parent.id}/history`)).body.data;
  check(history.length===2&&history[0].pendingId===parent.pendingId&&history[1].pendingId===child.pendingId,'history preserves original and new pending');
  const oldDraft=(await request(`/${parent.id}/draft`)).body.data.draft;
  check(oldDraft.specification===snapshot.draft.specification,'original draft not overwritten');
  console.log(`Completed ${checks} live resubmission checks.`);
}finally{
  fs.writeFileSync('output/drug-resubmission-live-evidence.json',JSON.stringify(evidence,null,2));
  const cookie=loginResponse.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
  await fetch('http://localhost:18080/api/auth/logout',{method:'POST',headers:{...headers,Cookie:cookie}});
}
