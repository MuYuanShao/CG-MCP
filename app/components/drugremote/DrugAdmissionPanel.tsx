import LicenseApplications from './LicenseApplications';
import {useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {getAdmissionLicenses,getDrugAdmission,getDrugCapabilities} from '../../services/drugRemote';
import type {DrugIdentifier} from '../../services/drugCatalogFields';
import {Button} from '../ui/button';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '../ui/dialog';
import DrugContracts from './DrugContracts';

export default function DrugAdmissionPanel({instance,id,ownerKey}:{instance:string;id:DrugIdentifier;ownerKey:string}){
 const [contractsOpen,setContractsOpen]=useState(false);
 const [applicationsOpen,setApplicationsOpen]=useState(false);
 const [licensesOpen,setLicensesOpen]=useState(false),[licensePage,setLicensePage]=useState(0);
 const licenses=useQuery({queryKey:['qualification-licenses',ownerKey,instance,id,licensePage],
  queryFn:({signal})=>getAdmissionLicenses(instance,id,licensePage,signal),enabled:licensesOpen,retry:false});
 const admission=useQuery({queryKey:['drug-admission',ownerKey,instance,id],queryFn:({signal})=>getDrugAdmission(instance,id,signal),staleTime:0,retry:false});
 const capabilities=useQuery({queryKey:['drug-contract-capabilities',ownerKey,instance],queryFn:({signal})=>getDrugCapabilities(instance,signal),enabled:contractsOpen||applicationsOpen,staleTime:0,retry:false});
 const report=admission.isSuccess&&!admission.isFetching?admission.data:null;
 return <section aria-label="采购准入核验" className="space-y-3 border-t pt-4"><h3 className="font-medium">采购准入核验</h3>
  <p className="text-sm text-muted-foreground">由院方实时核验资质及供货资格。实际下单仍需院方校验数量、价格和到货效期；本页通过不代替订单审批。</p>
  <div className="flex gap-2"><Button type="button" variant="outline" disabled={admission.isFetching} onClick={()=>void admission.refetch()}>重新核验准入</Button><Button type="button" variant="outline" onClick={()=>setContractsOpen(true)}>查看或补充本人合同</Button><Button type="button" variant="outline" onClick={()=>{setLicensePage(0);setLicensesOpen(true);}}>证照待办与历史</Button><Button type="button" variant="outline" onClick={()=>setApplicationsOpen(true)}>申报证照</Button></div>
  {(admission.isPending||admission.isFetching)&&<p role="status">正在核验采购准入…</p>}
  {admission.isError&&<p role="alert">采购准入核验失败：{admission.error.message}。请重试；未查到结果不代表可以采购。</p>}
  {report&&<><p role="status" className={report.allPassed?'text-green-700':'text-amber-800'}>{report.allPassed?'当前资质与供货资格核验通过':'新采购受限，请按下列原因补正资料'}{report.hasWarnings?'；存在院方提示':''}</p><p className="text-xs text-muted-foreground">最后核验：{report.checkedAt.replace('T',' ')}</p>
   <div className="overflow-auto"><table className="w-full text-sm"><thead><tr>{['核验项目','结果','具体原因','责任及处理入口'].map(label=><th key={label} className="p-2 text-left whitespace-nowrap">{label}</th>)}</tr></thead><tbody>{report.checks.map((check,index)=><tr key={`${check.code}:${index}`} className="border-t"><td className="p-2">{check.name}</td><td className="p-2 whitespace-nowrap">{check.passed?'通过':check.level==='hard'?'阻断新采购':'警告'}</td><td className="min-w-48 p-2">{check.detail}</td><td className="min-w-48 p-2">{check.responsibility}{!check.passed&&check.action==='MCP_CONTRACTS'&&<Button type="button" variant="link" onClick={()=>setContractsOpen(true)}>查看/补充合同</Button>}{!check.passed&&check.action==='HOSPITAL_SCOPE_REVIEW'&&<p>请联系院方证照管理员核验本品规许可范围。</p>}</td></tr>)}</tbody></table>{report.checks.length===0&&<p role="alert">院方未返回核验项目，请重新核验。</p>}</div>
  </>}
  <Dialog open={licensesOpen} onOpenChange={setLicensesOpen}><DialogContent className="max-h-[85vh] sm:max-w-4xl overflow-y-auto">
   <DialogHeader><DialogTitle>证照待办与历史</DialogTitle><DialogDescription>查看本企业与当前授权品规的院方证照记录。</DialogDescription></DialogHeader>
   {licenses.isPending&&<p role="status">正在读取院方证照记录…</p>}
   {licenses.isError&&<p role="alert">{licenses.error.message}<Button type="button" variant="outline" onClick={()=>void licenses.refetch()}>重试</Button></p>}
   {licenses.data&&<>
    <h3 className="font-medium">效期待办</h3>
    {!licenses.data.alerts.length&&<p className="text-sm text-muted-foreground">暂无院方效期待办。</p>}
    <ul className="space-y-1 text-sm">{licenses.data.alerts.map(item=><li key={item.id}>
     {item.category==='supplier'?'企业证照':'品规资质'} · {item.licenseType} · {item.expiryDate} · {item.daysToExpiry<0?`已过期 ${-item.daysToExpiry} 天`:`还有 ${item.daysToExpiry} 天到期`}
    </li>)}</ul>
    <h3 className="font-medium">版本历史</h3>
    {!licenses.data.history.length&&<p className="text-sm text-muted-foreground">暂无证照版本记录。</p>}
    <ul className="space-y-1 text-sm">{licenses.data.history.map(item=><li key={item.id}>
     {item.recordedAt} · {item.category==='supplier'?'企业证照':'品规资质'} · {item.licenseType} · 第 {item.version} 版 · {item.action==='UPLOAD'?'上传':item.action==='REPLACE'?'替换':item.action==='DELETE'?'删除':item.action}{item.fileName&&` · ${item.fileName}`}{item.expiryDate&&` · 到期 ${item.expiryDate}`}
    </li>)}</ul>
    <nav className="flex items-center gap-2" aria-label="证照历史分页">
     <Button type="button" variant="outline" disabled={!licensePage} onClick={()=>setLicensePage(page=>page-1)}>上一页</Button>
     <span className="text-sm">第 {licensePage+1} 页 · 共 {licenses.data.totalElements} 条</span>
     <Button type="button" variant="outline" disabled={(licensePage+1)*licenses.data.size>=licenses.data.totalElements} onClick={()=>setLicensePage(page=>page+1)}>下一页</Button>
    </nav>
   </>}
  </DialogContent></Dialog>
  <Dialog open={applicationsOpen} onOpenChange={setApplicationsOpen}><DialogContent className="max-h-[85vh] sm:max-w-3xl overflow-y-auto">
   <DialogHeader><DialogTitle>证照申报</DialogTitle><DialogDescription>企业证照或药品资质提交后进入院方待审。</DialogDescription></DialogHeader>
   {capabilities.isPending?<p>正在核实申报权限…</p>:capabilities.isError?<p role="alert">{capabilities.error.message}</p>:
    applicationsOpen&&capabilities.data&&<LicenseApplications instance={instance} ownerKey={ownerKey} drugId={id} canSubmit={capabilities.data.submit}/>}
  </DialogContent></Dialog>
  <Dialog open={contractsOpen} onOpenChange={setContractsOpen}><DialogContent className="max-h-[85vh] sm:max-w-4xl overflow-y-auto"><DialogHeader><DialogTitle>本人药品合同与资料补正</DialogTitle><DialogDescription>合同归属当前企业及品规；企业证照、注册批件和许可范围由院方证照管理员维护。</DialogDescription></DialogHeader>
   {capabilities.isPending||capabilities.isFetching?<p>正在核对合同权限…</p>:capabilities.isError?<p role="alert">{capabilities.error.message}</p>:<DrugContracts instance={instance} drugId={id} ownerKey={ownerKey} canUpload={capabilities.data.contractUpload} onUploaded={()=>void admission.refetch()}/>}
  </DialogContent></Dialog>
 </section>;
}
