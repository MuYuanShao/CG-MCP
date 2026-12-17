import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { requestBlob, requestJson } from '../../lib/api';
import { useFeedback } from '../AppFeedback';
import { Button } from '../ui/button';

interface Details { agreementName:string; contacts:{name:string|null;phone:string|null}[] }
export default function SupplierAgreement({id,ownerKey,readOnly,onSelect}:{
  id?:number; ownerKey:string; readOnly:boolean; onSelect:(file?:File)=>void;
}) {
  const {notify}=useFeedback();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const base='/master-data/suppliers/'+id;
  const query=useQuery({queryKey:['supplier-details',ownerKey,id],enabled:!!id,
    queryFn:async()=>(await requestJson<Details>(base+'/details')).data});
  async function download(){
    try {
      const {blob,fileName}=await requestBlob(base+'/agreement');
      const url=URL.createObjectURL(blob), link=document.createElement('a');
      link.href=url;link.download=fileName||'供应协议.pdf';link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    } catch(e){notify.error(e instanceof Error?e.message:'下载失败')}
  }
  return <section className="space-y-3 rounded border p-3">
    <h3>供应协议</h3>
    {id&&query.isPending&&<p>正在加载协议资料…</p>}
    {query.isError&&<p role="alert">{query.error.message}</p>}
    {query.data?.agreementName?<Button variant="outline" onClick={download}>下载 {query.data.agreementName}</Button>:query.isSuccess&&<p>尚未上传供应协议</p>}
    {!readOnly&&<div className="space-y-2">
      <p className="text-sm">供应协议仅支持 PDF（最多 10 MB）</p>
      <input ref={fileInputRef} hidden type="file" accept=".pdf,application/pdf" onChange={event=>{
        const file = event.target.files?.[0];
        if (file && (!file.name.toLowerCase().endsWith('.pdf') || file.size > 10 * 1024 * 1024)) {
          notify.error('请选择不超过 10 MB 的 PDF 文件');
          event.target.value = '';
          setFileName('');
          onSelect();
          return;
        }
        setFileName(file?.name ?? '');
        onSelect(file);
      }}/>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" onClick={() => fileInputRef.current?.click()}>选择文件</Button>
        <span className="min-w-0 break-all text-sm" aria-live="polite">{fileName || '未选择文件'}</span>
      </div>
    </div>}
    {readOnly&&query.data&&<><h3>联系人及联系电话</h3>{query.data.contacts.length?
      <table className="w-full text-left"><thead><tr><th>联系人</th><th>联系电话</th></tr></thead><tbody>{query.data.contacts.map((c,i)=><tr key={i}><td>{c.name||'未填写姓名'}</td><td>{c.phone||'未填写电话'}</td></tr>)}</tbody></table>:<p>暂无联系人</p>}</>}
  </section>;
}
