import {Fragment,useEffect,useId,useRef,useState,type RefObject} from 'react';
import {CalendarDays} from 'lucide-react';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {readSupplyTree,createSupplyTree,saveSupplyDraft,submitSupply,refreshSupply,readSupplyFiles,readSupplyHistory,readSupplyConfirmations,uploadSupplyFile,downloadSupplyFile,previewSupplySplit,retrySupply,type SupplyTree,type SupplyNode,type SupplyLine,type SupplyHeader,type SupplySplitPreview} from '../../services/drugSupplies';
import {ApiError} from '../../lib/api';
import {useFeedback} from '../AppFeedback';
import {Button} from '../ui/button';
import {Badge} from '../ui/badge';
import {Input} from '../ui/input';
import {Textarea} from '../ui/textarea';
import {Table,TableHeader,TableRow,TableHead,TableBody,TableCell} from '../ui/table';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription,DialogFooter} from '../ui/dialog';
import {Select,SelectTrigger,SelectValue,SelectContent,SelectItem} from '../ui/select';
import {purchaseDecimal} from '../../services/drugPurchases';

type SupplyTreeProps = {
 base: string;
 ownerKey: string;
 canWrite: boolean;
 onActiveChange?: (active: boolean) => void;
 standalone?: boolean;
 hospitalName?: string;
 showSourceHospital?: boolean;
 initialNodeId?: string;
 initialTree?: SupplyTree;
 replyUnknown?: boolean;
 autoEditDraft?: boolean;
 autoPreviewDraft?: boolean;
 onDraftSavedForPreview?: (tree:SupplyTree)=>void;
 draftDialogOnly?: boolean;
 onCloseDraftDialog?: () => void;
 onDraftDialogCloseAutoFocus?: (event: Event) => void;
 onRecheckAcceptance?: () => Promise<{replyState: 'CONFIRMED' | 'UNKNOWN'; supplyTree: SupplyTree}>;
 onChanged?: () => void;
 workbenchGuard?: RefObject<(() => Promise<boolean>) | null>;
};

const staleDraftMessage = '当前供货单已由其他操作更新，请刷新核对';
const isVersionConflict = (error: Error) => error instanceof ApiError && error.status === 409&&/更新|版本|变化|变更|快照|可编辑叶子/.test(error.message);

/** 真实GH树与正式受理分开展示；草稿和汇总节点绝不展示虚构RK。 */
export default function DrugSupplyTree({base,ownerKey,canWrite,onActiveChange,standalone=false,hospitalName,showSourceHospital=true,initialNodeId,initialTree,replyUnknown=false,autoEditDraft=false,autoPreviewDraft=false,onDraftSavedForPreview,draftDialogOnly=false,onCloseDraftDialog,onDraftDialogCloseAutoFocus,onRecheckAcceptance,onChanged,workbenchGuard}:SupplyTreeProps){
 const [expanded,setExpanded]=useState(false),[selected,setSelected]=useState(initialNodeId),[editing,setEditing]=useState<SupplyNode|null>(null),[showHistory,setShowHistory]=useState(false),[historyPage,setHistoryPage]=useState(0);
 const [unknownReply,setUnknownReply]=useState(replyUnknown);
 const [preview,setPreview]=useState<{nodeId:string;sourceHash:string;result:SupplySplitPreview}|null>(null);
 const [draftError,setDraftError]=useState('');
 const [submitError,setSubmitError]=useState('');
 const [recoveryError,setRecoveryError]=useState<{nodeId:string;message:string}>();
 const [needsRefresh,setNeedsRefresh]=useState(false);
 const [shouldOpenDraft,setShouldOpenDraft]=useState(standalone||autoEditDraft||draftDialogOnly);
 const autoPreviewPending=useRef(autoPreviewDraft);
 const [showBranches,setShowBranches]=useState(false);
 const [showPurchase,setShowPurchase]=useState(false);
 const [retryNode,setRetryNode]=useState<string>();
 const editorGuard=useRef<(() => Promise<boolean>) | null>(null);
 const draftDismissed=useRef(false);
 const workbenchOrDraft=standalone||draftDialogOnly;
 const open=workbenchOrDraft||expanded;
 const {notify,confirm}=useFeedback();const client=useQueryClient();const endpoint=base+'/supply-tree';const key=['drug-supply-tree',endpoint,ownerKey];
 const query=useQuery({queryKey:key,queryFn:({signal})=>readSupplyTree(endpoint,signal),initialData:initialTree,enabled:open,retry:false,staleTime:0,refetchInterval:current=>{
  if(current.state.error instanceof ApiError&&[401,403,404].includes(current.state.error.status))return false;
  const tree=current.state.data;
  return tree?.nodes.some(node=>node.state==='PENDING')?3000
    : tree?.nodes.some(node=>node.state==='ACCEPTED')&&(!tree.inboundClosed||tree.inboundResultsUnavailable)?10000:false;
 }});
 const accessError=query.error instanceof ApiError&&[401,403,404].includes(query.error.status);
 const data=query.isSuccess||workbenchOrDraft&&!accessError?query.data:null;
 useEffect(()=>{if(data?.rootId)onActiveChange?.(true);},[data?.rootId,onActiveChange]);
 const chosen=workbenchOrDraft&&selected!==undefined?data?.nodes.find(node=>node.id===selected)
  :data?.nodes.find(node=>node.id===selected)??data?.nodes.find(node=>node.state==='DRAFT')??data?.nodes[0];
 const frozenOrganizationId=chosen?.frozen?.receivingOrganizationId;
 const frozenSourceHash=chosen?.frozen?.sourceHash;
 const destinationForDisplay=chosen?.frozen
  ? (frozenOrganizationId&&frozenSourceHash&&data?.savedDestination?.receivingOrganizationId===frozenOrganizationId
    && data.savedDestination.sourceHash===frozenSourceHash ? data.savedDestination : undefined)
  : data?.source.order;
 const availableToWrite=canWrite&&(!workbenchOrDraft||!query.isError);
 useEffect(()=>{
  if(shouldOpenDraft&&availableToWrite&&chosen?.state==='DRAFT'){
   setShouldOpenDraft(false);
   setEditing(chosen);
  }
 },[shouldOpenDraft,availableToWrite,chosen]);
 const source=data?.source;
 const waitingForReply=!!(standalone&&data?.rootId&&!source?.canCreate&&(
  (source?.mode==='NOT_STARTED'&&source.logisticsStatus==='SENT'&&!source.decision?.trim())||
  (unknownReply&&source?.decision===undefined&&source?.logisticsStatus===undefined)
 ));
 const changed=(value:SupplyTree,preserveSourceUnavailable=false)=>{
  const previous=client.getQueryData<SupplyTree>(key);
  const cachedSource=preserveSourceUnavailable&&previous?.sourceUnavailable&&!value.source.canCreate&&previous.source.sourceHash===value.source.sourceHash;
  // Earlier reads may still carry the revision from before this mutation.
  void client.cancelQueries({queryKey:key,exact:true});
  client.setQueryData(key,cachedSource?{...value,sourceUnavailable:true}:value);
  void client.invalidateQueries({queryKey:[...key,'history']});
  onChanged?.();
 };
 const failDraft=(error:Error)=>{
  setPreview(null);
  setDraftError(isVersionConflict(error)?`${staleDraftMessage}。${error.message}`:error.message);
  if(isVersionConflict(error))setNeedsRefresh(true);
 };
 const reload=async()=>{
  setPreview(null);
  const result=await query.refetch();
  if(result.isSuccess){setDraftError('');setNeedsRefresh(false);}
  return result.isSuccess;
 };
 const create=useMutation({mutationFn:()=>createSupplyTree(endpoint),onSuccess:value=>{changed(value);notify.success('采购供货草稿已生成或打开，草稿不建立入库单');},onError:error=>notify.error(error.message)});
 const submit=useMutation({mutationFn:(node:SupplyNode)=>submitSupply(endpoint,node),onMutate:()=>setSubmitError(''),onSuccess:(value,node)=>{
  changed(value);setEditing(null);setPreview(null);setDraftError('');
  if(standalone){
   const actual=value.nodes.find(row=>row.parentId===node.id&&row.frozen?.draftNodeId===node.id);
   setSelected(actual?.id??node.id);
  }
  notify.success('供货单已提交，正在核实院方受理结果');
 },onError:error=>{
  if(standalone&&isVersionConflict(error))failDraft(error);
  else if(standalone)setSubmitError(error.message);
  else notify.error(error.message);
  if(!standalone||!isVersionConflict(error))void query.refetch();
 }});
 const preflight=useMutation({mutationFn:async(node:SupplyNode)=>{
  const result=await previewSupplySplit(endpoint,node);
  if(result.revision!==node.revision)throw new ApiError('预览所用草稿版本已变化',409);
  return {nodeId:node.id,sourceHash:source?.sourceHash??'',result};
 },onSuccess:result=>{setSubmitError('');setPreview(result);},onError:failDraft});
 const recheck=useMutation({mutationFn:async()=>{
  if(!onRecheckAcceptance)throw new Error('暂无核对接单结果权限');
  return onRecheckAcceptance();
 },onSuccess:result=>{
  changed(result.supplyTree);
  setUnknownReply(result.replyState==='UNKNOWN');
  if(result.replyState==='CONFIRMED')notify.success('原采购单接单结果已核实');
 },onError:error=>notify.error(error.message)});
 const refresh=useMutation({mutationFn:(node:SupplyNode)=>refreshSupply(endpoint,node),onMutate:()=>setRecoveryError(undefined),
  onSuccess:value=>{changed(value);notify.success('采购供货原单受理结果已核实');},
  onError:(error,node)=>{if(standalone)setRecoveryError({nodeId:node.id,message:error.message});else notify.error(error.message);}});
 const history=useQuery({queryKey:[...key,'history',historyPage],queryFn:({signal})=>readSupplyHistory(endpoint,historyPage,signal),enabled:open&&showHistory&&!!data?.rootId,staleTime:0,retry:false});
 const retry=useMutation({mutationFn:(node:SupplyNode)=>retrySupply(endpoint,node),onMutate:()=>setRecoveryError(undefined),
  onSuccess:value=>changed(value),
  onError:(error,node)=>{if(standalone)setRecoveryError({nodeId:node.id,message:error.message});else notify.error(error.message);}});
 const busy=create.isPending||submit.isPending||refresh.isPending||retry.isPending||preflight.isPending||recheck.isPending;
 useEffect(()=>{
  if(!workbenchGuard)return;
  workbenchGuard.current=async()=>!busy&&(!editorGuard.current||await editorGuard.current());
  return ()=>{workbenchGuard.current=null;};
 },[busy,workbenchGuard]);
 const positiveLines=chosen?.lines.filter(line=>line.quantity>0)??[];
 const missingBatchFields=preview&&source?savedBatchRequirements(chosen?.lines??[],source.items):[];
 const missingRules=source?.items.filter(item=>chosen?.scope[item.purchaseItemId]&&!item.rule.configured)??[];
 const blockedByRule=missingRules.some(item=>positiveLines.some(line=>line.purchaseItemId===item.purchaseItemId));
 const blockedBySource=!source?.canCreate||!source?.order.receivingOrganizationId||blockedByRule;
 useEffect(()=>{
  if(!autoPreviewPending.current||query.isFetching||!chosen||!availableToWrite||blockedBySource||waitingForReply||data?.sourceUnavailable)return;
  autoPreviewPending.current=false;
  if(chosen.state==='DRAFT'&&chosen.lines.some(line=>line.quantity>0))preflight.mutate(chosen);
 },[query.isFetching,chosen,availableToWrite,blockedBySource,waitingForReply,data?.sourceUnavailable,preflight]);
 const validPreview=preview&&data&&chosen?.id===preview.nodeId&&chosen.state==='DRAFT'&&chosen.revision===preview.result.revision&&source?.sourceHash===preview.sourceHash&&!data.sourceUnavailable&&!waitingForReply&&!blockedBySource&&!query.isError;
 useEffect(()=>{
  if(!preview||validPreview)return;
  setPreview(null);
  setNeedsRefresh(true);
  setDraftError(staleDraftMessage);
 },[preview,validPreview]);

 const closeEditor=()=>{
  setEditing(null);
  if(draftDialogOnly){
   draftDismissed.current=true;
   onCloseDraftDialog?.();
  }
 };
 const editor=editing&&data&&canWrite&&(workbenchOrDraft||chosen)&&<SupplyEditor
  key={standalone?editing.id+':'+editing.revision:workbenchOrDraft?editing.id:chosen!.id+':'+chosen!.revision} base={endpoint} node={workbenchOrDraft?editing:chosen!} tree={data} ownerKey={ownerKey}
  inline={standalone} editorGuard={editorGuard}
  guardUnsaved={workbenchOrDraft} canSave={availableToWrite&&(!workbenchOrDraft||chosen?.state==='DRAFT'&&chosen.revision===editing.revision)}
  draftDialogOnly={draftDialogOnly} onReload={reload} onClose={closeEditor} onCloseAutoFocus={onDraftDialogCloseAutoFocus}
  canPreview={(standalone||!!onDraftSavedForPreview)&&!blockedBySource&&!waitingForReply&&!data.sourceUnavailable&&!needsRefresh}
  onSaved={(value, previewAfterSave)=>{
   changed(value,workbenchOrDraft);setDraftError('');setNeedsRefresh(false);
   const saved=value.nodes.find(node=>node.id===editing.id);
   if(standalone&&saved?.state==='DRAFT')setEditing(saved);else closeEditor();
   if(previewAfterSave&&saved?.state==='DRAFT'&&!value.sourceUnavailable){
    if(draftDialogOnly)onDraftSavedForPreview?.(value);else preflight.mutate(saved);
   }
  }}/>;
 if(draftDialogOnly)return editor||<Dialog open onOpenChange={value=>{if(!value)closeEditor();}}>
  <DialogContent onCloseAutoFocus={event=>{
   event.preventDefault();
   if(draftDismissed.current)onDraftDialogCloseAutoFocus?.(event);
  }}>
   <DialogHeader>
    <DialogTitle>填写供货单草稿</DialogTitle>
    <DialogDescription>草稿可在供货单模块继续处理。</DialogDescription>
   </DialogHeader>
   {query.isError ? <p role="alert">{query.error.message}</p>
     : query.isFetching || chosen?.state==='DRAFT'&&canWrite ? <p role="status">正在读取供货单草稿…</p>
     : <p role="status">当前没有可编辑的供货单草稿。</p>}
   <DialogFooter>
    {query.isError&&<Button variant="outline" disabled={query.isFetching} onClick={()=>void reload()}>重试读取</Button>}
    <Button variant="outline" onClick={closeEditor}>关闭</Button>
   </DialogFooter>
  </DialogContent>
 </Dialog>;
 const supplyBranches=data?.rootId&&<>
     {standalone?<SupplyOverview tree={data}/>:data.inboundClosed!==undefined&&<section aria-label="采购单入库进度">
      <p>{data.inboundClosed?(data.progress?.some(row=>row.rejectedQty)?'原采购单验收已结束，有拒收':'原采购单已全部实收'):'原采购单尚未完成验收'}</p>
      <Table><TableHeader><TableRow>{['药品 / 单位','累计实收','累计拒收','尚待处理'].map(label=><TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
       <TableBody>{data.progress?.map(row=><TableRow key={row.purchaseItemId}><TableCell>{row.drugName} / {row.unit}</TableCell><TableCell>{row.receivedQty}</TableCell><TableCell>{row.rejectedQty}</TableCell><TableCell>{row.awaitingInboundQty}</TableCell></TableRow>)}</TableBody>
      </Table>
     </section>}
     {!standalone&&<Table aria-label="供货数量守恒"><TableHeader><TableRow>{['药品 / 单位','计划量','已提交占用','院方已受理供货','提交待核实','剩余草稿'].map(label=><TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader><TableBody>{data.progress?.map(row=><TableRow key={row.purchaseItemId}><TableCell>{row.drugName} / {row.unit}</TableCell><TableCell>{row.plannedQty}</TableCell><TableCell>{row.submittedQty}</TableCell><TableCell>{row.acceptedSupplyQty}</TableCell><TableCell>{row.pendingAcceptanceQty}</TableCell><TableCell>{row.remainingDraftQty}</TableCell></TableRow>)}</TableBody></Table>}
     <Table aria-label="供货单递归树"><TableHeader><TableRow>{(standalone?['GH编号','父GH','供货状态','范围数量（分单位）','关联RK','院方验收状态','操作']:['GH编号','文档状态','范围数量（分单位）','对应RK / 院方状态','操作']).map(label=><TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader><TableBody>{data.nodes.map(node=><TableRow key={node.id} aria-selected={chosen?.id===node.id} data-state={chosen?.id===node.id?'selected':undefined}>
      <TableCell><span style={{paddingLeft:node.depth*12}}>{node.depth>0?'↳ ':''}{node.number}</span></TableCell>
      {standalone&&<TableCell>{data.nodes.find(parent=>parent.id===node.parentId)?.number||'—'}</TableCell>}
      <TableCell>{!standalone&&node.inboundProgress?.closed?(node.state==='SPLIT'?'分批验收已结束':'院方验收已结束'):supplyStateLabel(node,data)}{node.lastError&&<p role="alert">{node.lastError}</p>}</TableCell>
      <TableCell>{scopeText(node,data)}</TableCell>
      {standalone?<><TableCell>{node.receipt?.inboundNumber||'—'}</TableCell><TableCell>{supplyReceiptLabel(node,data)}</TableCell></>:<TableCell>{node.receipt?`${node.receipt.inboundNumber} / ${supplyInboundLabel(node)}`:supplyReceiptLabel(node,data)}</TableCell>}
      <TableCell><Button variant="outline" disabled={standalone&&busy} onClick={()=>{
       if(standalone&&node.id!==chosen?.id){
        void (async()=>{
         if(editorGuard.current&&!await editorGuard.current())return;
         setEditing(availableToWrite&&node.state==='DRAFT'?node:null);
         setPreview(null);setSelected(node.id);setShowBranches(false);
        })();
       }else{setSelected(node.id);setShowBranches(false);}
       if(standalone&&node.id!==chosen?.id){setDraftError('');setNeedsRefresh(false);}
      }} aria-label={standalone?`查看节点 ${node.number}`:undefined}>查看节点</Button></TableCell></TableRow>)}</TableBody></Table>
 </>;
 const editDraftButton=chosen?.state==='DRAFT'&&<Button disabled={!availableToWrite||busy} onClick={()=>{
  setPreview(null);setEditing(chosen);
 }}>填写批次并保存草稿</Button>;
 const historyContent=showHistory&&<section aria-label="供货历史" className="space-y-2">{history.isFetching?<p role="status">正在加载供货历史…</p>:history.isError?<p role="alert">{history.error.message}</p>:history.data&&<>{history.data.content.length===0?<p>暂无供货历史。</p>:<Table><TableHeader><TableRow><TableHead>时间</TableHead><TableHead>动作</TableHead><TableHead>节点</TableHead><TableHead>操作者</TableHead></TableRow></TableHeader><TableBody>{history.data.content.map(row=><TableRow key={row.id}><TableCell>{row.createdAt}</TableCell><TableCell>{row.action}</TableCell><TableCell>{row.nodeId}</TableCell><TableCell>{row.actorId}</TableCell></TableRow>)}</TableBody></Table>}<div className="flex flex-wrap gap-2"><Button variant="outline" disabled={historyPage===0} onClick={()=>setHistoryPage(value=>value-1)}>历史上一页</Button><Button variant="outline" disabled={(historyPage+1)*20>=history.data.totalElements} onClick={()=>setHistoryPage(value=>value+1)}>历史下一页</Button></div></>}</section>;

 const content=open&&<>
   {standalone&&data?<section className="rounded-md border bg-muted/30 p-3 text-sm" aria-label="采购及供货单信息">
    <dl className="grid grid-cols-2 gap-x-5 gap-y-3 sm:grid-cols-3 xl:grid-cols-5 [&>div]:min-w-0 [&_dd]:break-words">
     <div><dt className="text-muted-foreground">原采购单 CG</dt><dd>{data.source.order.purchaseNumber}</dd></div>
     <div><dt className="text-muted-foreground">当前供货单 GH</dt><dd>{chosen?.number??(selected?'待核对':'尚未生成')}</dd></div>
     {showSourceHospital&&<div><dt className="text-muted-foreground">来源医院</dt><dd>{data.source.hospital?.name||hospitalName||'待院方确认'}</dd></div>}
     <div><dt className="text-muted-foreground">绑定企业</dt><dd>{data.source.order.supplierName}</dd></div>
     <div><dt className="text-muted-foreground">{chosen?.frozen?'提交时收货机构':'收货机构'}</dt>
      <dd>{destinationForDisplay?.receivingOrganizationName||(frozenOrganizationId?'机构 '+frozenOrganizationId:chosen?.frozen?'待核实':'待院方配置')}</dd></div>
     <div><dt className="text-muted-foreground">{chosen?.frozen?'提交时收货地址':'收货地址'}</dt>
      <dd>{destinationForDisplay?.receivingAddress||(chosen?.frozen?'待核实':'待院方配置')}</dd></div>
     {chosen&&<><div><dt className="text-muted-foreground">供货状态</dt><dd><Badge variant="outline">{supplyStateLabel(chosen,data)}</Badge></dd></div>
      <div><dt className="text-muted-foreground">关联 RK</dt><dd>{chosen.receipt?.inboundNumber||'—'}</dd></div>
      <div><dt className="text-muted-foreground">院方验收状态</dt><dd>{supplyReceiptLabel(chosen,data)}</dd></div></>}
    </dl>
   </section>:!standalone&&<p>先确认接单，再保存供货草稿。正式提交全部或部分供货时，院方才建立对应入库单；已提交不代表已经入库。</p>}
   <div className={standalone?"flex items-center gap-2 overflow-x-auto whitespace-nowrap [&>button]:shrink-0":"flex flex-wrap items-center gap-2"} aria-label={standalone?'供货单操作':undefined}>
    {standalone&&!editing&&editDraftButton}
    {standalone&&availableToWrite&&editing&&chosen?.state==='DRAFT'&&editing.revision!==chosen.revision&&<Button variant="outline" disabled={busy} onClick={async()=>{
     if(!editorGuard.current||await editorGuard.current())setEditing(chosen);
    }}>重新载入草稿</Button>}
    {standalone&&chosen?.state==='DRAFT'&&<Button variant="outline" disabled={!availableToWrite||busy||!positiveLines.length||blockedBySource||waitingForReply||data?.sourceUnavailable||needsRefresh} onClick={async()=>{
     if(editorGuard.current&&!await editorGuard.current())return;
     setEditing(chosen);setDraftError('');preflight.mutate(chosen);
    }}>{preflight.isPending?'正在预览…':'预览本次供货'}</Button>}
    {standalone&&data&&chosen&&<Button variant="outline" aria-expanded={showPurchase} onClick={()=>setShowPurchase(value=>!value)}>采购单明细</Button>}
    {standalone&&!!data?.rootId&&<Button variant="outline" aria-expanded={showBranches} onClick={()=>setShowBranches(value=>!value)}>供货分支</Button>}
    {standalone&&!!data?.rootId&&<Button variant="outline" aria-expanded={showHistory} onClick={()=>setShowHistory(value=>!value)}>查看供货历史</Button>}
    <Button variant="outline" disabled={query.isFetching||busy} onClick={()=>void reload()}>{standalone?'刷新供货单':'刷新供货树'}</Button>
    {standalone&&data?.inboundResultsUnavailable&&<Button variant="outline" disabled={query.isFetching||busy} onClick={()=>void reload()}>刷新验收结果</Button>}
   </div>
   {standalone&&showPurchase&&data&&chosen&&<section aria-label="采购单明细" className="rounded-md border p-3"><SavedSupplyScope node={chosen} tree={data}/></section>}
   {standalone&&showBranches&&<section aria-label="供货分支" className="rounded-md border p-3">{supplyBranches}</section>}
   {standalone&&historyContent}
   {query.isFetching&&<p role="status">正在核对本企业原单与供货树…</p>}
   {query.isError&&<p role="alert">{accessError?'当前账号无法读取此医院或企业的供货单':'无法读取供货单联动'}：{query.error.message}。{standalone&&data?'当前显示最近读取的数据。':''}</p>}
   {data&&<>
    {!standalone&&<p>原采购单：{data.source.order.purchaseNumber} · 收货机构：{data.source.order.receivingOrganizationName||'待院方明确'}</p>}
    {!data.source.canCreate&&data.source.unavailableReason&&!waitingForReply&&<p role="status">{data.source.unavailableReason}</p>}
    {standalone&&data.sourceUnavailable&&<p role="alert">原采购单暂时无法读取，当前显示已保存的草稿和上次读取的采购信息。</p>}
    {waitingForReply&&<div className="space-y-2">
     <p role="status">{recheck.isPending?'正在核实接单结果…':'接单结果待核实，当前草稿已保留。'}</p>
     {onRecheckAcceptance&&availableToWrite&&<Button variant="outline" disabled={busy} onClick={()=>recheck.mutate()}>核对接单结果</Button>}
    </div>}
    {!data.rootId&&<><p>尚未生成供货根草稿。</p><Button disabled={!availableToWrite||!data.source.canCreate||busy||standalone&&selected!==undefined} onClick={()=>create.mutate()}>一键生成供货草稿</Button></>}
    {standalone&&selected!==undefined&&!chosen&&<p role="status">未找到指定的供货节点，请刷新供货单或从「供货分支」选择节点。</p>}
    {!!data.rootId&&<>
     {!standalone&&<p>同一原CG仅有这一棵供货树。剩余草稿可继续分批，拒收补货须由院方另建采购单。</p>}
     {data.inboundResultsUnavailable&&<p role="alert">院方验收结果待核实。{data.inboundClosed!==undefined?'当前显示最近已核实的验收进度。':null}{data.inboundSync?.lastSuccessAt&&data.inboundClosed!==undefined?` 最近核实时间 ${data.inboundSync.lastSuccessAt}。`:null}</p>}
     {data.inboundSync&&data.inboundSync.failureCount>0&&<p role="status">
      院方验收同步连续失败 {data.inboundSync.failureCount} 次。
      {data.inboundSync.lastFailureCode==='AUTHORIZATION'?'请核对医院授权。':data.inboundSync.lastFailureCode==='RESULT_REVIEW'?'请核对院方结果。':data.inboundSync.lastFailureCode==='RETRY_EXHAUSTED'?'自动重试已耗尽，请联系接入管理员。':'同步暂时不可用。'}
     </p>}
     {!standalone&&supplyBranches}
     {chosen&&<section aria-label="供货节点详情" className={standalone?"space-y-3 border-t pt-3 text-sm":"space-y-3 rounded border p-3"}>
      {recoveryError?.nodeId===chosen.id&&<p role="alert" className="text-destructive">{recoveryError.message}</p>}
      <div className="flex flex-wrap gap-x-4 gap-y-1">
       <h4 className="font-medium">{chosen.number} · 版本 {chosen.revision}</h4><p>当前节点范围：{scopeText(chosen,data)}</p>
      </div>
      {chosen.inboundProgress?.closed&&<p>{chosen.inboundProgress.rejectedQty>0?'本分支已验收结束，有拒收':'本分支已全部实收'}</p>}
      {chosen.state==='DRAFT'?<>
       {!data.source.order.receivingOrganizationId&&<p role="alert">请院方在采购详情明确收货机构；仍可保存草稿。</p>}
       {missingRules.map(item=><p role="alert" key={item.purchaseItemId}>{item.drugName}：院方尚未配置供货字段规则。</p>)}
       {standalone&&(!data.source.order.receivingOrganizationId||missingRules.length>0)&&<Button variant="outline" disabled={busy||query.isFetching} onClick={()=>void reload()}>刷新院方配置</Button>}
       {standalone&&draftError&&<p role="alert">{draftError}</p>}
       {standalone&&!positiveLines.length&&<p>保存至少一条数量大于 0 的批次后即可预览。</p>}
       {standalone&&!canWrite&&<p role="status">当前账号可查看供货单，暂无供货操作权限。</p>}
       {standalone&&!canWrite&&!showPurchase&&<SavedSupplyScope node={chosen} tree={data}/>}
       {!standalone&&<div className="flex flex-wrap gap-2">
       {editDraftButton}
       <Button disabled={!canWrite||busy||!positiveLines.length||blockedBySource} onClick={async()=>{
        if(await confirm({title:'正式提交供货单',description:'系统将冻结本次数量、批次及资料；部分供货会生成实际子单和剩余草稿。提交后按原号建立RK，不能普通编辑或释放未知受理数量。',confirmText:'正式提交'}))submit.mutate(chosen);
       }}>正式提交本次供货</Button>
       </div>}
       <p>可拆分至 {data.source.limits.maxDepth} 层；单次至多 {data.source.limits.maxBatchRows} 个批次。{standalone?'预览以已保存版本为准。':'先保存实际资料，再正式提交。'}</p>
       {validPreview&&<section aria-label="预览本次供货" className="space-y-3 rounded-md border p-3">
         <h4 className="font-medium">预览本次供货</h4><p>已保存版本 {preview.result.revision}。确认提交后，本次数量、批次及资料将冻结，并由院方核实受理。</p>
         <dl className="grid gap-3 sm:grid-cols-3">
          <div><dt>预计实际供货单</dt><dd>{preview.result.actualNumber}</dd></div>
          {preview.result.split&&<div><dt>预计余量草稿</dt><dd>{preview.result.remainingNumber||'待核实'}</dd></div>}
          <div><dt>本次供货金额（人民币）</dt><dd>{purchaseDecimal(preview.result.amount)}</dd></div>
         </dl>
         <Table aria-label="预览供货明细"><TableHeader><TableRow>{['原采购行','本次量','余量','本次金额（人民币）'].map(label=><TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{preview.result.items.map(row=>{
           const item=source?.items.find(value=>value.purchaseItemId===row.purchaseItemId);
           return <TableRow key={row.purchaseItemId}><TableCell>{item?.drugName||row.purchaseItemId}</TableCell><TableCell>{row.actualQty} {row.unit}{!!row.expectedTraceCount && <div className="text-xs text-muted-foreground">预计接码 {row.expectedTraceCount} 个</div>}</TableCell><TableCell>{row.remainingQty} {row.unit}</TableCell><TableCell>{lineAmount(item?.unitPrice,row.actualQty)}</TableCell></TableRow>;
          })}</TableBody>
         </Table>
         {missingBatchFields.length>0&&<div role="status"><p>请返回草稿补齐或修正以下批次资料。</p><ul className="list-disc pl-5">
          {missingBatchFields.map(hint=><li key={hint.index}>{hint.message}</li>)}
         </ul></div>}
         {!preview.result.canSubmit&&<p role="status">{data.source.unavailableReason||'院方暂未开放正式供货，请刷新院方配置。'}</p>}
         {submitError&&<p role="alert">未能确认提交结果。{submitError}</p>}
         <DialogFooter><Button variant="outline" disabled={submit.isPending} onClick={()=>{
          setPreview(null);
          if(missingBatchFields.length&&availableToWrite)setEditing(chosen);
         }}>{missingBatchFields.length&&availableToWrite?'返回草稿补资料':'返回草稿'}</Button><Button disabled={!availableToWrite||!preview.result.canSubmit||missingBatchFields.length>0||submit.isPending} onClick={()=>submit.mutate(chosen)}>{submit.isPending?'正在接码并提交…':'确认提交'}</Button></DialogFooter>
       </section>}
      </>:chosen.frozen?<>
       <p>正文已经冻结，不能普通编辑、删除或继续拆分此实际叶子。需要更正请联系院方核实。</p>
       {(!standalone||!accessError&&chosen.state!=='ACCEPTED')&&<Button variant="outline" disabled={busy} onClick={()=>refresh.mutate(chosen)}>按原GH核实RK</Button>}
       {availableToWrite&&chosen.state==='BLOCKED'&&<Button variant="outline" disabled={busy} onClick={async()=>{
        if(standalone){setRetryNode(chosen.id);return;}
        if(await confirm({title:'重新投递原供货单',description:'系统先核对院方回执。仅在院方确认原单未受理时，按原供货单号重新发送冻结资料。',confirmText:'重新投递'}))retry.mutate(chosen);
       }}>重新投递原供货单</Button>}
       {standalone&&chosen.state==='BLOCKED'&&retryNode===chosen.id&&<div className="space-y-2 rounded-md border p-3" role="group" aria-label="确认重新投递">
        <p>仅在院方确认原单未受理时，系统才会按原供货单号重新发送。</p>
        <Button variant="outline" onClick={()=>setRetryNode(undefined)}>取消</Button>{' '}
        <Button disabled={busy||!availableToWrite} onClick={()=>{setRetryNode(undefined);retry.mutate(chosen);}}>确认重新投递</Button>
       </div>}
       <p>本次供货金额：人民币 {purchaseDecimal(chosen.frozen.submittedAmount)} · 运单：{chosen.frozen.trackingNumber||'未登记'} · 承运商：{chosen.frozen.carrier||'未登记'}</p>
       <p>供货单 ID：{chosen.id}</p><Table aria-label="正式供货冻结批次"><TableHeader><TableRow>{['药品','数量','采购单价','金额','批号','生产日期','实物效期','追溯资料'].map(label=><TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader><TableBody>{chosen.frozen.items.map(line=><TableRow key={line.id}><TableCell>{data.source.items.find(item=>item.purchaseItemId===line.purchaseItemId)?.drugName||'原品规待核对'}</TableCell><TableCell>{line.quantity} {line.unit}</TableCell><TableCell>{purchaseDecimal(line.unitPrice)}</TableCell><TableCell>{purchaseDecimal(line.amount)}</TableCell><TableCell>{line.batchNo}</TableCell><TableCell>{line.productionDate||'按院方规则不适用'}</TableCell><TableCell>{line.expiryDate}</TableCell><TableCell>{line.traceCodes?.length||0} 个预申报码{line.traceFileId?'；附追溯文本':''}</TableCell></TableRow>)}</TableBody></Table>
       <details><summary>对接原文与关联标识（核查）</summary><pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-3">{JSON.stringify(chosen.frozen,null,2)}</pre></details>
       <FrozenFiles base={endpoint} nodeId={chosen.frozen.draftNodeId} ownerKey={ownerKey} ids={[chosen.frozen.deliveryFileId,...chosen.frozen.items.flatMap(line=>[line.traceFileId,line.inspectionFileId,line.coldChainFileId])].filter((id):id is string=>!!id)}/>
       {chosen.state==='ACCEPTED'&&<SupplyConfirmations key={chosen.id} base={endpoint} ownerKey={ownerKey} nodeId={chosen.id} frozenLines={standalone?chosen.frozen.items:undefined}/>}
       {chosen.receipt?.inboundItems&&<Table aria-label="院方入库行回查"><TableHeader><TableRow><TableHead>供货批次行</TableHead><TableHead>应到</TableHead><TableHead>已扫描</TableHead><TableHead>实收</TableHead><TableHead>批号 / 效期</TableHead></TableRow></TableHeader><TableBody>{chosen.receipt.inboundItems.map(row=><TableRow key={row.supplyItemId}><TableCell>{row.supplyItemId}</TableCell><TableCell>{row.orderedQty}</TableCell><TableCell>{row.scannedQty}</TableCell><TableCell>{row.acceptedQty??'尚未确认'}</TableCell><TableCell>{row.batchNo} / {row.expiryDate}</TableCell></TableRow>)}</TableBody></Table>}
      </>:<>
       <p>此节点只汇总下级供货；选择实际叶子或剩余草稿查看资料。</p>
       {standalone&&<div className="flex flex-wrap gap-2">{data.nodes.filter(node=>node.parentId===chosen.id).map(node=><Button key={node.id} variant="outline" onClick={()=>setSelected(node.id)}>{node.number} · {supplyStateLabel(node,data)}</Button>)}</div>}
      </>}
     </section>}
     {!standalone&&<>
      <Button variant="outline" onClick={()=>setShowHistory(value=>!value)}>{showHistory?'收起供货历史':'查看供货历史'}</Button>
      {historyContent}
     </>}
    </>}
   </>}
   {(!standalone||!validPreview)&&editor}
 </>;
 if(standalone)return <div className="min-w-0 space-y-3">{content}</div>;
 return <details open={open} className="space-y-3 rounded border p-3" onToggle={event=>{setExpanded(event.currentTarget.open);if(!event.currentTarget.open)setEditing(null);}}>
  <summary className="cursor-pointer font-medium">供货单 GH 与入库单 RK</summary>
  {content}
 </details>;
}

function SupplyOverview({tree}:{tree:SupplyTree}) {
 const progress=tree.progress??[];
 const rowsByUnit=new Map<string,typeof progress>();
 for(const row of progress){
  const unit=row.unit||'单位待确认';
  const rows=rowsByUnit.get(unit)??[];
  rows.push(row);
  rowsByUnit.set(unit,rows);
 }
 const fields=['plannedQty','submittedQty','acceptedSupplyQty','pendingAcceptanceQty','remainingDraftQty','receivedQty','rejectedQty','awaitingInboundQty'] as const;
 const supplyProgress=progress.length&&progress.every(row=>row.acceptedSupplyQty===row.plannedQty)?'已供齐'
  :progress.some(row=>row.acceptedSupplyQty>0)?'部分供货':'待供货';
 return <section aria-label="原采购单履约概览" className="space-y-2">
  <h3 className="font-medium">原采购单履约概览</h3>
  <p>供货进度：{supplyProgress}</p>
  <p>{tree.inboundClosed===undefined?'院方验收进度待核实':tree.inboundClosed?progress.some(row=>row.rejectedQty)?'原采购单验收已结束，有拒收':'原采购单已全部实收':'原采购单尚未完成验收'}</p>
  <Table aria-label="供货数量守恒">
   <TableHeader><TableRow>{['药品 / 单位','计划量','已提交占用','院方已受理供货','提交待核实','剩余草稿','累计实收','累计拒收','尚待处理'].map(label=><TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
   <TableBody>
    {[...rowsByUnit].map(([unit,rows])=><TableRow key={unit} className="font-medium">
     <TableCell>合计 / {unit}</TableCell>{fields.map(field=><TableCell key={field}>
      {rows.every(row=>row[field]!==undefined)?rows.reduce((total,row)=>total+(row[field]??0),0):'待院方核实'}
     </TableCell>)}
    </TableRow>)}
    {progress.map(row=><TableRow key={row.purchaseItemId}>
     <TableCell>{row.drugName} / {row.unit||'单位待确认'}</TableCell>{fields.map(field=><TableCell key={field}>{row[field]??'待院方核实'}</TableCell>)}
    </TableRow>)}
   </TableBody>
  </Table>
 </section>;
}

function SavedSupplyScope({node,tree}:{node:SupplyNode;tree:SupplyTree}) {
 const savedByItem=new Map<string,number>();
 for(const line of node.frozen?.items??node.lines)savedByItem.set(line.purchaseItemId,(savedByItem.get(line.purchaseItemId)??0)+line.quantity);
 return <>
  <Table aria-label="原采购行及已保存供货范围">
   <TableHeader><TableRow>{['药品','原采购编码','院内编码','规格','单位','原采购量','当前节点范围',node.frozen?'本次供货量':'已保存本次量','原采购单价（人民币）'].map(label=><TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
   <TableBody>{tree.source.items.filter(item=>node.scope[item.purchaseItemId]!==undefined).map(item=><TableRow key={item.purchaseItemId}>
    <TableCell>{item.drugName}</TableCell><TableCell>{item.purchaseDrugCode||'待院方确认'}</TableCell><TableCell>{item.hospitalDrugCode||'待院方确认'}</TableCell>
    <TableCell>{item.spec||'待院方确认'}</TableCell><TableCell>{item.unit||'待院方确认'}</TableCell>
    <TableCell>{item.quantity}</TableCell><TableCell>{node.scope[item.purchaseItemId]}</TableCell><TableCell>{savedByItem.get(item.purchaseItemId)??0}</TableCell>
    <TableCell>{purchaseDecimal(item.unitPrice)}</TableCell>
   </TableRow>)}</TableBody>
  </Table>
  {node.lines.length>0&&<Table aria-label="已保存供货批次">
   <TableHeader><TableRow>{['药品','本次数量','批号','生产日期','实物效期'].map(label=><TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
   <TableBody>{node.lines.map((line,index)=>{
    const item=tree.source.items.find(row=>row.purchaseItemId===line.purchaseItemId);
    return <TableRow key={line.id??index}>
     <TableCell>{item?.drugName||'原品规待核对'}</TableCell><TableCell>{line.quantity} {item?.unit}</TableCell>
     <TableCell>{line.batchNo||'—'}</TableCell><TableCell>{line.productionDate||'—'}</TableCell><TableCell>{line.expiryDate||'—'}</TableCell>
    </TableRow>;
   })}</TableBody>
  </Table>}
 </>;
}

function lineAmount(unitPrice:string|null|undefined,quantity:number) {
 const price=unitPrice?.match(/^(\d+)(?:\.(\d{1,2}))?$/);
 if(!price||!Number.isSafeInteger(quantity)||quantity<0)return '待确认';
 const cents=BigInt(price[1]!)*100n+BigInt((price[2]??'').padEnd(2,'0'));
 const total=cents*BigInt(quantity);
 return purchaseDecimal(`${total/100n}.${String(total%100n).padStart(2,'0')}`);
}

const expiryDateError = '实物效期须晚于生产日期';

function hasInvalidExpiryDate(line: SupplyLine) {
 return line.quantity > 0 && Boolean(line.productionDate && line.expiryDate && line.expiryDate <= line.productionDate);
}

function savedBatchRequirements(lines:SupplyLine[],items:SupplyTree['source']['items'], includeExpiryError = true) {
 return lines.flatMap((line,index)=>{
  if(line.quantity<=0)return [];
  const item=items.find(row=>row.purchaseItemId===line.purchaseItemId);
  const rule=item?.rule;
  const missing=[
   !line.batchNo?.trim()&&'批号',
   !line.expiryDate?.trim()&&'实物效期',
   includeExpiryError&&hasInvalidExpiryDate(line)&&expiryDateError,
   rule?.productionRequired&&!line.productionDate?.trim()&&'生产日期',
   rule?.traceabilityType!=='DRUG_TRACE'&&rule?.traceRequired&&!line.traceFileId&&!(line.traceCodes?.length)&&'追溯码或追溯附件',
   rule?.traceRequired&&rule.traceabilityType==='UDI'&&(!line.udiDi?.trim()||!line.udiPi?.trim())&&'UDI-DI / UDI-PI',
   rule?.inspectionRequired&&!line.inspectionFileId&&'批次检验报告',
   rule?.coldChainRequired&&!line.coldChainFileId&&'冷链记录',
  ].filter(Boolean);
  return missing.length?[{index,message:`第 ${index+1} 批次 ${item?.drugName??''}：${missing.join('、')}`}]:[];
 });
}

function supplyStateLabel(node:SupplyNode,tree:SupplyTree) {
 if(node.state==='ACCEPTED')return '院方已受理';
 return tree.source.stateOptions.find(option=>option.code===node.state)?.label||node.state;
}

function supplyReceiptLabel(node:SupplyNode,tree:SupplyTree) {
 if(node.receipt){
  if(tree.inboundResultsUnavailable&&!node.inboundProgress)return '待院方核实';
  return supplyInboundLabel(node);
 }
 if(node.state==='DRAFT')return '草稿未建RK';
 if(node.state==='SPLIT')return node.inboundProgress?.closed?'分批验收已结束':'汇总父单不建RK';
 return '受理待核实，保留原号';
}

/** 按正式叶子读取院方分次确认记录，查询失败时保留明确提示。 */
function SupplyConfirmations({base,ownerKey,nodeId,frozenLines}:{base:string;ownerKey:string;nodeId:string;frozenLines?:SupplyLine[]}){
 const [visible,setVisible]=useState(false);
 const history=useQuery({
  queryKey:['drug-supply-confirmations',base,ownerKey,nodeId],
  queryFn:({signal})=>readSupplyConfirmations(base,nodeId,signal),
  enabled:visible,
  retry:false,
 });
 const forbidden=history.error instanceof ApiError&&[401,403,404].includes(history.error.status);
 const rows=history.isSuccess||frozenLines&&!forbidden?history.data:undefined;
 const remaining=new Map(frozenLines?.map(line=>[line.id,line.quantity]));
 return <section aria-label="院方分次验收记录">
  <Button variant="outline" onClick={()=>setVisible(value=>!value)}>{visible?'收起验收记录':'查看院方分次验收记录'}</Button>
  {visible&&<>
   <Button variant="outline" disabled={history.isFetching} onClick={()=>void history.refetch()}>刷新验收记录</Button>
   {history.isFetching&&<p role="status">正在查询院方验收记录…</p>}
   {history.isError&&<p role="alert">无法读取院方验收记录：{history.error.message}{rows?.length?'。当前显示最近已核实的记录。':''}</p>}
   {history.isSuccess&&!history.data.length&&<p>院方暂无分次确认记录。</p>}
   {!!rows?.length&&<Table aria-label="各次入库确认增量">
    <TableHeader><TableRow>{['到货时间','确认时间','RK版本','批号','生产日期','效期','本次合格','本次拒收',...(frozenLines?['确认后待处理']:[]),'拒收原因'].map(label=><TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
    <TableBody>{rows.map(row=>{
     const before=remaining.get(row.supplyItemId);
     const after=before===undefined?undefined:before-row.acceptedQty-row.rejectedQty;
     if(after!==undefined)remaining.set(row.supplyItemId,after);
     return <TableRow key={row.confirmationId+':'+row.supplyItemId}>
      <TableCell>{row.actualArrivalAt||'—'}</TableCell><TableCell>{row.confirmedAt}</TableCell><TableCell>{row.receiptRevision}</TableCell>
      <TableCell>{row.batchNo||'—'}</TableCell><TableCell>{row.productionDate||'—'}</TableCell><TableCell>{row.expiryDate||'—'}</TableCell>
      <TableCell>{row.acceptedQty}</TableCell><TableCell>{row.rejectedQty}</TableCell>
      {frozenLines&&<TableCell>{after!==undefined&&after>=0?after:'待院方核实'}</TableCell>}
      <TableCell>{row.rejectionReason||'—'}</TableCell>
     </TableRow>;
    })}</TableBody>
   </Table>}
  </>}
 </section>;
}
function scopeText(node:SupplyNode,tree:SupplyTree){const units=new Map<string,number>();for(const [id,count]of Object.entries(node.scope)){const unit=tree.source.items.find(item=>item.purchaseItemId===id)?.unit||'单位待确认';units.set(unit,(units.get(unit)||0)+count);}return [...units].map(([unit,count])=>count+' '+unit).join('；');}
function inboundLabel(status:string){return ({PENDING:'待到货／验收',VERIFYING:'院方验收中',CONFIRMED:'院方已确认验收',PARTIALLY_RECEIVED:'分批验收中',INBOUND_COMPLETE:'全部实收',INBOUND_PARTIAL:'验收结束，有拒收',INBOUND_REJECTED:'验收结束，全部拒收',CANCELLED:'院方已取消'}as Record<string,string>)[status]||'院方状态待核实';}
function supplyInboundLabel(node:SupplyNode){
 const progress=node.inboundProgress;
 if(progress?.closed) return progress.rejectedQty>0?(progress.acceptedQty>0?'验收结束，有拒收':'验收结束，全部拒收'):'全部实收';
 if(progress&&(progress.acceptedQty>0||progress.rejectedQty>0))return '分次验收中';
 return inboundLabel(node.receipt?.inbound?.status||node.receipt?.inboundStatus||'');
}
function FrozenFiles({base,nodeId,ownerKey,ids}:{base:string;nodeId:string;ownerKey:string;ids:string[]}){
 const {notify}=useFeedback();const result=useQuery({queryKey:['drug-supply-files',base,nodeId,ownerKey],queryFn:({signal})=>readSupplyFiles(base,{id:nodeId},signal),enabled:ids.length>0,retry:false});
 if(!ids.length)return <p>本次未引用附件；实际申报资料以已冻结批次为准。</p>;
 return <section aria-label="正式供货附件">{result.isFetching?<p>正在读取正式供货原件…</p>:result.isError?<p role="alert">{result.error.message}</p>:<ul>{result.data?.filter(file=>ids.includes(file.id)).map(file=><li key={file.id}>{file.name} · 摘要 {file.sha256.slice(0,12)}<Button variant="link" onClick={()=>void downloadSupplyFile(base,{id:nodeId},file.id).then(()=>notify.success('采购供货原件已下载')).catch(error=>notify.error(error.message))}>下载原件</Button></li>)}</ul>}</section>;
}
function ShippingDateField({label,value,disabled,onChange}:{label:string;value:string;disabled:boolean;onChange:(value:string)=>void}){
 const id=useId();
 const [open,setOpen]=useState(false);
 const [month,setMonth]=useState(()=>new Date());
 const year=month.getFullYear();
 const monthIndex=month.getMonth();
 const start=new Date(year,monthIndex,1).getDay();
 const days=new Date(year,monthIndex+1,0).getDate();
 const dateValue=(day:number)=>`${year}-${String(monthIndex+1).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
 const selectDate=(date:string)=>{
  onChange(date);
  setOpen(false);
 };
 return <div className="relative min-w-0 space-y-1">
  <label htmlFor={id} className="text-sm">{label}</label>
  <div className="flex gap-1">
   <Input id={id} type="date" disabled={disabled} value={value}
    onChange={event=>onChange(event.target.value)}
    className="[&::-webkit-calendar-picker-indicator]:hidden" />
   <Button type="button" variant="outline" size="icon" disabled={disabled} aria-expanded={open&&!disabled}
    aria-label={`选择${label}`} onClick={()=>{
     if(!open)setMonth(value?new Date(`${value}T00:00:00`):new Date());
     setOpen(!open);
    }}><CalendarDays aria-hidden="true" /></Button>
  </div>
  {open&&!disabled&&<div role="group" aria-label={label}
     className="absolute right-0 bottom-full z-20 mb-1 w-full max-w-72 space-y-2 rounded-md border bg-popover p-2 text-popover-foreground shadow-lg">
     <div className="flex items-center justify-between">
      <Button type="button" size="sm" variant="ghost" aria-label="上个月" onClick={()=>setMonth(new Date(year,monthIndex-1,1))}>‹</Button>
      <span aria-live="polite">{year} 年 {monthIndex+1} 月</span>
      <Button type="button" size="sm" variant="ghost" aria-label="下个月" onClick={()=>setMonth(new Date(year,monthIndex+1,1))}>›</Button>
     </div>
     <div className="grid grid-cols-7 gap-1 text-center text-sm">
      {Array.from('日一二三四五六',day=><span key={day} className="text-muted-foreground">{day}</span>)}
      {Array.from({length:start},(_,index)=><span key={`empty-${index}`} />)}
      {Array.from({length:days},(_,index)=>{
       const day=index+1;
       const date=dateValue(day);
       return <Button key={date} type="button" variant={value===date?'default':'ghost'} size="sm" className="px-0"
        aria-label={date} aria-pressed={value===date} onClick={()=>selectDate(date)}>{day}</Button>;
      })}
     </div>
     <div className="flex justify-end border-t pt-1">
      <Button type="button" size="sm" variant="ghost" onClick={()=>{
       const today=new Date();
       const month=String(today.getMonth()+1).padStart(2,'0');
       const day=String(today.getDate()).padStart(2,'0');
       selectDate(`${today.getFullYear()}-${month}-${day}`);
      }}>今天</Button>
     </div>
  </div>}
 </div>;
}

type BatchAttachment = 'traceFileId' | 'inspectionFileId' | 'coldChainFileId';
type AttachmentTarget = 'delivery' | {index: number; field: BatchAttachment};

function DraftAttachment({label,kind,disabled,onFile,compactLabel}:{
 label:string;kind:string;disabled:boolean;onFile:(file:File)=>void;compactLabel?:string;
}){
 const input=useRef<HTMLInputElement>(null);
 return <>
  <Button type="button" variant="outline" size="sm" aria-label={compactLabel?`上传${label}`:undefined} disabled={disabled} onClick={()=>input.current?.click()}>
   {compactLabel??`上传${label}`}
  </Button>
  <input ref={input} hidden type="file" aria-label={`选择${label}`} accept={kind==='TRACE'?'.txt':'.pdf'} disabled={disabled}
   onChange={event=>{
    const selected=event.currentTarget.files?.[0];
    event.currentTarget.value='';
    if(selected)onFile(selected);
   }}/>
 </>;
}

function SupplyEditor({base,node,tree,ownerKey,onClose,onSaved,guardUnsaved,canSave,canPreview,onReload,draftDialogOnly,onCloseAutoFocus,inline,editorGuard}:{base:string;node:SupplyNode;tree:SupplyTree;ownerKey:string;onClose:()=>void;onSaved:(value:SupplyTree,previewAfterSave:boolean)=>void;guardUnsaved:boolean;canSave:boolean;canPreview:boolean;onReload:()=>Promise<boolean>;draftDialogOnly:boolean;onCloseAutoFocus?:(event:Event)=>void;inline:boolean;editorGuard:RefObject<(() => Promise<boolean>) | null>}){
 const matches=tree.source.items.filter(item=>node.scope[item.purchaseItemId]);
 const [initialLines]=useState<SupplyLine[]>(()=>{
  const covered=new Set(node.lines.map(line=>line.purchaseItemId));
  return [...node.lines, ...matches.filter(item=>!covered.has(item.purchaseItemId)).map(item=>({
   purchaseItemId:item.purchaseItemId,quantity:guardUnsaved?(node.scope[item.purchaseItemId]??0):0,
   batchNo:'',productionDate:'',expiryDate:'',traceCodes:[],
  }))];
 });
 const [firstIncompleteBatch]=useState(()=>savedBatchRequirements(initialLines,matches)[0]?.index??null);
 const [header,setHeader]=useState<SupplyHeader>({...node.header}),[lines,setLines]=useState<SupplyLine[]>(initialLines),[selectedItem,setSelectedItem]=useState(''),[expanded,setExpanded]=useState<number|null>(firstIncompleteBatch),[page,setPage]=useState(Math.floor((firstIncompleteBatch??0)/20)),[kind,setKind]=useState(''),[file,setFile]=useState<File|null>(null);
 const expiryErrorId=useId();
 const missingMaterials=new Map(savedBatchRequirements(lines,matches,false).map(hint=>[hint.index,hint.message]));
 const keepZeroQuantities=guardUnsaved&&matches.length<=tree.source.limits.maxBatchRows;
 const activeBatches=lines.flatMap((line,index)=>keepZeroQuantities||line.id||line.quantity||line.batchNo||line.productionDate||line.expiryDate
  ||line.traceCodes?.length||line.udiDi||line.udiPi||line.traceFileId||line.inspectionFileId||line.coldChainFileId?[{index,line}]:[]);
 const [saveError,setSaveError]=useState('');
 const [batchError,setBatchError]=useState<{index:number;message:string}>();
 const [saveConflict,setSaveConflict]=useState(false);
 const [reloading,setReloading]=useState(false);
 const [checkingDiscard,setCheckingDiscard]=useState(false);
 const discardAnswer=useRef<((answer:boolean)=>void)|null>(null);
 useEffect(()=>()=>discardAnswer.current?.(false),[]);
 const {notify,confirm}=useFeedback();const files=useQuery({queryKey:['drug-supply-files',base,node.id,ownerKey],queryFn:({signal})=>readSupplyFiles(base,node,signal),retry:false});
 const save=useMutation({mutationFn:(_previewAfterSave:boolean)=>saveSupplyDraft(base,node,header,activeBatches.map(batch=>batch.line)),onSuccess:(value,previewAfterSave)=>{notify.success('采购供货草稿已保存，尚未提交院方');onSaved(value,previewAfterSave);},onError:error=>{
  if(guardUnsaved){
   const batch=error.message.match(/^第 (\d+) 批次：(.+)$/);
   const index=activeBatches[Number(batch?.[1])-1]?.index;
   if(batch?.[2]&&index!==undefined){
    setBatchError({index,message:batch[2]});
    setPage(Math.floor(index/20));
    setExpanded(index);
   }else setSaveError(error.message);
   setSaveConflict(isVersionConflict(error));
  }
  else notify.error(error.message);
 }});
 const upload=useMutation({
  mutationFn:({file,kind}:{file:File;kind:string;target?:AttachmentTarget})=>
   uploadSupplyFile(base,node,file,kind,tree.source.limits.maxFileBytes),
  onSuccess:(uploaded,{target})=>{
   if(target==='delivery')setHeader(current=>({...current,deliveryFileId:uploaded.id}));
   else if(target)patch(target.index,{[target.field]:uploaded.id});
   notify.success('采购供货资料已上传');
   setFile(null);
   void files.refetch();
  },
  onError:error=>notify.error(error.message),
 });
 const working=save.isPending||upload.isPending||reloading||checkingDiscard;
 const busy=working||!canSave||saveConflict;
 const canLeave=async()=>{
  if(working)return false;
  const dirty=guardUnsaved&&(JSON.stringify(header)!==JSON.stringify(node.header)||JSON.stringify(lines)!==JSON.stringify(initialLines));
  if(!dirty)return true;
  setCheckingDiscard(true);
  const discard=inline?await new Promise<boolean>(resolve=>{discardAnswer.current=resolve;})
   :await confirm({title:'舍弃未保存的修改？',description:'关闭后将显示最近已保存的草稿。',cancelText:'继续编辑',confirmText:'舍弃修改'});
  discardAnswer.current=null;
  setCheckingDiscard(false);
  return discard;
 };
 useEffect(()=>{
  if(!inline)return;
  editorGuard.current=canLeave;
  return ()=>{editorGuard.current=null;};
 });
 const tryClose=async()=>{if(await canLeave())onClose();};
 const patch=(index:number,value:Partial<SupplyLine>)=>{
  if(batchError?.index===index)setBatchError(undefined);
  setLines(current=>current.map((line,n)=>n===index?{...line,...value}:line));
 };
 const attachmentField=(label:string,kind:string,value:string|undefined,target:AttachmentTarget)=>{
  const compact=inline&&target!=='delivery';
  const compactLabel=compact?({TRACE:'传追溯',INSPECTION:'传检验',COLD_CHAIN:'传冷链'} as Record<string,string>)[kind]:undefined;
  const assigned=files.data?.find(row=>row.id===value);
  const available=tree.source.fileOptions.some(option=>option.code===kind);
  const update=(id:string)=>{
   if(target==='delivery')setHeader(current=>({...current,deliveryFileId:id}));
   else patch(target.index,{[target.field]:id});
  };
  return <div className={compact?'flex w-[4.5rem] flex-col items-start gap-1':'flex min-w-0 flex-wrap items-center gap-2'}>
   <DraftAttachment label={label} kind={kind} compactLabel={compactLabel} disabled={busy||!available} onFile={file=>upload.mutate({file,kind,target})}/>
   {value&&<><Button type="button" variant="link" size="sm" title={assigned?.name} className="block max-w-full truncate px-0" onClick={()=>{
    void downloadSupplyFile(base,node,value).catch(error=>notify.error(error.message));
   }}>{assigned?.name??'已关联文件'}</Button>
    <Button type="button" variant="ghost" size="sm" aria-label={`移除${label}`} disabled={busy} onClick={()=>update('')}>{compact?'移除':`移除${label}`}</Button></>}
   {!value&&files.data?.some(row=>row.kind===kind&&!row.usedSupplyId)&&<Select value="" disabled={busy} onValueChange={update}>
    <SelectTrigger size="sm" aria-label={`从已上传文件选择${label}`}><SelectValue placeholder="使用已上传文件" /></SelectTrigger>
    <SelectContent>{files.data.filter(row=>row.kind===kind&&!row.usedSupplyId)
      .map(row=><SelectItem key={row.id} value={row.id}>{row.name}</SelectItem>)}</SelectContent>
   </Select>}
  </div>;
 };
 const saveDraft=(previewAfterSave:boolean)=>{
  setSaveError('');
  if(activeBatches.length>tree.source.limits.maxBatchRows){
   setSaveError(`单次最多保存 ${tree.source.limits.maxBatchRows} 个批次，请减少本次填写的批次。`);
   return;
  }
  const quantities=new Map<string,number>();
  const invalidIndex=lines.findIndex(line=>{
   const total=(quantities.get(line.purchaseItemId)??0)+line.quantity;
   quantities.set(line.purchaseItemId,total);
   return !Number.isSafeInteger(line.quantity)||line.quantity<0||total>(node.scope[line.purchaseItemId]??0);
  });
  const error=invalidIndex>=0
   ? {index:invalidIndex,message:'供货数量须为非负整数，同一采购行各批次合计不得超过可供量。'}
   : previewAfterSave?savedBatchRequirements(lines,tree.source.items)[0]:undefined;
  setBatchError(error);
  if(error){
   setPage(Math.floor(error.index/20));
   setExpanded(error.index);
   return;
  }
  save.mutate(previewAfterSave);
 };
 const canAddBatch=lines.length<tree.source.limits.maxBatchRows+matches.length
  &&activeBatches.length<tree.source.limits.maxBatchRows;
 const add=(item:string)=>{if(!item||!canAddBatch)return;setLines(current=>[...current,{purchaseItemId:item,quantity:0,batchNo:'',productionDate:'',expiryDate:'',traceCodes:[]}]);setPage(Math.floor(lines.length/20));};
 const removeBatch=(index:number)=>{
  const line=lines[index]!;
  const clearQuantity=keepZeroQuantities&&!lines.some((other,position)=>position!==index&&other.purchaseItemId===line.purchaseItemId);
  if(clearQuantity)setLines(current=>current.map((other,position)=>position===index?{purchaseItemId:line.purchaseItemId,quantity:0}:other));
  else setLines(current=>current.filter((_,position)=>position!==index));
  setBatchError(undefined);setExpanded(null);
  if(!guardUnsaved)setPage(0);
  else if(!clearQuantity&&lines.length-1<=page*20)setPage(Math.max(0,page-1));
 };
 const shippingFields=<section aria-label="运输信息与随货单" className="space-y-3 rounded-md border p-3 text-sm">
   <h3 className="font-medium">运输信息与随货单</h3>
  <div className={inline?'grid gap-3 sm:grid-cols-2 xl:grid-cols-4':'grid gap-3 sm:grid-cols-2'}>
   {([['trackingNumber','物流单号'],['carrier','承运商']]as const).map(([field,label])=><label key={field} className="space-y-1 text-sm">{label}<Input disabled={busy} maxLength={64} value={header[field]||''} onChange={event=>setHeader({...header,[field]:event.target.value})}/></label>)}
   <ShippingDateField label="预计发货日期" value={header.estimatedShipDate||''} disabled={busy} onChange={estimatedShipDate=>setHeader({...header,estimatedShipDate})} />
   <ShippingDateField label="实际发货日期" value={header.actualShipDate||''} disabled={busy} onChange={actualShipDate=>setHeader({...header,actualShipDate})} />
  </div>
  <div className={guardUnsaved?'grid items-end gap-3 sm:grid-cols-2':'contents'}>
   {guardUnsaved ? <div className="space-y-1">
    <p>随货单</p>
    {attachmentField('随货单','DELIVERY',header.deliveryFileId,'delivery')}
    <p className="text-xs text-muted-foreground">PDF · 最大 {Math.floor(tree.source.limits.maxFileBytes/1024)} KiB</p>
   </div> : <label>随货单原件（先按随货单用途上传PDF）<Select value={header.deliveryFileId||'NONE'} disabled={busy} onValueChange={value=>setHeader({...header,deliveryFileId:value==='NONE'?'':value})}><SelectTrigger aria-label="随货单原件"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="NONE">未选择</SelectItem>{files.data?.filter(file=>file.kind==='DELIVERY').map(file=><SelectItem key={file.id} value={file.id}>{file.name}</SelectItem>)}</SelectContent></Select></label>}
   <label>供应商备注<Textarea maxLength={500} disabled={busy} className={guardUnsaved?'min-h-9':undefined} value={header.supplierRemark||''} onChange={event=>setHeader({...header,supplierRemark:event.target.value})}/></label>
  </div>
  </section>;
 const legacyFileUpload=<section aria-label="供货资料上传" className="space-y-2">
  <p>文件上限 {Math.floor(tree.source.limits.maxFileBytes/1024)} KiB。药品追溯码在确认提交后自动获取；其他资料为实际PDF，不接受本机路径。</p>
  <div className="contents">
   <Select value={kind} onValueChange={setKind}>
    <SelectTrigger aria-label="资料用途"><SelectValue placeholder="选择用途"/></SelectTrigger>
    <SelectContent>{tree.source.fileOptions.map(option=><SelectItem key={option.code} value={option.code}>{option.label}</SelectItem>)}</SelectContent>
   </Select>
   <Input type="file" aria-label="选择供货资料" disabled={busy} accept={kind==='TRACE'?'.txt':'.pdf'} onChange={event=>setFile(event.target.files?.[0]||null)}/>
   <Button disabled={busy||!kind||!file} onClick={()=>{if(file&&kind)upload.mutate({file,kind});}}>上传供货资料</Button>
  </div>
  {files.isFetching?<p>正在读取本草稿附件…</p>:files.isError?<p role="alert">{files.error.message}</p>:<ul>
   {files.data?.map(file=><li key={file.id}>{file.name} · {file.byteSize} 字节 · 摘要 {file.sha256.slice(0,12)}{file.usedSupplyId?' · 已被正式GH使用':''}
    <Button variant="link" onClick={()=>void downloadSupplyFile(base,node,file.id).then(()=>notify.success('采购供货原件已下载')).catch(error=>notify.error(error.message))}>下载原件</Button>
   </li>)}
  </ul>}
 </section>;
 const fields=<>
  {inline&&checkingDiscard&&<div role="group" aria-label="未保存的修改" className="sticky bottom-0 z-10 space-y-2 rounded-md border bg-card p-3">
   <p>当前草稿有未保存的修改。</p>
   <Button variant="outline" ref={element=>element?.focus()} onClick={()=>discardAnswer.current?.(false)}>继续编辑</Button>{' '}
   <Button onClick={()=>discardAnswer.current?.(true)}>舍弃修改</Button>
  </div>}
  <div className={inline?'min-w-0 space-y-3':'min-h-0 space-y-3 overflow-y-auto pr-1'}>
  {guardUnsaved&&(!canSave||saveConflict)&&<div className="space-y-2">
   <p role="alert">{staleDraftMessage}。本次录入已保留。若刷新后版本已变化，请核对录入，再重新打开最新草稿。</p>
   <Button variant="outline" disabled={working} onClick={async()=>{
    setReloading(true);
    if(await onReload()){setSaveConflict(false);setSaveError('');}
    setReloading(false);
   }}>刷新供货单</Button>
  </div>}
  {saveError&&<p role="alert">{saveError}</p>}
  <div className="flex flex-wrap items-center gap-2"><Select value={selectedItem} disabled={busy} onValueChange={setSelectedItem}><SelectTrigger aria-label="原采购行" className={guardUnsaved?'sm:w-72':undefined}><SelectValue placeholder="选择原CG行添加批次"/></SelectTrigger><SelectContent>{matches.map(item=><SelectItem key={item.purchaseItemId} value={item.purchaseItemId}>{item.hospitalDrugCode||'编码待确认'} · {item.drugName} · 可供 {node.scope[item.purchaseItemId]} {item.unit}</SelectItem>)}</SelectContent></Select><Button disabled={!selectedItem||busy||!canAddBatch} onClick={()=>add(selectedItem)}>添加批次</Button>
   {!guardUnsaved&&<Button variant="outline" disabled={busy||activeBatches.length>0||matches.length>tree.source.limits.maxBatchRows} onClick={()=>setLines(initialLines.map(line=>({...line,quantity:node.scope[line.purchaseItemId]??0})))}>带入全部可供行</Button>}</div>
  {guardUnsaved&&<>
   {shippingFields}
   {upload.isPending&&<p role="status" className="text-sm">正在上传供货资料…</p>}
   {files.isError&&<p role="alert" className="text-sm">{files.error.message}</p>}
   <h3 className="text-sm font-medium">供货药品明细</h3>
   {inline&&<p className="text-xs text-muted-foreground">普通药品追溯码在确认提交后由系统接码。</p>}
   {activeBatches.length>tree.source.limits.maxBatchRows&&<p className="text-sm text-muted-foreground">单次最多保存 {tree.source.limits.maxBatchRows} 个批次，请减少本次供货的批次。</p>}
  </>}
  {!lines.length&&<p>当前没有可供药品。</p>}
  <Table aria-label="供货批次草稿" className={inline?"[&_td]:px-1 [&_th]:px-1":undefined}><TableHeader><TableRow>{['药品 / 规格 / 数量','本次数量','原采购单价','批号','生产日期','实物效期',...(inline?['附件']:[]),'操作'].map(label=><TableHead key={label} className={inline&&label==='操作'?'sticky right-0 border-l bg-card':undefined}>{label}</TableHead>)}</TableRow></TableHeader><TableBody>{lines.slice(page*20,(page+1)*20).map((line,offset)=>{
   const index=page*20+offset;
   const invalidExpiryDate=hasInvalidExpiryDate(line);
   const expiryHintId=`${expiryErrorId}-${index}`;
   const item=matches.find(item=>item.purchaseItemId===line.purchaseItemId);
   const rule=item?.rule;
   const showAttachments=guardUnsaved||Boolean((rule?.traceabilityType!=='DRUG_TRACE'&&rule?.traceRequired)||rule?.inspectionRequired||rule?.coldChainRequired);
   const traceInputs=<>
   <label className="block space-y-1">追溯码（每行一个实物码）<Textarea rows={2} disabled={busy} value={line.traceCodes?.join('\n')||''} onChange={event=>patch(index,{traceCodes:event.target.value.split(/\r?\n/).map(value=>value.trim()).filter(Boolean)})}/></label>
   {(rule?.traceabilityType==='UDI'||line.udiDi||line.udiPi)&&<div className="grid gap-2 sm:grid-cols-2">
    <label className="space-y-1">UDI-DI<Input maxLength={32} disabled={busy} value={line.udiDi||''} onChange={event=>patch(index,{udiDi:event.target.value})}/></label>
    <label className="space-y-1">UDI-PI<Input maxLength={256} disabled={busy} value={line.udiPi||''} onChange={event=>patch(index,{udiPi:event.target.value})}/></label>
   </div>}
   </>;
   const attachmentInputs=<>
   <div className={inline?"flex min-w-max items-start gap-1":"grid gap-2 sm:grid-cols-3"}>
    {([['traceFileId','TRACE','追溯文本附件',false],['inspectionFileId','INSPECTION','批次检验报告',rule?.inspectionRequired],['coldChainFileId','COLD_CHAIN','冷链记录',rule?.coldChainRequired]]as const).filter(([field])=>field!=='traceFileId'||rule?.traceabilityType!=='DRUG_TRACE').map(([field,type,label,required])=>guardUnsaved
     ? <div key={field} className="space-y-1"><p className={inline?"sr-only":undefined}>{label}{required&&<span className="ml-1 text-destructive">必填</span>}</p>
       {attachmentField(label,type,line[field],{index,field})}
      </div>
     : <label key={field} className="space-y-1">{label}{required&&<span className="ml-1 text-destructive">必填</span>}<Select disabled={busy} value={line[field]||'NONE'} onValueChange={value=>patch(index,{[field]:value==='NONE'?'':value})}><SelectTrigger aria-label={label} aria-required={required||undefined}><SelectValue/></SelectTrigger><SelectContent><SelectItem value="NONE">尚未选择</SelectItem>{files.data?.filter(file=>file.kind===type&&!file.usedSupplyId).map(file=><SelectItem key={file.id} value={file.id}>{file.name}</SelectItem>)}</SelectContent></Select></label>)}
   </div>
   </>;
   return <Fragment key={line.id||'new-'+index}><TableRow>
   <TableCell className={inline?'min-w-36 max-w-44 whitespace-normal [overflow-wrap:anywhere]':undefined}>{item?.drugName||'原品规待核对'}<p className="text-muted-foreground">原采购 {item?.quantity??'待核对'} {item?.unit} · 可供 {node.scope[line.purchaseItemId]} {item?.unit}</p>{guardUnsaved&&item&&<p className="text-muted-foreground">{[item.purchaseDrugCode,item.hospitalDrugCode,item.spec].filter(Boolean).join(' · ')}</p>}{item&&!item.rule.configured&&<p>院方规则待配置</p>}{inline&&batchError?.index===index&&<p role="alert" ref={element=>element?.scrollIntoView?.({block:'nearest'})} className="text-destructive">{batchError.message}</p>}{inline&&batchError?.index!==index&&missingMaterials.has(index)&&<p className="text-muted-foreground">{missingMaterials.get(index)}</p>}</TableCell><TableCell className={inline?"min-w-24":undefined}><Input aria-label={'批次'+(index+1)+'数量'} type="number" min={0} max={node.scope[line.purchaseItemId]} step={1} value={guardUnsaved?line.quantity:line.quantity||''} disabled={busy} onChange={event=>patch(index,{quantity:Number(event.target.value)})}/></TableCell><TableCell>人民币 {purchaseDecimal(item?.unitPrice)}</TableCell>
   <TableCell className={inline?'min-w-28':undefined}><Input className={inline?'w-28':undefined} aria-label={'批次'+(index+1)+'批号'} maxLength={32} value={line.batchNo||''} disabled={busy} onChange={event=>patch(index,{batchNo:event.target.value})}/></TableCell><TableCell><Input className={inline?'w-36 px-2':undefined} aria-label={'批次'+(index+1)+'生产日期'} type="date" value={line.productionDate||''} disabled={busy} onChange={event=>patch(index,{productionDate:event.target.value})}/></TableCell>
   <TableCell>
    <Input className={inline?'w-36 px-2':undefined} aria-label={'批次'+(index+1)+'有效期'}
     aria-invalid={invalidExpiryDate||undefined} aria-describedby={invalidExpiryDate?expiryHintId:undefined}
     type="date" value={line.expiryDate||''} disabled={busy} onChange={event=>patch(index,{expiryDate:event.target.value})}/>
    {invalidExpiryDate&&<p id={expiryHintId} role="alert" className="mt-1 whitespace-normal text-xs text-destructive">{expiryDateError}</p>}
   </TableCell>
   {inline&&<TableCell>{attachmentInputs}</TableCell>}
   <TableCell className={inline?'sticky right-0 border-l bg-card':undefined}>{!showAttachments&&<Button variant="outline" disabled={busy} aria-expanded={expanded===index} onClick={()=>setExpanded(expanded===index?null:index)}>追溯与附件</Button>}<Button variant="outline" size={inline?'sm':undefined} disabled={busy} onClick={()=>removeBatch(index)}>{keepZeroQuantities?'取消本次供货':'移除此草稿行'}</Button></TableCell></TableRow>
  {!inline&&missingMaterials.has(index)&&batchError?.index!==index&&<TableRow><TableCell colSpan={7}><p className="text-sm text-muted-foreground">{missingMaterials.get(index)}</p></TableCell></TableRow>}
  {!inline&&batchError?.index===index&&<TableRow><TableCell colSpan={7}><p role="alert" ref={element=>element?.scrollIntoView?.({block:'nearest'})} className="text-destructive">第 {index+1} 批次 · {batchError.message}</p></TableCell></TableRow>}
  {!inline&&(showAttachments||expanded===index)&&<TableRow><TableCell colSpan={7}><section aria-label={`第 ${index+1} 批次追溯与附件`} className="space-y-2 rounded-md border bg-muted/20 p-3 text-sm">
   <h4 className="font-medium">第 {index+1} 批次追溯与附件</h4>
   {rule?.traceabilityType!=='DRUG_TRACE'&&rule?.traceRequired&&<p className="text-muted-foreground">追溯码与追溯文本附件至少填写一项。{guardUnsaved?'可在本批次直接上传 TXT。':'上传 TXT 后，请在本批次选中该文件。'}</p>}
   {traceInputs}{attachmentInputs}
  </section></TableCell></TableRow>}
  </Fragment>;})}</TableBody></Table>
  {lines.length>20&&<div><Button variant="outline" disabled={page===0||busy} onClick={()=>setPage(value=>value-1)}>批次上一页</Button><Button variant="outline" disabled={(page+1)*20>=lines.length||busy} onClick={()=>setPage(value=>value+1)}>批次下一页</Button></div>}
  {!guardUnsaved&&<>{shippingFields}{legacyFileUpload}</>}
  </div>
  <DialogFooter className="shrink-0">
   {!inline&&<Button variant="outline" disabled={working} onClick={()=>void tryClose()}>关闭不保存</Button>}
   <Button disabled={busy} onClick={()=>saveDraft(false)}>{save.isPending?'正在保存…':guardUnsaved?'保存草稿':'保存供货草稿'}</Button>
   {guardUnsaved&&(!draftDialogOnly||canPreview)&&<Button disabled={busy||!canPreview||!lines.some(line=>line.quantity>0)} onClick={()=>saveDraft(true)}>保存并预览本次供货</Button>}
  </DialogFooter>
 </>;
 if(inline)return <section aria-label="编辑供货草稿" className="min-w-0 space-y-3">{fields}</section>;
 return <Dialog open onOpenChange={value=>{if(!value)void tryClose();}}><DialogContent onCloseAutoFocus={onCloseAutoFocus} className="flex max-h-[88dvh] min-w-0 flex-col p-4 sm:max-w-[min(72rem,calc(100%-2rem))] sm:p-6"><DialogHeader><DialogTitle>{draftDialogOnly?'填写供货单草稿':`${node.number} 供货草稿`}</DialogTitle><DialogDescription>按原CG行填写本次数量，可一行分多个批次。批号、日期及追溯资料不自动推算；保存草稿不建立RK。</DialogDescription></DialogHeader>{fields}</DialogContent></Dialog>;
}
