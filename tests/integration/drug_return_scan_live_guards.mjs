import fs from 'node:fs';
import assert from 'node:assert/strict';
const q=value=>"'"+String(value).replaceAll("'","''")+"'";
const parts=fs.readFileSync(new URL('./sql/return-scan-owned-negative.sql',import.meta.url),'utf8').split(/^-- case: ([a-z-]+)\s*$/m);
const cases=Object.fromEntries(Array.from({length:(parts.length-1)/2},(_,i)=>[parts[i*2+1],parts[i*2+2]]));

/** 只向本轮正常入库的测试码/退货单临时注入错误身份，严格恢复后才允许正常出库。 */
export async function verifyLiveReturnScanGuards({api,sql,drug,state,returnOrder,save,pass}) {
  assert.equal(drug.id,55);assert.equal(drug.code,'YP00068');
  assert(/^TEST-INVALID-HOSPITAL-[a-f0-9]{8}$/.test(state.marker));assert(/^\d{20}$/.test(state.traceCode));assert(Number.isSafeInteger(returnOrder.id));
  assert.equal(Number(sql(`SELECT COUNT(*) FROM drug_dict WHERE id=57 AND deleted=0`)),1,'必须存在已核实的另一测试品规');
  const values={traceCode:q(state.traceCode),marker:q(state.marker),returnId:String(returnOrder.id),injectedDrugId:'NULL'};
  function mutate(name){const statement=cases[name].replace(/\{\{([A-Za-z]+)\}\}/g,(_,key)=>{assert(key in values);return values[key];});assert.equal(Number(sql(statement)),1,name+'必须恰好影响本轮1条测试记录');}
  function snapshot(){return JSON.parse(sql(`SELECT JSON_OBJECT('traceStatus',(SELECT status FROM trace_code_lifecycle WHERE trace_code=${values.traceCode}),
    'returnStatus',(SELECT status FROM return_order WHERE id=${values.returnId}),
    'items',(SELECT COUNT(*) FROM return_order_item WHERE return_id=${values.returnId}),
    'outboundLogs',(SELECT COUNT(*) FROM trace_code_status_log WHERE trace_code=${values.traceCode} AND to_status='BACK_SUPPLIER'),
    'quantity',(SELECT quantity FROM inventory WHERE drug_id=55 AND batch_no=${q(state.batch)}))`));}
  const initial=snapshot();assert.deepEqual(initial,{traceStatus:'IN_STOCK',returnStatus:'APPROVED',items:0,outboundLogs:0,quantity:1});
  state.liveReturnScanGuards=[];save();
  for(const scenario of [{name:'不同品规实码',target:'trace',injected:'57'},{name:'实码缺少品规',target:'trace',injected:'NULL'},{name:'退货单缺少品规',target:'order',injected:'NULL'}]) {
    values.injectedDrugId=scenario.injected;mutate(scenario.target+'-inject');
    try {
      await assert.rejects(()=>api('/return/orders/'+returnOrder.id+'/scan?traceCode='+state.traceCode,'POST'),/追溯码与退货单品规不一致或缺少品规标识，不能退货出库/);
    } finally { mutate(scenario.target+'-restore'); }
    assert.deepEqual(snapshot(),initial,scenario.name+'不得改写实码、库存或退货明细');
    assert.equal(Number(sql(`SELECT drug_id FROM trace_code_lifecycle WHERE trace_code=${values.traceCode}`)),55);
    assert.equal(Number(sql(`SELECT drug_id FROM return_order WHERE id=${values.returnId}`)),55);
    state.liveReturnScanGuards.push({scenario:scenario.name,rejected:true,identityRestored:true,businessStateUnchanged:true});save();
  }
  pass('重启后日常接口拦截错品规及两种缺失品规，三项均无库存/实码/明细变化');
}
