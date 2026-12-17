import type {DrugIdentifier} from '../../services/drugCatalogFields';
import { useQuery } from '@tanstack/react-query';
import { ApiError } from '../../lib/api';
import { getSubmissionDraft, getSubmissionHistory, type SubmissionDraft } from '../../services/drugSubmissions';
import { Button } from '../ui/button';
import { drugFieldLabels } from '../../services/drugCatalogFields';

const fields = [
  ['genericName', '通用名'], ['tradeName', '商品名'], ['specification', '规格'], ['manufacturer', '生产企业'],
  ['dosageForm', '剂型'], ['approvalNo', '批准文号'], ['productCategory', '产品类别代码'],
  ['purchaseCategory', '采购类别'], ['purchaseUnit', '采购单位'], ['purchasePrice', '采购价'],
] as const;
const labels: Record<string, string> = { PENDING: '待审批', APPROVED: '审批通过，待纳入', IMPORTED: '已纳入目录', REJECTED: '已驳回', TEMPORARY_PROFILE: '临采档案' };
const freshReview = { staleTime: 0, gcTime: 0, retry: false } as const;

function accessUnavailable(error: Error | null) {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}

function value(draft: SubmissionDraft, field: keyof SubmissionDraft) {
  const result = draft[field];
  return result == null || result === '' ? '未填写' : String(result);
}

export default function SubmissionReview({ instance, ownerKey, id, onSelect, onClose, onOpenDrug }: {
  instance: string; ownerKey: string; id: string; onSelect: (id: string) => void; onClose: () => void;
  onOpenDrug?: (id: DrugIdentifier) => void;
}) {
  const current = useQuery({ ...freshReview, queryKey: ['drug-submission-review', instance, ownerKey, id], queryFn: ({ signal }) => getSubmissionDraft(instance, id, signal) });
  const history = useQuery({ ...freshReview, queryKey: ['drug-submission-history', instance, ownerKey, id], queryFn: ({ signal }) => getSubmissionHistory(instance, id, signal) });
  const denied = accessUnavailable(current.error) || accessUnavailable(history.error);
  const checking = current.isFetching || history.isFetching;
  const details = current.isSuccess && !checking && !denied ? current.data : undefined;
  const parentId = details?.receipt.parentSubmissionId;
  const previous = useQuery({ ...freshReview, queryKey: ['drug-submission-review', instance, ownerKey, parentId],
    queryFn: ({ signal }) => getSubmissionDraft(instance, parentId!, signal), enabled: !!parentId });
  const receipt = details?.receipt;
  const historyItems = history.isSuccess && !history.isFetching ? history.data : undefined;
  return <section aria-label="资料与变更历史" className="space-y-4 rounded border bg-slate-50 p-4">
    <div className="flex flex-wrap items-center gap-3"><h3 className="font-medium">资料与变更历史</h3>
      <Button variant="outline" disabled={checking} onClick={() => { void current.refetch(); void history.refetch(); }}>刷新资料和状态</Button>
      <Button variant="outline" onClick={onClose}>关闭资料查看</Button></div>
    <p className="text-sm text-slate-500">显示 SPD 当前保存的各次申请资料和字段变化，审批结果以院方处理为准。</p>
    {denied && <p role="alert" className="text-sm text-red-600">当前申请不可访问，请确认登录状态和医院授权。</p>}
    {!denied && current.isFetching && <p role="status">正在读取申请资料…</p>}
    {!denied && !current.isFetching && history.isFetching && <p role="status">正在读取提交历史…</p>}
    {!denied && current.isError && <p role="alert" className="text-sm text-red-600">资料读取失败：{current.error.message}。暂无法确认当前审批状态。</p>}
    {details && receipt && <>
      <div className="space-y-1 text-sm"><p className="break-all">当前查看提交号：{receipt.submissionKey}</p>
        <p>业务状态：{receipt.businessStatus ? labels[receipt.businessStatus] ?? receipt.businessStatus : '待查询'}</p>
        <p>待审引用：{receipt.pendingId ?? '待核实'}；正式目录引用：{receipt.formalDrugId ?? '尚未形成'}</p></div>
      <div className="flex flex-wrap gap-2">
        {receipt.businessStatus === 'IMPORTED' && receipt.formalDrugId && onOpenDrug && <Button type="button" variant="outline"
          onClick={() => onOpenDrug(receipt.formalDrugId!)}>查看正式药品</Button>}
        {parentId && <Button variant="outline" onClick={() => onSelect(parentId)}>查看上一次申请</Button>}
        {receipt.supersededBy && <Button variant="outline" onClick={() => onSelect(receipt.supersededBy!)}>查看后续申请</Button>}
      </div>
      {parentId && previous.isFetching && <p>正在读取上一次申请以对比…</p>}
      {previous.isError && <p role="alert" className="text-sm text-red-600">上一次申请读取失败，暂不能判断字段变化：{previous.error.message}</p>}
      <div className="overflow-x-auto"><table className="w-full text-left text-sm"><caption className="mb-2 text-left font-medium">{parentId ? '与上一次申请的资料对比' : '申请资料'}</caption>
        <thead><tr><th className="p-2">字段</th>{parentId && <th className="p-2">上一次申请</th>}<th className="p-2">当前申请</th>{parentId && <th className="p-2">变化</th>}</tr></thead>
        <tbody>{[...new Set([...fields.map(([field])=>field), ...Object.keys(details.draft), ...(previous.isSuccess ? Object.keys(previous.data.draft) : [])])].map(key => {
          const field = key as keyof SubmissionDraft, label = drugFieldLabels[key] ?? key;
          const currentValue = value(details.draft, field);
          const oldValue = previous.isSuccess && !previous.isFetching ? value(previous.data.draft, field) : undefined;
          const changed = oldValue !== undefined && oldValue !== currentValue;
          return <tr key={field} className={changed ? 'border-t bg-amber-50' : 'border-t'}><th scope="row" className="p-2 font-normal">{label}</th>
            {parentId && <td className="break-all p-2">{oldValue ?? '暂不可用'}</td>}<td className="break-all p-2">{currentValue}</td>
            {parentId && <td className="p-2">{oldValue === undefined ? '待核实' : changed ? '已变化' : '相同'}</td>}</tr>;
        })}</tbody></table></div>
    </>}
    {details && <div className="space-y-2"><h4 className="text-sm font-medium">当前申请的提交历史</h4>
      {history.isFetching && <p>正在加载历史…</p>}
      {history.isError && <p role="alert" className="text-sm text-red-600">历史读取失败：{history.error.message}</p>}
      {historyItems?.length === 0 && <p className="text-sm">SPD 未返回提交历史。</p>}
      {historyItems?.map(item => <article key={item.revision} className="space-y-1 border-t pt-2 text-sm">
        <p>版本 {item.revision} · {item.action === 'SUBMITTED' ? '首次提交' : item.action === 'RESUBMITTED' ? '重新申请' : item.action}</p>
        <p>记录时间：{String(item.createdAt ?? '未提供')}</p><p>{item.genericName} · 当前业务状态：{labels[item.businessStatus] ?? item.businessStatus}</p>
        <p>待审引用：{item.pendingId}</p>{item.rejectionReason && <p>驳回原因：{item.rejectionReason}</p>}
      </article>)}
    </div>}
  </section>;
}

