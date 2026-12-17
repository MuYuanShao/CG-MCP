import {useState} from 'react';import {useQuery} from '@tanstack/react-query';
import {listHunanDrugs,hunanStatus} from '../../services/drugSource';
import {Button} from '../ui/button';import {Input} from '../ui/input';
export default function HunanDrugCatalog({ownerKey}:{ownerKey:string}){
 const[page,setPage]=useState(0),[search,setSearch]=useState(''),[keyword,setKeyword]=useState('');
 const status=useQuery({queryKey:['hunan-source',ownerKey,'status'],queryFn:hunanStatus,refetchInterval:10000});
 const data=useQuery({queryKey:['hunan-source',ownerKey,'catalog',page,keyword,status.data?.publishedRunId],queryFn:()=>listHunanDrugs(page,keyword)});
 return <section className="space-y-4" aria-label="湖南招采来源目录"><h2 className="text-lg font-semibold">湖南招采来源目录</h2>
 <p className="text-sm text-slate-500">来源为湖南省医药集中采购公开查询。此处保留官网原值，不等同已获院方准入或供应授权；采购价由实际采购维护。官网提示注射剂为单支价格，部分0价品规需企业与医院自主议价。</p>
 {status.isPending&&<p>正在加载来源状态…</p>}{status.isError&&<p role="alert">{status.error.message}</p>}
 {status.data&&<p role="status">{status.data.publishedRunId?'已发布完整来源目录':'尚无完整发布目录'}；本轮已读取 {status.data.readRows??0} / {status.data.totalRows??0} 条，页码 {Math.max(0,(status.data.nextPage??1)-1)} / {status.data.totalPages??0}{status.data.lastError?'；同步暂停：'+status.data.lastError:''}</p>}
 <form className="flex gap-3" onSubmit={e=>{e.preventDefault();setKeyword(search.trim());setPage(0);}}><Input aria-label="来源药品查询" placeholder="通用名或平台品规编码" value={search} onChange={e=>setSearch(e.target.value)}/><Button>查询来源药品</Button></form>
 {data.isPending&&<p>正在加载官网目录…</p>}{data.isError&&<div role="alert"><p>{data.error.message}</p><Button onClick={()=>void data.refetch()}>重试来源查询</Button></div>}
 {data.isSuccess&&<><p>共 {data.data.totalElements} 条</p><div className="overflow-x-auto rounded border"><table className="w-full whitespace-nowrap text-left text-sm"><thead><tr>{['交易编码','通用名','商品名','剂型','规格','包装数量','生产企业','医保编码','批准文号','官网价格','目录属性'].map(t=><th className="p-3" key={t}>{t}</th>)}</tr></thead><tbody>{data.data.content.map(row=><tr className="border-t" key={row.platformItemId+row.catalogCategory}>{(['platformItemId','genericName','tradeName','dosageForm','specification','minPackageQty','manufacturer','insuranceCode','approvalNo','listingPrice','catalogCategory']as const).map(k=><td className="p-3" key={k}>{row[k]||'未提供'}</td>)}</tr>)}</tbody></table></div>{data.data.content.length===0&&<p>当前没有已发布且符合查询条件的来源药品。</p>}<div className="flex gap-3"><Button variant="outline" disabled={page===0} onClick={()=>setPage(v=>v-1)}>来源上一页</Button><span>第{page+1}页</span><Button variant="outline" disabled={(page+1)*20>=data.data.totalElements} onClick={()=>setPage(v=>v+1)}>来源下一页</Button></div></>}
 </section>;
}
