import fs from 'node:fs';
import assert from 'node:assert/strict';
import {request} from '@playwright/test';
import {JSDOM} from 'jsdom';
const url='https://yycg.hnsggzy.com/HomePage/DrugInformationQuery.aspx';
const limit=Number(process.env.HUNAN_PAGE_LIMIT||'2000');
const dir='output/hunan-catalog-20261123';fs.mkdirSync(dir,{recursive:true});
const client=await request.newContext({extraHTTPHeaders:{Referer:url},timeout:30000});
function parse(html){
 const doc=new JSDOM(html).window.document;
 const marker=doc.body.textContent.match(/当前\s*第\s*(\d+)\s*页\s*共\s*(\d+)\s*页\s*计\s*(\d+)\s*条/);assert(marker,'未返回正常目录分页，停止采集');
 const table=[...doc.querySelectorAll('table')].find(t=>t.querySelector('th')?.textContent?.trim()==='交易编码');assert(table);
 const names=['platformItemId','genericName','tradeName','dosageForm','specification','minPackageQty','manufacturer','insuranceCode','approvalNo','listingPrice','catalogCategory'];
 const rows=[...table.querySelectorAll('tr')].filter(tr=>tr.querySelector('td')).map(tr=>{const cells=[...tr.querySelectorAll('td')];assert.equal(cells.length,names.length);return Object.fromEntries(cells.map((cell,i)=>[names[i],cell.getAttribute('title')??cell.textContent.trim()]));});
 const form={};for(const element of doc.querySelector('form').elements){if(element.name&&!['submit','button'].includes(element.type))form[element.name]=element.value;}
 doc.defaultView.close();
 return {page:Number(marker[1]),pages:Number(marker[2]),total:Number(marker[3]),rows,form};
}
try{
 let response=await client.get(url);assert(response.ok());let current=parse(await response.text());
 const evidence={startedAt:new Date().toISOString(),url,pages:current.pages,total:current.total,completedPages:0,rows:0,complete:false};
 const file=dir+'/rows.jsonl';fs.writeFileSync(file,'');
 while(true){
  fs.appendFileSync(file,current.rows.map(row=>JSON.stringify(row)).join('\n')+'\n');
  evidence.completedPages=current.page;evidence.rows+=current.rows.length;evidence.updatedAt=new Date().toISOString();
  evidence.complete=current.page===current.pages&&evidence.rows===current.total;fs.writeFileSync(dir+'/status.json',JSON.stringify(evidence,null,2));
  if(current.page%100===0||current.page===1||evidence.complete)console.log(JSON.stringify(evidence));
  if(current.page>=Math.min(current.pages,limit))break;
  await new Promise(resolve=>setTimeout(resolve,500));
  response=await client.post(url,{form:{...current.form,__EVENTTARGET:'pager1',__EVENTARGUMENT:String(current.page+1)}});assert(response.ok());
  const next=parse(await response.text());assert.equal(next.page,current.page+1);assert.equal(next.total,evidence.total,'来源总量变化，请重启全量核对');current=next;
 }
}finally{await client.dispose();}
