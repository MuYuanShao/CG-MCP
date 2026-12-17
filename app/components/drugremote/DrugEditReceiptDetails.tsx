import type {DrugEditReceipt} from '../../services/unifiedDrugCatalog';
import {drugFieldLabels} from '../../services/drugCatalogFields';

export default function DrugEditReceiptDetails({value}:{value:DrugEditReceipt}){
 return <div className="space-y-2 break-all text-sm"><p>申请人：{value.applicantId??'未提供'}；提交时间：{value.createdAt??'未提供'}；基线版本：{value.baseHash??'未提供'}</p>
  {value.decidedAt&&<p>处理人：{value.decidedBy??'未提供'}；处理时间：{value.decidedAt}；处理说明：{value.decisionDetail??'未提供'}</p>}
  {value.changes&&<div className="overflow-x-auto"><table className="w-full text-left"><caption>本次修改资料</caption><thead><tr><th>字段</th><th>申请时原值</th><th>申请值</th></tr></thead><tbody>{Object.entries(value.changes).map(([key,item])=><tr key={key}><th>{drugFieldLabels[key]??key}</th><td>{value.beforeValues?String(value.beforeValues[key]??'未维护'):'历史申请未保存原值'}</td><td>{String(item??'未维护')}</td></tr>)}</tbody></table></div>}
 </div>;
}
