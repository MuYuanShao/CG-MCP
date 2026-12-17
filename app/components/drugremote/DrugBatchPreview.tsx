import { useState } from 'react';
import type {DrugIdentifier} from '../../services/drugCatalogFields';
import { useMutation } from '@tanstack/react-query';
import { previewDrugBatch, type BatchPreviewRow, type SubmissionDraft } from '../../services/drugSubmissions';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '../ui/alert-dialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import type { useDrugBatchSubmission } from './useDrugBatchSubmission';
import SubmissionReviewByKey from './SubmissionReviewByKey';
import { Table, TableHeader, TableHead, TableBody, TableRow, TableCell } from '../ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '../ui/dialog';

const headers = ['通用名', '商品名', '规格', '生产企业', '剂型', '批准文号', '产品类别代码', '采购价'];
const statusLabels = {
  queued: '待发送', uncertain: '结果待核实', accepted: 'SPD 已受理', rejected: '已拒绝', cancelled: '已取消发送',
};
type BatchFilter = 'all' | keyof typeof statusLabels;

function downloadCsv(filename: string, lines: string[]) {
  const blob = new Blob(['\uFEFF', lines.join('\r\n'), '\r\n'], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadBatchResults(rows: ReturnType<typeof useDrugBatchSubmission>['rows']) {
  const firstRow = rows[0];
  if (!firstRow) return;
  const lines = ['Excel 行号,原提交号,提交结果', ...rows.map(row =>
    [row.rowNumber, row.key, statusLabels[row.state]].join(','))];
  downloadCsv(`drug-batch-results-${firstRow.key}.csv`, lines);
}

function downloadPreviewIssues(rows: BatchPreviewRow[]) {
  const lines = rows.map(row => {
    const reason = row.errors.join('；').replaceAll('"', '""');
    // 固定文本前缀防止电子表格将接口返回的内容解释为公式。
    return `${row.rowNumber},"预检提示：${reason}"`;
  });
  downloadCsv('drug-batch-preview-issues.csv', ['Excel 行号,错误原因', ...lines]);
}

export default function DrugBatchPreview({ instance, ownerKey, canApply, canSubmit, onApply, batch, onOpenDrug, embedded=false }: {
  instance: string;
  ownerKey: string;
  canApply: boolean;
  canSubmit: boolean;
  onApply: (draft: SubmissionDraft) => void;
  onOpenDrug?: (id: DrugIdentifier) => void;
  batch: ReturnType<typeof useDrugBatchSubmission>;
  embedded?: boolean;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [copyMessage, setCopyMessage] = useState('');
  const [onlyPreviewIssues, setOnlyPreviewIssues] = useState(false);
  const [confirmedQueue, setConfirmedQueue] = useState('');
  const [confirmClearKey, setConfirmClearKey] = useState('');
  const [reviewKey, setReviewKey] = useState('');
  const [correctionKey, setCorrectionKey] = useState('');
  const [appliedCorrection, setAppliedCorrection] = useState('');
  const firstKey = batch.rows[0]?.key;
  const queuedKeys = batch.rows.filter(row => row.state === 'queued').map(row => row.key).join(',');
  const confirmCancel = queuedKeys !== '' && confirmedQueue === queuedKeys;
  const [filter, setFilter] = useState<{ batchKey: string | undefined; status: BatchFilter }>();
  const status = filter && filter.batchKey === firstKey ? filter.status : 'all';
  const counts = { queued: 0, uncertain: 0, accepted: 0, rejected: 0, cancelled: 0 };
  for (const row of batch.rows) counts[row.state]++;
  const visibleRows = status === 'all' ? batch.rows : batch.rows.filter(row => row.state === status);
  const reviewRow = visibleRows.find(row => row.key === reviewKey && row.state === 'accepted');
  const canCorrect = !batch.legacy && batch.complete && canSubmit && canApply && !batch.running && !batch.busy;
  const preview = useMutation({
    mutationFn: (selected: File) => previewDrugBatch(instance, selected),
    retry: false,
  });
  const previewIssues = preview.data?.filter(row => row.errors.length > 0) ?? [];
  const validFile = file && /\.xlsx$/i.test(file.name) && file.size > 0 && file.size <= 128 * 1024;
  async function copyHeader() {
    try {
      await navigator.clipboard.writeText(headers.join('\t'));
      setCopyMessage('已复制，可粘贴到 Excel 第一行。');
    } catch {
      setCopyMessage('请按下方顺序手动填写表头。');
    }
  }
  const content = <div className="space-y-3 text-sm">
    <p>单工作表 XLSX，最多 100 行、128 KiB。预检通过的资料可带入单条申请，或准备批次后逐行提交审批。</p>
    {batch.legacy && <p>这是原标签页中的旧批次，请在当前标签页处理完毕。</p>}
    {batch.busy && <p role="status">MCP 正在处理一行。处理结束后可刷新进度。</p>}
    {batch.activity === 'refreshing' && <p role="status">正在同步批次进度…</p>}
    {batch.activity === 'updating' && <p role="status">正在保存批次变更…</p>}
    {(batch.busy || batch.error) && batch.refresh && <Button type="button" variant="outline"
      disabled={batch.running} onClick={batch.refresh}>刷新批次进度</Button>}
    {canSubmit && !batch.blocked && <>
    <p className="break-words text-slate-600">{headers.join(' · ')}</p>
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" onClick={() => void copyHeader()}>复制 Excel 表头</Button>
      {copyMessage && <span role="status">{copyMessage}</span>}
    </div>
    <label className="block max-w-md space-y-1">
      <span>预检工作簿</span>
      <Input type="file" accept=".xlsx" disabled={preview.isPending} onChange={event => {
        setFile(event.target.files?.[0] ?? null);
        setOnlyPreviewIssues(false);
        preview.reset();
      }} />
    </label>
    {file && !validFile && <p role="alert">请选择 128 KiB 以内的非空 XLSX 文件。</p>}
    <Button type="button" variant="outline" disabled={!validFile || preview.isPending}
      onClick={() => {
        if (!validFile || !file) return;
        setOnlyPreviewIssues(false);
        preview.mutate(file);
      }}>
      {preview.isPending ? '正在预检…' : '开始预检'}
    </Button>
    {preview.isError && <p role="alert" className="text-red-600">{preview.error.message}</p>}
    {preview.data && <>
      <p role="status">{preview.data.filter(row => row.draft).length} 行通过，共 {preview.data.length} 行</p>
      {previewIssues.length > 0 && <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={onlyPreviewIssues} onChange={event => setOnlyPreviewIssues(event.target.checked)} />
          仅显示有问题的行（{previewIssues.length}）
        </label>
        <Button type="button" variant="outline" onClick={() => downloadPreviewIssues(previewIssues)}>下载预检问题 CSV</Button>
      </div>}
      {!canApply && <p>请先完成当前申请或回查，再带入预检资料。</p>}
      <div className="rounded-md border [&>div]:max-h-72 [&>div]:overflow-auto"><Table aria-label="预检结果行">
        <TableHeader className="sticky top-0 z-10 bg-muted"><TableRow>{['Excel行号','药品名称','预检结果','操作'].map(label=><TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{(onlyPreviewIssues ? previewIssues : preview.data).map(row => <TableRow key={row.rowNumber}>
          <TableCell>Excel 第 {row.rowNumber} 行</TableCell><TableCell>{row.draft?.genericName||'—'}</TableCell>
          <TableCell className="max-w-sm whitespace-normal">{row.errors.length > 0 ? <span className="text-destructive">{row.errors.join('，')}</span> : row.draft?'预检通过':'未生成申请资料'}</TableCell>
          <TableCell>{row.draft && <Button type="button" variant="outline" disabled={!canApply}
            onClick={() => { if (row.draft && canApply) onApply(row.draft); }}>带入单条申请</Button>}
          </TableCell></TableRow>)}{(onlyPreviewIssues ? previewIssues : preview.data).length===0&&<TableRow><TableCell colSpan={4} className="py-6 text-center text-muted-foreground">当前没有匹配的预检结果。</TableCell></TableRow>}</TableBody>
      </Table></div>
      {preview.data.some(row => row.draft) && <Button type="button" variant="outline"
        disabled={!canApply || batch.rows.length > 0} onClick={() => batch.prepare(preview.data)}>
        准备通过行批次
      </Button>}
    </>}
    </>}
    {batch.error && <p role="alert" className="text-red-600">{batch.error}</p>}
    {batch.rows.length===0&&!preview.data&&<div className="rounded-md border"><Table aria-label="批次行"><TableHeader className="bg-muted"><TableRow>{['Excel行号','药品名称','原提交号','提交状态','操作'].map(label=><TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader><TableBody><TableRow><TableCell colSpan={5} className="py-8 text-center text-muted-foreground">{canSubmit?'暂无批次记录，请先上传文件进行预检。':'暂无本人批次记录，当前账号没有批量申报权限。'}</TableCell></TableRow></TableBody></Table></div>}
    {batch.rows.length > 0 && <section aria-label="批次提交进度" className="space-y-3 border-t pt-3">
      <p role="status">SPD 已受理 {counts.accepted} 行，共 {batch.rows.length} 行</p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2">筛选批次行
          <select className="rounded border p-2" value={status} onChange={event => {
            setFilter({ batchKey: firstKey, status: event.target.value as BatchFilter });
            setReviewKey('');
            setCorrectionKey('');
          }}>
            <option value="all">全部（{batch.rows.length}）</option>
            {(Object.keys(statusLabels) as (keyof typeof statusLabels)[]).map(state =>
              <option key={state} value={state}>{statusLabels[state]}（{counts[state]}）</option>)}
          </select>
        </label>
        <p role="status">显示 {visibleRows.length} 行</p>
      </div>
      <div className="rounded-md border [&>div]:max-h-72 [&>div]:overflow-auto"><Table aria-label="批次行">
        <TableHeader className="sticky top-0 z-10 bg-muted"><TableRow>{['Excel行号','药品名称','原提交号','提交状态','操作'].map(label=><TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{visibleRows.map(row => <TableRow key={row.key}>
          <TableCell>Excel 第 {row.rowNumber} 行</TableCell><TableCell>{row.draft.genericName}</TableCell>
          <TableCell className="max-w-sm whitespace-normal"><p className="break-all font-mono text-xs">原提交号 {row.key}</p></TableCell>
          <TableCell className="max-w-sm whitespace-normal"><p>{statusLabels[row.state]}</p>{row.message && <p className="text-destructive">{row.message}</p>}</TableCell>
          <TableCell className="max-w-sm whitespace-normal">
          {row.state === 'accepted' && <Button type="button" variant="outline" onClick={() => setReviewKey(row.key)}>
            查看第 {row.rowNumber} 行审批进度
          </Button>}
          {row.state === 'rejected' && canCorrect && <>
            {correctionKey !== row.key ? <Button type="button" variant="outline" onClick={() => setCorrectionKey(row.key)}>
              带入第 {row.rowNumber} 行修正
            </Button> : <div className="space-y-2">
              <p>带入会替换当前单条表单的内容。请根据拒绝原因修改，再手动提交。</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={() => {
                  onApply({ ...row.draft });
                  setCorrectionKey('');
                  setAppliedCorrection(row.key);
                }}>确认带入修正</Button>
                <Button type="button" variant="outline" onClick={() => setCorrectionKey('')}>保留当前表单</Button>
              </div>
            </div>}
            {appliedCorrection === row.key && <p role="status">已带入单条表单，可修改后手动提交。</p>}
          </>}
          </TableCell></TableRow>)}{visibleRows.length===0&&<TableRow><TableCell colSpan={5} className="py-6 text-center text-muted-foreground">当前状态没有匹配的行。</TableCell></TableRow>}</TableBody>
      </Table></div>
      <Dialog open={!!reviewRow} onOpenChange={open=>{if(!open)setReviewKey('');}}><DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl"><DialogHeader><DialogTitle>批次申请资料与历史</DialogTitle><DialogDescription>按本行原提交号回查院方保存的申请。</DialogDescription></DialogHeader>{reviewRow && <section aria-label={`Excel 第 ${reviewRow.rowNumber} 行申请`}>
        <SubmissionReviewByKey key={reviewRow.key} instance={instance} ownerKey={ownerKey} requestKey={reviewRow.key}
          onClose={() => setReviewKey('')} onOpenDrug={onOpenDrug&&(id=>{setReviewKey('');onOpenDrug(id);})} />
      </section>}</DialogContent></Dialog>
      <div className="flex flex-wrap gap-2">
        {canSubmit && !batch.complete && !batch.running && !batch.busy && <Button type="button" onClick={() => {
          setConfirmedQueue('');
          void batch.run();
        }}>
          {batch.prepared ? `确认提交 ${batch.rows.length} 行` : '继续批次提交'}
        </Button>}
        {batch.activity === 'submitting' && <Button type="button" variant="outline" onClick={batch.pause}>暂停批次</Button>}
        {batch.rows.some(row => row.state === 'uncertain') && <Button type="button" variant="outline"
          disabled={batch.running || batch.busy} onClick={() => void batch.run(true)}>按原号核实当前行</Button>}
        {batch.canCancelQueued && !confirmCancel && <Button type="button" variant="outline"
          onClick={() => setConfirmedQueue(queuedKeys)}>取消未发送行</Button>}
        {batch.complete && <Button type="button" variant="outline" disabled={batch.running}
          onClick={() => downloadBatchResults(batch.rows)}>下载批次结果 CSV</Button>}
        {batch.complete && firstKey && <AlertDialog open={confirmClearKey === firstKey}
          onOpenChange={open => setConfirmClearKey(open ? firstKey : '')}>
          <AlertDialogTrigger asChild>
            <Button type="button" variant="outline" disabled={batch.running || batch.busy}>清理已结束批次</Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>清理已结束批次？</AlertDialogTitle>
              <AlertDialogDescription>
                清理会移除这批资料的行号与原提交号对应关系。已受理的申请仍可在本人提交记录中查询。可先下载 CSV 留存。
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>保留批次</AlertDialogCancel>
              <Button type="button" variant="outline" onClick={() => downloadBatchResults(batch.rows)}>下载批次结果 CSV</Button>
              <AlertDialogAction asChild>
                <Button type="button" variant="destructive" disabled={batch.running || batch.busy}
                  onClick={batch.clear}>确认清理批次</Button>
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>}
        {batch.prepared && <Button type="button" variant="outline" disabled={batch.running || batch.busy}
          onClick={batch.clear}>取消准备批次</Button>}
      </div>
      {batch.complete && <p className="text-slate-600">CSV 记录提交结果。可从已受理行打开 SPD 审批进度。</p>}
      {batch.canCancelQueued && confirmCancel && <div className="space-y-2 rounded border p-2">
        <p>取消后，剩余 {counts.queued} 行将结束且不会提交，已处理行继续显示在本批次。</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="destructive" onClick={() => {
            batch.cancelQueued();
            setConfirmedQueue('');
          }}>确认取消未发送行</Button>
          <Button type="button" variant="outline" onClick={() => setConfirmedQueue('')}>返回</Button>
        </div>
      </div>}
    </section>}
  </div>;
  return embedded ? <section aria-label="Excel 批量预检">{content}</section> : <details className="rounded border p-3 text-sm"><summary className="cursor-pointer font-medium">Excel 批量预检</summary><div className="mt-3">{content}</div></details>;
}
