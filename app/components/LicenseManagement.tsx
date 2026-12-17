import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  deleteTypedLicenseDraft, exportTypedLicenses, listLicenseSubmissions, queryTypedLicenses,
  readTypedLicenseAttachment, rollbackLicenseSubmission, submitTypedLicenseDraft,
  type LicenseSubmission, type LicenseSubmissionState, type TypedLicenseFilters, type TypedLicenseRow,
} from '../services/licenses';
import { getLicenseDrug } from '../services/drugRemote';
import LicenseDraftDialog from './LicenseDraftDialog';
import LicenseAttachment from './LicenseAttachment';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog';
import LicenseSyncDialog from './LicenseSyncDialog';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table';

const submissionPageSize = 15;
type LicenseTab = 'catalog' | 'submissions' | 'drafts';

function LicensePagination({ page, total, size, onPage, busy = false, alwaysShow = false }: {
  page: number; total: number; size: number; onPage: (page: number) => void; busy?: boolean; alwaysShow?: boolean;
}) {
  const pages = Math.max(1, Math.ceil(total / size));
  const pageNumbers = [...new Set([1, page - 1, page, page + 1, pages])]
    .filter(value => value > 0 && value <= pages).sort((a, b) => a - b);
  return <nav aria-label="证照分页" className="flex flex-wrap items-center gap-2 text-sm">
    <span className="text-muted-foreground">共 {total} 条 · 第 {page} / {pages} 页</span>
    {(alwaysShow || pages > 1) && <>
      {pageNumbers.map((number, index) => <span className="inline-flex items-center gap-2" key={number}>
        {index > 0 && number - pageNumbers[index - 1]! > 1 && <span>…</span>}
        <Button type="button" size="sm" variant={number === page ? 'default' : 'outline'} disabled={busy}
          aria-current={number === page ? 'page' : undefined} aria-label={`第 ${number} 页`} onClick={() => onPage(number)}>{number}</Button>
      </span>)}
      <form className="flex items-center gap-2" key={page} onSubmit={event => {
        event.preventDefault();
        const next = Number(new FormData(event.currentTarget).get('page'));
        if (Number.isInteger(next) && next >= 1 && next <= pages) onPage(next);
      }}>
        <Input name="page" aria-label="跳转页码" type="number" min={1} max={pages} defaultValue={page} className="w-20" required />
        <Button type="submit" variant="outline" size="sm" disabled={busy}>跳转</Button>
      </form>
    </>}
  </nav>;
}

const groups = [
  { label: '企业证照', items: [
    ['BUSINESS', '营业执照'], ['OPERATION', '经营许可证'], ['GSP', 'GSP 证书'],
    ['GMP', 'GMP 证书'], ['AUTHORIZATION', '授权书'], ['QUALITY_AGREEMENT', '质量协议'],
    ['MANUFACTURING', '生产许可证'], ['MANUFACTURER_AUTHORIZATION', '厂家授权书'],
    ['LEGAL_REPRESENTATIVE_AUTHORIZATION', '法人代表人授权书'],
    ['LEGAL_REPRESENTATIVE_ID', '法定代表人身份证'], ['AUTHORIZED_PERSON_ID', '被授权人身份证'],
  ] },
  { label: '产品资质', items: [
    ['DRUG_REGISTRATION', '药品注册证书'], ['IMPORT_REGISTRATION', '进口注册证'],
    ['INSPECTION', '检验报告'], ['PACKAGE_INSERT', '说明书'], ['BIO_BATCH', '生物制品批签发'],
    ['SUPPLEMENT', '补充批件'], ['DEVICE_REGISTRATION', '医疗器械注册证'],
  ] },
  { label: '业务资料', items: [
    ['CONTRACT', '合同'], ['TEMPORARY_PURCHASE', '临采申请单'],
    ['EMERGENCY_PURCHASE', '紧急采购单'], ['NEGOTIATION', '议价表'],
  ] },
] as const;

const legacyReviewType = 'LEGACY_REVIEW';

const emptyFilters: TypedLicenseFilters = {
  type: '', hospitalId: '', supplierId: '', drugId: '', productId: '', licenseNo: '',
};

const idFields = [
  ['hospitalId', '医院 ID'], ['supplierId', '供应商 ID'],
  ['drugId', '品规 ID'], ['productId', '商品 ID'],
] as const;

const draftTypes = [
  ...groups[0].items.slice(0, 6).map(([code, label]) => ({ code, label, enterprise: true })),
  ...groups[1].items.slice(0, 6).map(([code, label]) => ({ code, label, enterprise: false })),
];

const submissionLabels: Record<LicenseSubmissionState, string> = {
  QUEUED: '待发送',
  SENDING: '发送中',
  PENDING: '待院方审核',
  APPROVED: '院方已批准',
  REJECTED: '已驳回 · 待回滚',
  FAILED: '发送失败',
  ROLLED_BACK: '已回滚',
};

const beijingDateTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23',
});
const lockedSubmissions = new Set<LicenseSubmissionState>(['QUEUED', 'SENDING', 'PENDING', 'REJECTED']);
type LicenseAction = { mode: 'delete' | 'submit'; row: Pick<TypedLicenseRow, 'id' | 'instanceId' | 'revision' | 'licenseNo' | 'hospitalName'>; type: string }
  | { mode: 'rollback'; job: LicenseSubmission };

function DrugLabel({ row, ownerKey }: { row: TypedLicenseRow; ownerKey?: string }) {
  const detail = useQuery({
    queryKey: ['license-drug-label', ownerKey, row.instanceId, row.drugRef],
    queryFn: ({ signal }) => getLicenseDrug(row.instanceId!, row.drugRef!, signal),
    enabled: !!row.instanceId && !!row.drugRef && row.drugRef !== '0' && (!row.relatedProduct || row.relatedProduct === '-'),
    retry: false,
    refetchOnWindowFocus: false,
  });
  if (row.relatedProduct && row.relatedProduct !== '-') return <>{row.relatedProduct}</>;
  if (detail.data) return <>{[detail.data.genericName, detail.data.specification, detail.data.hospitalDrugCode]
    .filter(Boolean).join(' · ') || row.drugRef}</>;
  if (detail.isFetching) return <span className="text-muted-foreground">正在读取品规…</span>;
  if (detail.isError) return <span>品规 {row.drugRef}（详情暂不可用）</span>;
  return <>{row.drugRef && row.drugRef !== '0' ? row.drugRef : row.productId ?? '—'}</>;
}

export default function LicenseManagement({ ownerKey, canSync = false, canManage = false, canReviewLegacy = false }: {
  ownerKey?: string;
  canSync?: boolean;
  canManage?: boolean;
  canReviewLegacy?: boolean;
} = {}) {
  const queryClient = useQueryClient();
  const [selectedPreview, setPreview] = useState<{ type: string; id: number; title: string } | null>(null);
  const [draftEditor, setDraftEditor] = useState<{ type: string; row?: TypedLicenseRow } | null>(null);
  const [action, setAction] = useState<LicenseAction | null>(null);
  const [scheduled, setScheduled] = useState(false);
  const [scheduledTime, setScheduledTime] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [syncOpen, setSyncOpen] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');
  const [draft, setDraft] = useState(emptyFilters);
  const [submittedFilters, setApplied] = useState<TypedLicenseFilters | null>(null);
  const [page, setPage] = useState(1);
  const [tab, setTab] = useState<LicenseTab>('catalog');
  const [submissionPage, setSubmissionPage] = useState(1);
  const view = tab === 'drafts' ? 'drafts' : 'catalog';
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const exportRequest = useRef<AbortController | null>(null);
  const draftType = !canReviewLegacy && draft.type === legacyReviewType ? '' : draft.type;
  const legacyQueryBlocked = !canReviewLegacy && submittedFilters?.type === legacyReviewType;
  const legacyPreviewBlocked = !canReviewLegacy && selectedPreview?.type === legacyReviewType;
  const applied = legacyQueryBlocked ? null : submittedFilters;
  const preview = legacyPreviewBlocked ? null : selectedPreview;

  const clearExport = useCallback(() => {
    exportRequest.current?.abort();
    exportRequest.current = null;
    setExporting(false);
    setExportError('');
  }, []);
  useEffect(() => () => exportRequest.current?.abort(), [ownerKey]);
  useEffect(() => {
    if (draft.type !== draftType) setDraft(current => ({ ...current, type: draftType }));
    if (legacyQueryBlocked) {
      setApplied(null);
      setPage(1);
      clearExport();
    }
    if (legacyPreviewBlocked) setPreview(null);
  }, [clearExport, draft.type, draftType, legacyQueryBlocked, legacyPreviewBlocked]);

  const results = useQuery({
    queryKey: ['typed-licenses', ownerKey, applied, page, view],
    queryFn: ({ signal }) => queryTypedLicenses(applied!, page, signal, view),
    enabled: applied !== null && tab !== 'submissions',
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const attachment = useQuery({
    queryKey: ['typed-license-attachment', ownerKey, preview?.type, preview?.id],
    queryFn: ({ signal }) => readTypedLicenseAttachment(preview!.type, preview!.id, signal),
    enabled: preview !== null,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const submissions = useQuery({
    queryKey: ['license-submissions', ownerKey],
    queryFn: ({ signal }) => listLicenseSubmissions(signal),
    enabled: canManage,
    retry: false,
    refetchInterval: 15_000,
  });
  const workflowKnown = submissions.data !== undefined;
  const jobs = canManage ? submissions.data ?? [] : [];
  const rejected = jobs.filter(job => job.state === 'REJECTED');
  const submissionRows = [...rejected, ...jobs.filter(job => job.state !== 'REJECTED')];
  const displayedSubmissionPage = Math.min(submissionPage, Math.max(1, Math.ceil(submissionRows.length / submissionPageSize)));
  const pageSubmissions = submissionRows.slice((displayedSubmissionPage - 1) * submissionPageSize, displayedSubmissionPage * submissionPageSize);
  const latestJobs = new Map<string, LicenseSubmission>();
  for (const job of jobs) {
    const key = `${job.type}:${job.instanceId}:${job.licenseId}`;
    if (!latestJobs.has(key)) latestJobs.set(key, job);
  }
  const typeLabel = groups.map(group => group.items.find(([code]) => code === applied?.type)?.[1])
    .find(label => label !== undefined);
  const legacyResult = applied?.type === legacyReviewType;
  const enterpriseType = groups[0].items.some(([code]) => code === applied?.type);
  const showActions = canManage && draftTypes.some(item => item.code === applied?.type);
  const resultColumns = ['证照编号', '证照类型', '医院', '供应商', ...(!enterpriseType ? ['品规或商品'] : []),
    '签发日期', '到期日期', '附件', ...(legacyResult ? ['复核原因'] : []), ...(showActions ? ['审核状态', '操作'] : [])];
  const total = results.data?.total ?? 0;


  async function download() {
    if (!applied || exportRequest.current) return;
    const controller = new AbortController();
    exportRequest.current = controller;
    setExporting(true);
    setExportError('');
    try {
      const { blob, fileName } = await exportTypedLicenses(applied, controller.signal, view);
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName || '证照查询结果.xlsx';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      if (!controller.signal.aborted) setExportError(error instanceof Error ? error.message : '证照导出失败');
    } finally {
      if (exportRequest.current === controller) {
        exportRequest.current = null;
        setExporting(false);
      }
    }
  }

  function openAction(next: LicenseAction) {
    setActionError('');
    setScheduled(false);
    setScheduledTime('');
    setAction(next);
  }

  async function confirmAction() {
    if (!action || actionBusy) return;
    let sendAt: string | undefined;
    if (action.mode === 'submit' && scheduled) {
      sendAt = scheduledTime ? `${scheduledTime}:00+08:00` : undefined;
      if (!sendAt || !(Date.parse(sendAt) > Date.now())) {
        setActionError('请选择晚于当前时间的发送时间');
        return;
      }
    }
    setActionBusy(true);
    setActionError('');
    try {
      if (action.mode === 'rollback') {
        const { job } = action;
        await rollbackLicenseSubmission(job);
        await queryClient.cancelQueries({ queryKey: ['license-submissions', ownerKey], exact: true });
        queryClient.setQueryData<LicenseSubmission[]>(['license-submissions', ownerKey], current =>
          current?.map(item => item.submissionKey === job.submissionKey ? { ...item, state: 'ROLLED_BACK' } : item));
        void submissions.refetch();
        if (applied) void results.refetch();
        setSyncMessage('已完成回滚。');
      } else {
        const { row, type, mode } = action;
        if (!row.instanceId || !row.revision) return;
        if (mode === 'delete') {
          await deleteTypedLicenseDraft(type, row.id, row.instanceId, row.revision);
          setSyncMessage('证照资料已删除。');
          if (page > 1 && results.data?.records.length === 1) setPage(page - 1);
          else void results.refetch();
        } else {
          const job = await submitTypedLicenseDraft(type, row.id, row.instanceId, row.revision, sendAt);
          setSyncMessage(`${submissionLabels[job.state]}。申报号 ${job.submissionKey}`);
          await queryClient.cancelQueries({ queryKey: ['license-submissions', ownerKey], exact: true });
          queryClient.setQueryData<LicenseSubmission[]>(['license-submissions', ownerKey], previous => [
            {
              ...job, type, instanceId: row.instanceId!, hospitalName: row.hospitalName || undefined,
              licenseId: row.id, licenseNo: row.licenseNo || '', revision: row.revision!,
              decisionReason: null, lastError: null,
            },
            ...(previous ?? []).filter(item => item.submissionKey !== job.submissionKey),
          ]);
          setTab('submissions');
          setSubmissionPage(1);
          void submissions.refetch();
        }
      }
      setAction(null);
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : '证照操作失败');
    } finally {
      setActionBusy(false);
    }
  }

  function changeType(type: string) {
    if (type === legacyReviewType && !canReviewLegacy) return;
    clearExport();
    setDraft(current => ({
      ...current, type, ...(type === legacyReviewType ? { supplierId: '', drugId: '' } : {}),
    }));
    setApplied(null);
    setPage(1);
  }

  function reset() {
    clearExport();
    setDraft(emptyFilters);
    setApplied(null);
    setPage(1);
  }

  return <Tabs value={tab} className="space-y-4" onValueChange={value => {
    clearExport();
    setPage(1);
    setTab(value as LicenseTab);
  }}>
    <form aria-label="证照查询" className="rounded-lg border border-border bg-background p-5"
      onSubmit={event => {
        event.preventDefault();
        if (tab === 'submissions') setTab('catalog');
        if (!draftType || draftType === 'ALL') {
          setApplied(null);
          setPage(1);
          return;
        }
        clearExport();
        if (page === 1 && applied && Object.keys(draft).every(key =>
          draft[key as keyof TypedLicenseFilters].trim() === applied[key as keyof TypedLicenseFilters].trim())) {
          void results.refetch();
          return;
        }
        setApplied(draft);
        setPage(1);
      }}>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <label className="space-y-2 text-sm">
          <span>证照类型</span>
          <select className="h-9 w-full rounded-md border border-input bg-input-background px-3"
            value={draftType} onChange={event => changeType(event.target.value)}>
            <option value="">请选择具体类型</option>
            <option value="ALL">全部</option>
            {groups.map(group => <optgroup key={group.label} label={group.label}>
              {group.items.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </optgroup>)}
            {canReviewLegacy && <option value={legacyReviewType}>历史证照待复核</option>}
          </select>
        </label>
        <label className="space-y-2 text-sm">
          <span>证照编号</span>
          <Input maxLength={draftType === legacyReviewType ? 80 : 64} value={draft.licenseNo}
            onChange={event => setDraft(current => ({ ...current, licenseNo: event.target.value }))} />
        </label>
        {idFields.filter(([field]) => draftType !== legacyReviewType || (field !== 'supplierId' && field !== 'drugId'))
          .map(([field, label]) => <label key={field} className="space-y-2 text-sm">
            <span>{label}</span>
            <Input inputMode="numeric" pattern="[1-9][0-9]*" maxLength={19} value={draft[field]}
              onChange={event => setDraft(current => ({ ...current, [field]: event.target.value }))} />
          </label>)}
      </div>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {canManage && <Button type="button" variant="outline"
          onClick={() => setDraftEditor({ type: draftType })}>新增证照</Button>}
        {canSync && <Button type="button" variant="outline" onClick={() => {
          setSyncMessage('');
          setSyncOpen(true);
        }}>同步证照</Button>}
        <Button type="button" variant="outline" onClick={reset}>重置</Button>
        <Button type="submit" disabled={results.isFetching}>查询</Button>
      </div>
    </form>

      <TabsList aria-label="证照管理视图">
        <TabsTrigger value="catalog">证照目录</TabsTrigger>
        {canManage && <TabsTrigger value="submissions">提交记录</TabsTrigger>}
        {canManage && <TabsTrigger value="drafts">草稿箱</TabsTrigger>}
      </TabsList>
    {syncMessage && <p role="status" className="text-sm">{syncMessage}</p>}
    {canManage && submissions.isError && <p role="alert" className="text-sm text-destructive">
      审核状态暂时无法读取。{' '}
      <Button variant="outline" size="sm" onClick={() => void submissions.refetch()}>重试</Button>
    </p>}
    {canManage && <TabsContent value="submissions"><section aria-labelledby="license-submissions-title"
      className="overflow-hidden rounded-lg border border-border bg-background">
      <div className="flex flex-wrap items-center justify-between gap-2 p-4">
        <h2 id="license-submissions-title" className="font-medium">证照提交记录（{submissionRows.length}）</h2>
        {!!rejected.length && <section aria-label="待回滚证照" className="text-sm font-medium text-destructive">
          待回滚证照（{rejected.length}）
        </section>}
      </div>
      <div className="border-t border-border">
        <Table aria-label="证照提交记录">
          <TableHeader className="sticky top-0 z-10 bg-muted">
            <TableRow>
              {['证照编号', '证照类型', '医院', '申报号', '计划发送（北京时间）', '提交状态', '说明'].map(label =>
                <TableHead key={label} scope="col">{label}</TableHead>)}
            </TableRow>
          </TableHeader>
          <TableBody>
            {!pageSubmissions.length && <TableRow><TableCell colSpan={7} className="py-6 text-center text-muted-foreground">
              {submissions.isPending ? '正在读取提交记录…' : '暂无提交记录'}
            </TableCell></TableRow>}
            {pageSubmissions.map(job => {
              const needsRollback = job.state === 'REJECTED';
              const decision = job.decisionReason || (needsRollback ? '院方未填写驳回原因' : '');
              const scheduledAt = new Date(job.scheduledAt);
              return <TableRow key={job.submissionKey}>
                <TableCell className="max-w-48 break-all whitespace-normal">{job.licenseNo || '—'}</TableCell>
                <TableCell>{draftTypes.find(item => item.code === job.type)?.label || job.type}</TableCell>
                <TableCell>{job.hospitalName || job.instanceId}</TableCell>
                <TableCell className="min-w-36 max-w-52 break-all font-mono text-xs whitespace-normal">
                  {job.submissionKey}
                </TableCell>
                <TableCell>
                  {Number.isNaN(scheduledAt.getTime()) ? '—' : <time dateTime={job.scheduledAt}>
                    {beijingDateTime.format(scheduledAt)}
                  </time>}
                </TableCell>
                <TableCell className={needsRollback ? 'font-medium text-destructive' : undefined}>
                  {submissionLabels[job.state]}
                  {needsRollback && <Button type="button" variant="outline" size="sm" className="mt-2 flex" aria-haspopup="dialog"
                    onClick={() => openAction({ mode: 'rollback', job })}>回滚此证照</Button>}
                </TableCell>
                <TableCell className="min-w-36 max-w-xs whitespace-normal [overflow-wrap:anywhere]">
                  {decision && <p>{decision}</p>}
                  {job.lastError && <p>{job.lastError}</p>}
                  {!decision && !job.lastError && '—'}

                </TableCell>
              </TableRow>;
            })}
          </TableBody>
        </Table>
      </div>
      <div className="border-t p-4"><LicensePagination page={displayedSubmissionPage} total={submissionRows.length}
        size={submissionPageSize} onPage={setSubmissionPage} alwaysShow /></div>
    </section></TabsContent>}
    {canSync && syncOpen && <LicenseSyncDialog ownerKey={ownerKey} onClose={() => setSyncOpen(false)}
      onSynced={() => {
        clearExport();
        setApplied(null);
        setPage(1);
        setSyncOpen(false);
        setSyncMessage('同步已完成。请选择具体证照类型并点击查询查看结果。');
      }} />}

    {canManage && draftEditor && <LicenseDraftDialog ownerKey={ownerKey} types={draftTypes}
      initialType={draftEditor.type} row={draftEditor.row} onClose={() => setDraftEditor(null)}
      onSaved={(type, licenseNo, target) => {
        const editing = !!draftEditor.row;
        setDraftEditor(null);
        setTab('drafts');
        clearExport();
        const filters = { ...emptyFilters, type, licenseNo };
        setDraft(filters);
        setPage(1);
        setApplied(filters);
        void queryClient.invalidateQueries({ queryKey: ['typed-licenses', ownerKey] });
        if (target) openAction({ mode: 'submit', row: { ...target, licenseNo, hospitalName: null }, type });
        setSyncMessage(editing ? '证照已保存。' : '证照已保存为草稿。请在下方证照行点击「提交院方」并确认发送。');
      }} />}

    <Dialog open={action !== null} onOpenChange={open => { if (!open && !actionBusy) setAction(null); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{action?.mode === 'delete' ? '删除证照资料'
            : action?.mode === 'rollback' ? '回滚驳回版本' : '提交证照审核'}</DialogTitle>
          <DialogDescription>{action?.mode === 'delete'
            ? '从 MCP 列表移除此证照。院方正式记录和已提交申请仍由院方处理。'
            : action?.mode === 'rollback'
              ? `${action.job.hospitalName || action.job.instanceId} · ${action.job.licenseNo}。恢复上次生效版本；首次申报且没有生效版本的证照将从列表移除。`
              : '当前版本将由后台发送至所选医院，等待院方审核。'}</DialogDescription>
        </DialogHeader>
        {action?.mode === 'submit' && <fieldset disabled={actionBusy} className="space-y-3 text-sm">
          <legend className="font-medium">发送时间</legend>
          <label className="flex items-center gap-2"><input type="radio" name="license-send-time"
            checked={!scheduled} onChange={() => setScheduled(false)} />尽快发送</label>
          <label className="flex items-center gap-2"><input type="radio" name="license-send-time"
            checked={scheduled} onChange={() => setScheduled(true)} />定时发送</label>
          {scheduled && <label className="block space-y-2">
            <span>计划发送时间（北京时间）</span>
            <Input type="datetime-local" value={scheduledTime} onChange={event => setScheduledTime(event.target.value)} />
          </label>}
        </fieldset>}
        {actionError && <p role="alert" className="text-sm text-destructive">{actionError}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={actionBusy} onClick={() => setAction(null)}>取消</Button>
          <Button variant={action?.mode === 'delete' || action?.mode === 'rollback' ? 'destructive' : 'default'} disabled={actionBusy}
            onClick={() => void confirmAction()}>{actionBusy ? '处理中…' : '确认'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog open={preview !== null} onOpenChange={open => { if (!open) setPreview(null); }}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>证照附件预览</DialogTitle>
          <DialogDescription>{preview?.title}</DialogDescription>
        </DialogHeader>
        {attachment.isFetching && <p role="status">正在读取附件…</p>}
        {attachment.isError && <p role="alert">{attachment.error.message}</p>}
        {attachment.isSuccess && !attachment.isFetching &&
          <LicenseAttachment {...attachment.data} title={preview?.title || '证照附件'} />}
      </DialogContent>
    </Dialog>

    {tab !== 'submissions' && <TabsContent value={tab}><section aria-label="证照查询结果" aria-busy={results.isFetching}
      className="overflow-hidden rounded-lg border border-border bg-background">
      <Table>
        <TableHeader className="bg-muted/30">
          <TableRow>
            {resultColumns.map(label => <TableHead key={label}>{label}</TableHead>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          {applied && !results.isFetching && !results.isError && results.data?.records.map(row => {
            const job = showActions ? latestJobs.get(`${applied.type}:${row.instanceId}:${row.id}`) : undefined;
            const currentJob = job && (job.revision === row.revision ||
              (job.restoredRevision != null && job.restoredRevision === row.revision) || lockedSubmissions.has(job.state)) ? job : undefined;
            const locked = !!currentJob && lockedSubmissions.has(currentJob.state);
            return <TableRow key={row.id}>
              <TableCell>{row.licenseNo || '—'}</TableCell>
              <TableCell>{(legacyResult ? row.licenseName : typeLabel) || '—'}</TableCell>
              <TableCell>{row.hospitalName || row.hospitalId || '—'}</TableCell>
              <TableCell>{legacyResult ? '—' : row.supplierName || row.supplierId || '—'}</TableCell>
              {!enterpriseType && <TableCell>{legacyResult ? row.relatedProduct || row.productId || '—'
                : <DrugLabel row={row} ownerKey={ownerKey} />}</TableCell>}
              <TableCell>{row.issueDate || '—'}</TableCell>
              <TableCell>{row.expiryDate || '—'}</TableCell>
              <TableCell>{row.hasAttachment
                ? <Button size="sm" variant="outline" onClick={() => setPreview({
                  type: applied.type, id: row.id, title: row.attachmentName || row.licenseNo || '证照附件',
                })}>{row.attachmentName || '预览附件'}</Button>
                : '—'}</TableCell>
              {legacyResult && <TableCell className="min-w-36 max-w-xs whitespace-normal [overflow-wrap:anywhere]">
                {row.remark || '—'}
              </TableCell>}
              {showActions && <>
                <TableCell>{currentJob ? submissionLabels[currentJob.state]
                  : !workflowKnown ? '待核实' : row.editable && row.canSubmit ? '未提交' : '—'}</TableCell>
                <TableCell>
                {tab === 'catalog' ? (row.editable && row.instanceId && row.revision && workflowKnown && !locked
                  ? <Button size="sm" variant="ghost" onClick={() => setDraftEditor({ type: applied.type, row })}>编辑</Button>
                  : '—') : currentJob?.state === 'REJECTED'
                  ? <Button size="sm" variant="outline" onClick={() => openAction({ mode: 'rollback', job: currentJob })}>回滚</Button>
                  : row.editable && row.instanceId && row.revision && workflowKnown && !locked ? <div className="flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => setDraftEditor({ type: applied.type, row })}>编辑</Button>
                  <Button size="sm" variant="ghost"
                    onClick={() => openAction({ mode: 'delete', row, type: applied.type })}>删除</Button>
                  {currentJob?.state === 'APPROVED' || currentJob?.state === 'ROLLED_BACK' ? null : row.canSubmit === false
                    ? <span className="self-center text-xs text-muted-foreground">编辑保存后可提交</span>
                    : row.expiryDate
                    ? <Button size="sm" variant="outline"
                      onClick={() => openAction({ mode: 'submit', row, type: applied.type })}>提交院方</Button>
                    : <span className="self-center text-xs text-muted-foreground">补齐到期日后可提交</span>}
                </div> : '—'}
              </TableCell></>}
            </TableRow>;
          })}
          {(!applied || results.isFetching || results.isError || !results.data?.records.length) &&
            <TableRow>
              <TableCell colSpan={resultColumns.length} className="py-10 text-center text-muted-foreground">
                {results.isError
                  ? <div role="alert" className="space-x-2">
                    <span>{results.error.message}</span>
                    <Button size="sm" variant="outline" onClick={() => void results.refetch()}>重试</Button>
                  </div>
                  : <span role="status">{!applied ? '请选择具体证照类型后查询'
                    : results.isFetching ? '正在查询证照…' : '未查询到符合条件的证照'}</span>}
              </TableCell>
            </TableRow>}
        </TableBody>
      </Table>
      {exportError && <p role="alert" className="px-4 py-2 text-sm text-destructive">{exportError}</p>}
      {applied && results.isSuccess && <div className="flex flex-wrap items-center justify-between gap-2 border-t p-4">
        <LicensePagination page={page} total={total} size={results.data.size} onPage={setPage} busy={results.isFetching} />
        {tab === 'catalog' && <Button variant="outline" disabled={!total || exporting || results.isFetching}
          onClick={() => void download()}>{exporting ? '正在导出…' : '导出查询结果'}</Button>}
      </div>}
    </section></TabsContent>}
  </Tabs>;
}
