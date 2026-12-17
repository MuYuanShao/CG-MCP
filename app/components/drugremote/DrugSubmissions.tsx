import HunanDrugDraftLookup from './HunanDrugDraftLookup';
import type {DrugIdentifier} from '../../services/drugCatalogFields';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../../lib/api';
import { createRequestId } from '../../lib/requestId';
import { fileSha256 } from '../../lib/fileSha256';
import { getSubmissionDraft, resubmitDrug, listSubmissions, lookupSubmission, submissionOptions, submitDrug, submitDrugWithContract, type SubmissionDraft, type SubmissionReceipt } from '../../services/drugSubmissions';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog';
import { Input } from '../ui/input';
import { Table, TableHeader, TableHead, TableBody, TableRow, TableCell } from '../ui/table';
import SubmissionReview from './SubmissionReview';
import SubmissionReviewByKey from './SubmissionReviewByKey';
import DrugBatchPreview from './DrugBatchPreview';
import { useDrugBatchSubmission } from './useDrugBatchSubmission';
import DrugDraftFields from './DrugDraftFields';
import DrugSyncPanel from './DrugSyncPanel';
import DrugOperations from './DrugOperations';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../ui/tabs';
import {getDrugMetadata} from '../../services/drugRemote';
import {fieldInputConstraints} from '../../services/drugFieldContract';

function SubmissionPanel({ workspace, active, value, children }: { workspace: boolean; active: string; value: string; children: ReactNode }) {
  return workspace ? <TabsContent value={value} forceMount hidden={active !== value} className="data-[state=inactive]:hidden">{children}</TabsContent> : <>{children}</>;
}

type ContractDraft = { name: string; type: string; sha256: string; expiry: string; deadline: string; nearExpiryMonths?: string };
type Attempt = { contract?: ContractDraft; key: string; draft: SubmissionDraft; parentId?: string; expectedRevision?: number; uncertain?: boolean };
type SubmissionForm = Omit<SubmissionDraft, 'purchasePrice'> & { purchasePrice?: number };
function restoreAttempt(storageKey: string): { attempt: Attempt | null; blocked: boolean } {
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (raw === null) return { attempt: null, blocked: false };
    const value = JSON.parse(raw);
    if (!value || !/^[A-Za-z0-9_-]{16,100}$/.test(value.key) || !value.draft || typeof value.draft.genericName !== 'string'
      || typeof value.draft.purchasePrice !== 'number' || !Number.isFinite(value.draft.purchasePrice)
      || (value.parentId && (typeof value.parentId !== 'string' || !Number.isInteger(value.expectedRevision)))) throw new Error();
    return { attempt: { ...value, uncertain: value.uncertain !== false }, blocked: false };
  } catch { return { attempt: null, blocked: true }; }
}
const empty: SubmissionForm = { genericName: '', tradeName: '', specification: '', manufacturer: '', dosageForm: '', approvalNo: '', productCategory: '' };
const stateLabel: Record<string, string> = { PENDING: '待审批', APPROVED: '审批通过，待纳入', IMPORTED: '已纳入目录', REJECTED: '已驳回', TEMPORARY_PROFILE: '临采档案' };
function Receipt({ value, onOpenDrug }: { value: SubmissionReceipt; onOpenDrug?: (id: DrugIdentifier) => void }) {
  return <div className="space-y-1 rounded border bg-emerald-50 p-3 text-sm" role="status">
    <p>提交号：{value.submissionKey}</p><p>受理：{value.accepted ? 'SPD 已接收' : '待核实'}；业务状态：{value.businessStatus ? stateLabel[value.businessStatus] ?? value.businessStatus : '待查询'}</p>
    <p>受理成功不代表审批通过或正式准入。</p>
    {value.businessStatus === 'IMPORTED' && value.formalDrugId && onOpenDrug && <Button type="button" variant="outline"
      onClick={() => onOpenDrug(value.formalDrugId!)}>查看正式药品</Button>}
  </div>;
}

export default function DrugSubmissions({ instance, ownerKey, canSubmit, canUploadContract = false, onOpenDrug, createOnly=false, workspace=false, initialTab='records' }: {
  instance: string; ownerKey: string; canSubmit: boolean; canUploadContract?: boolean; onOpenDrug?: (id: DrugIdentifier) => void; createOnly?:boolean; workspace?:boolean; initialTab?:'new'|'records';
}) {
  const storageKey = `spd-drug-submission:${encodeURIComponent(ownerKey)}:${encodeURIComponent(instance)}`;
  const [restored] = useState(() => restoreAttempt(storageKey));
  const [attempt, setAttempt] = useState<Attempt | null>(restored.attempt);
  const [draft, setDraft] = useState<SubmissionForm>(() => attempt?.draft ?? { ...empty });
  const [priceMissing, setPriceMissing] = useState(false);
  const priceErrorId = useId();
  const showPriceError = priceMissing && draft.purchasePrice == null;
  const [storageError, setStorageError] = useState(restored.blocked ? '原申报记录无法读取。请保留会话数据并核实原提交号，当前禁止新建申请。' : '');
  // 表单校验失败与会话存储失败是两类问题，不能共用一句“请检查浏览器存储设置”的提示。
  const [formError, setFormError] = useState('');
  const [editingParent, setEditingParent] = useState<{ id: string; revision: number } | null>(() => attempt?.parentId ? { id: attempt.parentId, revision: attempt.expectedRevision ?? 0 } : null);
  const [historyId, setHistoryId] = useState('');
  const historyTrigger = useRef<HTMLButtonElement | null>(null);
  const [searchKey, setSearchKey] = useState('');
  const [matchedKey, setMatchedKey] = useState('');
  const [searchRevision, setSearchRevision] = useState(0);
  const [searchError, setSearchError] = useState('');
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [contractFile, setContractFile] = useState<File | null>(null);
  const [contractExpiry, setContractExpiry] = useState('');
  const [contractDeadline, setContractDeadline] = useState('');
  const [hasNearExpiryTerms, setHasNearExpiryTerms] = useState(Boolean(attempt?.contract?.nearExpiryMonths));
  const [open, setOpen] = useState(createOnly);
  const [activeTab, setActiveTab] = useState<string>(attempt ? 'new' : initialTab);
  const batch = useDrugBatchSubmission(instance, ownerKey, canSubmit&&!restored.blocked);
  const activeSubmission = useRef<AbortController | null>(null);
  const activeEdit = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => {
    activeSubmission.current?.abort();
    activeEdit.current?.abort();
  }, [canSubmit, storageKey]);
  const client = useQueryClient();
  const recordsOpen = workspace ? activeTab === 'records' : open;
  const records = useQuery({ queryKey: ['drug-submissions', instance, ownerKey, page, status], queryFn: ({ signal }) => listSubmissions(instance, page, signal, status), enabled: recordsOpen, staleTime: 0 });
  const recordsReady = recordsOpen && records.isSuccess && !records.isFetching;
  const lastPage = recordsReady ? Math.max(1, Math.ceil(records.data.totalElements / 20)) : page;
  const pageOutOfRange = page > lastPage;
  useEffect(() => {
    if (pageOutOfRange) setPage(lastPage);
  }, [lastPage, pageOutOfRange]);
  const options = useQuery({ queryKey: ['drug-submission-options', instance, ownerKey], queryFn: ({ signal }) => submissionOptions(instance, signal), enabled: canSubmit });
  const schema=useQuery({queryKey:['drug-draft-schema',instance,ownerKey],queryFn:({signal})=>getDrugMetadata(instance,signal),enabled:canSubmit,staleTime:0});
  const schemaReady=schema.isSuccess&&!schema.isFetching&&['genericName','specification','manufacturer','purchasePrice'].every(name=>schema.data.draftFields?.some(f=>f.name===name));
  const optionsReady = options.isSuccess && !options.isFetching && schemaReady;
  const sent = useMutation({ mutationFn: async (value: Attempt & { wasUncertain: boolean; controller: AbortController }) => {
    const signal = value.controller.signal;
    if (value.wasUncertain) {
      try {
        return await lookupSubmission(instance, value.key, signal);
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 404) throw error;
      }
    }
    signal.throwIfAborted();
    if (value.contract) {
      if (!canUploadContract || !contractFile || contractFile.name !== value.contract.name ||
          contractFile.type !== value.contract.type || fileSha256(await contractFile.arrayBuffer()) !== value.contract.sha256) {
        throw new Error('请用相同的合同文件重试，或先按原提交号核实。');
      }
      return submitDrugWithContract(instance, value.key, value.draft, contractFile,
        value.contract.expiry, value.contract.deadline, signal,
        value.parentId ? { id: value.parentId, revision: value.expectedRevision! } : undefined, value.contract.nearExpiryMonths);
    }
    return value.parentId
      ? resubmitDrug(instance, value.parentId, value.key, value.expectedRevision!, value.draft, signal)
      : submitDrug(instance, value.key, value.draft, signal);
  }, retry: false,
    onSettled: (_receipt, _error, request) => {
      if (activeSubmission.current === request.controller) activeSubmission.current = null;
    },
    onSuccess: () => { void client.invalidateQueries({ queryKey: ['drug-submissions', instance, ownerKey] }); void client.invalidateQueries({ queryKey: ['drug-submission-history', instance, ownerKey] }); },
    onError: (error, value) => { if (error instanceof ApiError && [400, 403, 413].includes(error.status) && !value.wasUncertain) {
      const { controller: _controller, wasUncertain: _wasUncertain, ...attempt } = value;
      const rejected = { ...attempt, uncertain: false }; setAttempt(rejected);
      try { sessionStorage.setItem(storageKey, JSON.stringify(rejected)); } catch { setStorageError('请保留原提交号，会话状态未能保存。'); }
    } } });
  const lookup = useMutation({ mutationFn: () => lookupSubmission(instance, attempt!.key), retry: false,
    onSuccess: () => { void client.invalidateQueries({ queryKey: ['drug-submissions', instance, ownerKey] }); void client.invalidateQueries({ queryKey: ['drug-submission-history', instance, ownerKey] }); } });
  const receipt = lookup.data?.accepted ? lookup.data : sent.data?.accepted ? sent.data : lookup.data ?? sent.data;
  const definiteFailure = attempt?.uncertain === false && !receipt?.accepted;
  const edit = useMutation({ mutationFn: async ({ id, controller }: { id: string; controller: AbortController }) => {
    const result = await getSubmissionDraft(instance, id, controller.signal);
    controller.signal.throwIfAborted();
    if (result.receipt.id !== id || result.receipt.businessStatus !== 'REJECTED' || result.receipt.supersededBy || result.receipt.formalDrugId)
      throw new ApiError('申请状态已变化，请刷新记录。', 409);
    return { id, ...result };
  }, retry: false, onSettled: (_result, _error, { controller }) => {
    if (activeEdit.current === controller) activeEdit.current = null;
  }, onSuccess: (result, { controller }) => {
    if (controller.signal.aborted) return;
    try { sessionStorage.removeItem(storageKey); setAttempt(null); sent.reset(); lookup.reset(); setDraft(result.draft); setContractFile(null); setContractExpiry(''); setContractDeadline(''); setHasNearExpiryTerms(false);
      setEditingParent({ id: result.id, revision: result.receipt.revision }); setStorageError(''); setActiveTab('new'); }
    catch { setStorageError('无法保存编辑状态，请检查会话存储。'); }
  } });
  function loadCorrection(id: string) {
    if (restored.blocked || !canSubmit || activeEdit.current || activeSubmission.current || lookup.isPending || batch.blocked || batch.running
      || (attempt && !receipt?.accepted && !definiteFailure)) return;
    const controller = new AbortController();
    activeEdit.current = controller;
    edit.mutate({ id, controller });
  }
  function unlockRejectedDraft() {
    if (!canSubmit || !definiteFailure || edit.isPending || sent.isPending || lookup.isPending) return;
    try {
      sessionStorage.removeItem(storageKey);
      setAttempt(null); sent.reset(); lookup.reset(); setStorageError('');
    } catch { setStorageError('无法解除草稿锁定，请检查浏览器存储设置。'); }
  }
  function newDraft() {
    try { sessionStorage.removeItem(storageKey); setAttempt(null); setEditingParent(null); setDraft({ ...empty }); setContractFile(null); setContractExpiry(''); setContractDeadline(''); setHasNearExpiryTerms(false); setPriceMissing(false); sent.reset(); lookup.reset(); setStorageError(''); }
    catch { setStorageError('无法清理会话草稿，请检查浏览器存储设置。'); }
  }
  async function send(form: FormData) {
    if (restored.blocked || !canSubmit || !optionsReady || edit.isPending || activeEdit.current || activeSubmission.current || batch.blocked || batch.running || sent.isPending || lookup.isPending || receipt?.accepted) return;
    const { purchasePrice } = draft;
    if (purchasePrice == null) {
      setPriceMissing(true);
      return;
    }
    const controller = new AbortController();
    try {
      activeSubmission.current = controller;
      const expiry = String(form.get('contractExpiry') ?? contractExpiry);
      const nearExpiryMonths = String(form.get('nearExpiryReturnMonths') ?? '');
      const deadline = String(form.get('contractDeadline') ?? contractDeadline);
      let contract: ContractDraft | undefined;
      if (!attempt && contractFile && canUploadContract && draft.temporary !== true) {
        if (!expiry || !contractFile.size || contractFile.size > 10 * 1024 * 1024 ||
            !['application/pdf', 'image/png', 'image/jpeg'].includes(contractFile.type)) {
          setFormError('请填写合同有效期，并选择不超过 10 MiB 的 PDF、PNG 或 JPEG 合同。');
          if (activeSubmission.current === controller) activeSubmission.current = null;
          return;
        }
        contract = { name: contractFile.name, type: contractFile.type,
          sha256: fileSha256(await contractFile.arrayBuffer()), expiry, deadline, nearExpiryMonths };
      }
      if (controller.signal.aborted) {
        if (activeSubmission.current === controller) activeSubmission.current = null;
        return;
      }
      const value: Attempt = attempt ?? { contract, key: createRequestId(), draft: { ...draft, purchasePrice }, ...(editingParent ? { parentId: editingParent.id, expectedRevision: editingParent.revision } : {}) };
      const pending = { ...value, uncertain: true };
      sessionStorage.setItem(storageKey, JSON.stringify(pending)); setAttempt(pending); setStorageError(''); setFormError(''); lookup.reset();
      activeSubmission.current = controller;
      sent.mutate({ ...pending, wasUncertain: !!attempt?.uncertain, controller });
    } catch {
      if (activeSubmission.current === controller) activeSubmission.current = null;
      setStorageError('无法生成或保存原提交号，资料未发送。请检查浏览器会话存储设置。');
    }
  }
  const content = <div className="space-y-5">
    <SubmissionPanel workspace={workspace} active={activeTab} value="new">
     <div className="space-y-4">
      <p className="text-sm text-slate-500">药品提交后进入 SPD 院方新药引进审批。已驳回资料可修改后重新申请。</p>
      {editingParent && <p className="text-sm text-amber-700">正在重新申请：{editingParent.id}（原版本 {editingParent.revision}）。原记录不会被覆盖。</p>}
      {!canSubmit && <p className="text-sm">当前账号为只读权限，可查询本人记录；提交需由管理员在两端分别授权。</p>}
      {canSubmit&&schema.isPending&&<p>正在读取院方字段约束…</p>}
      {canSubmit&&schema.isError&&<p role="alert">无法读取院方字段，暂不能提交：{schema.error.message}<Button type="button" variant="outline" onClick={()=>void schema.refetch()}>重试字段读取</Button></p>}
      {canSubmit&&schema.isSuccess&&!schema.isFetching&&!schemaReady&&<p role="alert">院方字段契约不完整，暂不能提交，请更新并重启院方服务。</p>}
      {(createOnly||workspace)&&canSubmit&&schemaReady&&!attempt&&!restored.blocked&&!sent.isPending&&
       <HunanDrugDraftLookup onApply={drug=>{
        const quantity=/^[1-9]\d*$/.test(drug.minPackageQty.trim())?Number(drug.minPackageQty):NaN;
        const fields={platformItemId:drug.platformItemId,genericName:drug.genericName,tradeName:drug.tradeName,
         manufacturer:drug.manufacturer,specification:drug.specification,dosageForm:drug.dosageForm,approvalNo:drug.approvalNo};
        setDraft(previous=>({...previous,...Object.fromEntries(Object.entries(fields).filter(([key,text])=>{
         const field=schema.data?.draftFields?.find(item=>item.name===key);
         return field&&text.trim()&&(!field.maxLength||text.trim().length<=field.maxLength);
        }).map(([key,text])=>[key,text.trim()])),
         ...(Number.isSafeInteger(quantity)&&quantity<=2147483647&&schema.data?.draftFields?.some(field=>field.name==='minPackageQty')?{minPackageQty:quantity}:{})}));
       }}/>}
      {(canSubmit || attempt) && <form className="max-w-2xl space-y-3" onSubmit={event => { event.preventDefault(); void send(new FormData(event.currentTarget)); }}>
        {editingParent && !attempt && !canUploadContract &&
          <p className="text-sm text-muted-foreground">当前医院未授权合同上传。请核对授权后再补传合同。</p>}
        {editingParent && !attempt && canUploadContract && draft.temporary === true &&
          <p className="text-sm text-muted-foreground">临采档案请在建档后补传合同。</p>}
        {((canUploadContract && draft.temporary !== true && !attempt) || attempt?.contract) && <fieldset className="space-y-2 rounded border p-3">
          <legend className="px-1 text-sm font-medium">随申报提交合同（选填）</legend>
          <label className="block text-sm">合同附件
            <Input type="file" accept="application/pdf,image/png,image/jpeg" disabled={sent.isPending || !!receipt?.accepted}
              onChange={event => { setContractFile(event.target.files?.[0] ?? null); setFormError(''); }} />
          </label>
          <label className="block text-sm">合同有效期
            <Input name="contractExpiry" type="date" value={attempt?.contract?.expiry ?? contractExpiry} disabled={!!attempt || sent.isPending}
              onChange={event => setContractExpiry(event.target.value)} />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={hasNearExpiryTerms} onChange={event => setHasNearExpiryTerms(event.target.checked)}
              disabled={!!attempt || sent.isPending} />
            合同约定可申请近效期退货
          </label>
          {hasNearExpiryTerms && <label className="block text-sm">最迟于实物效期前几个月申请退货
            <Input required name="nearExpiryReturnMonths" type="number" min={1} max={120} step={1}
              defaultValue={attempt?.contract?.nearExpiryMonths ?? '6'} disabled={!!attempt || sent.isPending} />
          </label>}
          <label className="block text-sm">普通退换货截止日期
            <Input name="contractDeadline" type="date" value={attempt?.contract?.deadline ?? contractDeadline} disabled={!!attempt || sent.isPending}
              onChange={event => setContractDeadline(event.target.value)} />
          </label>
          <p className="text-xs text-muted-foreground">按合同条款填写。缺少截止日期可能影响普通退货。</p>
        </fieldset>}
        <fieldset disabled={restored.blocked || !canSubmit || !schemaReady || !!attempt || sent.isPending || edit.isPending || batch.blocked || batch.running} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {([['genericName', '通用名', true, 128], ['tradeName', '商品名', false, 128], ['specification', '规格', true, 64],
            ['manufacturer', '生产企业', true, 128], ['dosageForm', '剂型', false, 64], ['approvalNo', '批准文号', false, 32]] as const).map(([key, label, required, max]) => {
             const field=schema.data?.draftFields?.find(f=>f.name===key),needed=field?.required??required;
             return <label key={key} className="space-y-1 text-sm"><span>{label}{needed ? ' *' : ''}</span><Input {...(field?fieldInputConstraints(field):{})} required={needed} maxLength={field?.maxLength??max} value={draft[key] ?? ''} onChange={event => setDraft(value => ({ ...value, [key]: event.target.value }))} /></label>;
            })}
          <label className="space-y-1 text-sm"><span>产品类别</span><select aria-label="提交产品类别" className="w-full rounded border p-2" value={draft.productCategory ?? ''} disabled={!options.data}
            onChange={event => setDraft(value => ({ ...value, productCategory: event.target.value }))}><option value="">暂未分类</option>{(schema.data?.draftProductCategoryOptions??options.data?.productCategories)?.map(item => <option key={item.code} value={item.code}>{item.label}</option>)}</select></label>
          <div className="space-y-1 text-sm">
            <label className="block space-y-1"><span>采购价 *</span>
              <Input type="number"
                {...fieldInputConstraints({name:'purchasePrice',type:'BigDecimal',required:true,minimum:'0',integerDigits:10,fraction:2,...schema.data?.draftFields?.find(f=>f.name==='purchasePrice')})}
                value={draft.purchasePrice ?? ''}
                aria-invalid={showPriceError}
                aria-describedby={showPriceError ? priceErrorId : undefined}
                onInvalid={event => {
                  if (event.currentTarget.validity.valueMissing) setPriceMissing(true);
                }}
                onChange={event => {
                  const price = event.currentTarget.valueAsNumber;
                  setPriceMissing(false);
                  setDraft(value => ({ ...value, purchasePrice: Number.isFinite(price) ? price : undefined }));
                }} />
            </label>
            {showPriceError && <p id={priceErrorId} role="alert" className="text-red-600">请填写采购价</p>}
          </div>
          <DrugDraftFields instance={instance} ownerKey={ownerKey} value={draft} onChange={value=>setDraft(previous=>({...previous,...value}))}/>
        </fieldset>
        {options.isError && <div className="space-y-2">
          <p role="alert" className="text-sm text-red-600">表单字典加载失败：{options.error.message}</p>
          <Button type="button" variant="outline" disabled={options.isFetching} onClick={() => void options.refetch()}>重试加载提交字典</Button>
        </div>}
        {formError && <p role="alert" className="text-sm text-red-600">{formError}</p>}
        {storageError && <p role="alert" className="text-sm text-red-600">{storageError}</p>}
        {attempt && <div className="space-y-2 rounded bg-slate-50 p-3 text-sm"><p>原提交号：{attempt.key}</p><p>{definiteFailure
          ? '本次请求已明确失败。解锁后可修改当前资料，下次提交将使用新提交号。'
          : '资料已锁定。遇到超时请先核实结果，重试会沿用原提交号和原资料。'}</p></div>}
        {sent.isError && !receipt && <p role="alert" className="text-sm text-red-600">{sent.error instanceof ApiError ? sent.error.message : '提交结果待核实，请按原提交号查询，勿新建重复资料。'}</p>}
        {lookup.isError && <p role="alert" className="text-sm text-red-600">{lookup.error instanceof ApiError && lookup.error.status === 404 ? '暂未查到受理结果，不能据此判定提交失败。请稍后继续核实或使用原提交号重试。' : lookup.error.message}</p>}
        {receipt && <Receipt value={receipt} onOpenDrug={onOpenDrug} />}
        <div className="flex flex-wrap gap-2">
          {!receipt?.accepted && <Button type="submit" disabled={restored.blocked || !canSubmit || !optionsReady || edit.isPending || sent.isPending || lookup.isPending || batch.blocked || batch.running}>{sent.isPending ? '提交中…' : attempt ? '用原提交号重试' : editingParent ? '提交新的申请' : '提交资料'}</Button>}
          {attempt && <Button type="button" variant="outline" disabled={sent.isPending || lookup.isPending} onClick={() => lookup.mutate()}>{lookup.isPending ? '核实中…' : '按原提交号核实结果'}</Button>}
          {canSubmit && definiteFailure && <Button type="button" variant="outline" disabled={edit.isPending || sent.isPending || lookup.isPending} onClick={unlockRejectedDraft}>解锁资料并修改</Button>}
          {(receipt?.accepted || definiteFailure) && <Button type="button" variant="outline" disabled={edit.isPending || sent.isPending || lookup.isPending} onClick={newDraft}>开始另一份资料</Button>}
        </div>
      </form>}
      {workspace && <Button type="button" variant="outline" onClick={() => setActiveTab('records')}>查看本人提交记录</Button>}
     </div>
    {canSubmit&&!restored.blocked&&!attempt&&!editingParent&&
     <DrugSyncPanel instance={instance} ownerKey={ownerKey} draft={draft} canSubmit mode="schedule"
       active={!workspace||activeTab==='new'} canSchedule={!sent.isPending&&!batch.blocked&&!batch.running}/>}
    </SubmissionPanel>
    {!createOnly && <SubmissionPanel workspace={workspace} active={activeTab} value="batch">
      {(workspace || canSubmit || batch.rows.length > 0 || batch.error) ? <DrugBatchPreview instance={instance} ownerKey={ownerKey}
        embedded={workspace} canSubmit={canSubmit&&!restored.blocked} canApply={!restored.blocked && !attempt && !editingParent && !edit.isPending && !batch.blocked}
        batch={batch} onApply={value => {setDraft(value);setActiveTab('new');}} onOpenDrug={onOpenDrug} />
        : <p className="text-sm text-muted-foreground">当前账号没有批量申报权限，仍可在本人提交记录中查看已提交的申请。</p>}
    </SubmissionPanel>}
    {!createOnly && <SubmissionPanel workspace={workspace} active={activeTab} value="records"><section className="space-y-3"><div className="flex flex-wrap items-center gap-3"><h3 className="font-medium">本人提交记录</h3><Button variant="outline" disabled={records.isFetching} onClick={() => void records.refetch()}>刷新状态</Button>{workspace && canSubmit && <Button type="button" onClick={() => setActiveTab('new')}>新增资料</Button>}</div>
        <label className="flex items-center gap-2 text-sm">业务状态筛选<select aria-label="业务状态筛选" className="rounded border p-2" value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}><option value="">全部状态</option>{Object.entries(stateLabel).map(([code,label])=><option key={code} value={code}>{label}</option>)}</select></label>
        <form aria-label="按原提交号查申请" className="flex flex-wrap items-end gap-2" onSubmit={event => {
          event.preventDefault();
          const key = searchKey.trim();
          if (!/^[A-Za-z0-9_-]{16,100}$/.test(key)) {
            setMatchedKey('');
            setSearchError('请输入有效的原提交号。');
            return;
          }
          setSearchError('');
          setMatchedKey(key);
          setSearchRevision(value => value + 1);
        }}>
          <label className="space-y-1 text-sm"><span>原提交号</span>
            <Input value={searchKey} onChange={event => { setSearchKey(event.target.value); setSearchError(''); }}
              placeholder="可粘贴批次 CSV 中的提交号" spellCheck={false} autoComplete="off" />
          </label>
          <Button type="submit" variant="outline">查找申请</Button>
        </form>
        {searchError && <p role="alert" className="text-sm text-red-600">{searchError}</p>}
        {matchedKey && !workspace && <section aria-label="按原提交号查找结果">
          <SubmissionReviewByKey key={searchRevision} instance={instance} ownerKey={ownerKey} requestKey={matchedKey}
            onClose={() => setMatchedKey('')} onOpenDrug={onOpenDrug} />
        </section>}
        {workspace && <Dialog open={!!matchedKey} onOpenChange={open=>{if(!open)setMatchedKey('');}}><DialogContent aria-describedby={undefined} className="max-h-[85vh] overflow-y-auto sm:max-w-3xl"><DialogTitle>按提交号查看申请</DialogTitle>
          {matchedKey && <SubmissionReviewByKey key={searchRevision} instance={instance} ownerKey={ownerKey} requestKey={matchedKey} onClose={()=>setMatchedKey('')} onOpenDrug={onOpenDrug&&(id=>{setMatchedKey('');onOpenDrug(id);})}/>}
        </DialogContent></Dialog>}
        {(records.isFetching || pageOutOfRange) && <p role="status">正在查询提交记录…</p>}{records.isError && <p role="alert" className="text-sm text-red-600">{records.error.message}</p>}
        {edit.isError && !edit.variables?.controller.signal.aborted && <p role="alert" className="text-sm text-red-600">{edit.error.message}</p>}
        {recordsReady && !pageOutOfRange && <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm">共 {records.data.totalElements} 条提交<span className="ml-2 text-muted-foreground">每页20条</span></p>
            <nav aria-label="提交记录分页" className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" disabled={page === 1} onClick={() => setPage(1)}>首页记录</Button>
              <Button type="button" variant="outline" disabled={page === 1} onClick={() => setPage(value => value - 1)}>上一页记录</Button>
              <span className="text-sm">第 {page} 页</span><span className="text-sm text-muted-foreground">共 {lastPage} 页</span>
              <Button type="button" variant="outline" disabled={page >= lastPage} onClick={() => setPage(value => value + 1)}>下一页记录</Button>
              <Button type="button" variant="outline" disabled={page >= lastPage} onClick={() => setPage(lastPage)}>末页记录</Button>
            </nav>
          </div>
          <div className="rounded-md border [&>div]:max-h-[60vh] [&>div]:overflow-auto">
            <Table aria-label="本人提交记录">
              <TableHeader className="sticky top-0 z-10 bg-muted">
                <TableRow><TableHead>提交号</TableHead><TableHead>受理</TableHead><TableHead>业务状态</TableHead><TableHead>操作</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {records.data.content.map(item => <TableRow key={item.id}>
                  <TableCell className="min-w-48 max-w-sm whitespace-normal">
                    <p className="break-all font-mono text-xs">{item.submissionKey}</p>
                    <p className="mt-1 truncate text-xs text-muted-foreground" title={item.genericName || '药品资料'}>{item.genericName || '药品资料'}</p>
                  </TableCell>
                  <TableCell>{item.accepted ? 'SPD 已接收' : '待核实'}</TableCell>
                  <TableCell>{item.businessStatus ? stateLabel[item.businessStatus] ?? item.businessStatus : '待查询'}</TableCell>
                  <TableCell><div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" aria-haspopup="dialog"
                      onClick={event => { historyTrigger.current = event.currentTarget; setHistoryId(item.id); }}>查看资料与历史</Button>
                    {item.businessStatus === 'IMPORTED' && item.formalDrugId && onOpenDrug && <Button type="button" variant="outline" onClick={() => onOpenDrug(item.formalDrugId!)}>查看正式药品</Button>}
                    {canSubmit && item.businessStatus === 'REJECTED' && !item.supersededBy && !item.formalDrugId && <Button type="button" variant="outline" disabled={edit.isPending || sent.isPending || lookup.isPending || batch.blocked || batch.running || (!!attempt && !receipt?.accepted && !definiteFailure)} onClick={() => loadCorrection(item.id)}>修改后重新申请</Button>}
                  </div></TableCell>
                </TableRow>)}
                {records.data.totalElements === 0 && <TableRow><TableCell colSpan={4} className="py-8 text-center text-muted-foreground">尚无本人提交记录。</TableCell></TableRow>}
              </TableBody>
            </Table>
          </div>
          <p className="text-xs text-muted-foreground">受理成功不代表审批通过或正式准入，资料明细及各次变更请点击“查看资料与历史”。</p>
        </>}
      </section>
      <Dialog open={!!historyId} onOpenChange={open => { if (!open) setHistoryId(''); }}>
        <DialogContent aria-describedby={undefined} className="max-h-[85vh] overflow-y-auto sm:max-w-3xl"
          onCloseAutoFocus={event => {
            if (historyTrigger.current?.isConnected) {
              event.preventDefault();
              historyTrigger.current.focus();
            }
            historyTrigger.current = null;
          }}>
          <DialogTitle className="sr-only">资料与变更历史</DialogTitle>
          {historyId && <SubmissionReview key={`${ownerKey}:${instance}:${historyId}`}
            instance={instance} ownerKey={ownerKey} id={historyId} onSelect={setHistoryId}
            onClose={() => setHistoryId('')} onOpenDrug={onOpenDrug && (id => {
              historyTrigger.current = null;
              setHistoryId('');
              onOpenDrug(id);
            })} />}
        </DialogContent>
      </Dialog></SubmissionPanel>}
    {workspace && <SubmissionPanel workspace active={activeTab} value="operations"><DrugOperations instance={instance} ownerKey={ownerKey} embedded active={activeTab === 'operations'}/></SubmissionPanel>}
  </div>;
  return workspace ? <Tabs value={activeTab} onValueChange={setActiveTab} activationMode="manual" aria-label="药品资料申报工作区">
    <div className="overflow-x-auto"><TabsList aria-label="药品资料申报板块" className="h-auto min-w-max w-full justify-start rounded-none border-b bg-transparent p-0">
      {([['records','本人提交记录'],['new','资料申报'],['batch','批量导入'],['operations','本人对接记录']] as const).map(([value,label]) =>
        <TabsTrigger key={value} value={value} className="flex-none rounded-none border-0 border-b-2 border-transparent px-4 py-3 data-[state=active]:border-blue-600 data-[state=active]:bg-transparent data-[state=active]:text-blue-700">{label}</TabsTrigger>)}
    </TabsList></div>
    {attempt&&!receipt?.accepted&&activeTab!=='new'&&<div className="flex flex-wrap items-center gap-3 rounded border p-3 text-sm"><p>当前有未结束的单条资料，请返回申报页查看或核实结果。</p><Button type="button" variant="outline" onClick={()=>setActiveTab('new')}>返回待处理资料</Button></div>}
    {content}
  </Tabs> : createOnly ? content : <details open={createOnly || open} className="rounded border bg-white p-4" onToggle={event => {
    const expanded = event.currentTarget.open;setOpen(expanded);if (!expanded) activeEdit.current?.abort();
  }}><summary className="cursor-pointer font-medium">资料提交与本人记录</summary><div className="mt-4">{content}</div></details>;
}
