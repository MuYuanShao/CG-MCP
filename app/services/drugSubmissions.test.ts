import { afterEach, expect, it, vi } from 'vitest';
import { requestFormData, requestJson } from '../lib/api';
import { getDrugBatch, getSubmissionDraft, getSubmissionHistory, listSubmissions, lookupSubmission,
  previewDrugBatch, resubmitDrug, submissionOptions, submitDrug, submitDrugWithContract, updateDrugBatch } from './drugSubmissions';

vi.mock('../lib/api', () => ({ requestFormData: vi.fn(), requestJson: vi.fn() }));
afterEach(() => vi.restoreAllMocks());

function holdResponse() {
  const deadline = new AbortController();
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
  vi.mocked(requestJson).mockImplementation((_path, options) => new Promise((_resolve, reject) => {
    const signal = options!.signal!;
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  return { deadline, timeout };
}

it('ends a stalled batch read with a message users can act on', async () => {
  const { deadline, timeout } = holdResponse();
  const read = getDrugBatch('hospital');
  expect(timeout).toHaveBeenCalledWith(10000);
  deadline.abort(new DOMException('deadline', 'TimeoutError'));
  await expect(read).rejects.toThrow('批次进度读取超时，请稍后刷新。');
});

it('allows a longer batch operation and preserves manual cancellation', async () => {
  const { timeout } = holdResponse();
  const caller = new AbortController();
  const advance = updateDrugBatch('hospital', 'revision', 'advance', caller.signal);
  expect(timeout).toHaveBeenCalledWith(40000);
  caller.abort();
  await expect(advance).rejects.toBe(caller.signal.reason);
});

it('ends a stalled advance without replacing the original key or issuing another request', async () => {
  const { deadline } = holdResponse();
  const callsBefore = vi.mocked(requestJson).mock.calls.length;
  const advance = updateDrugBatch('hospital', 'original-version', 'advance', new AbortController().signal);
  deadline.abort(new DOMException('deadline', 'TimeoutError'));
  await expect(advance).rejects.toThrow('批次操作超时，正在重新读取进度。');
  expect(requestJson).toHaveBeenCalledTimes(callsBefore + 1);
  const call = vi.mocked(requestJson).mock.calls.at(-1)!;
  expect(call[0]).toBe('/spd-instances/hospital/drug-submission-batch/advance');
  expect(call[1]?.headers).toEqual({ 'If-Match': 'original-version' });
});

it('bounds precheck and reports that it can be run again', async () => {
  const { deadline, timeout } = holdResponse();
  vi.mocked(requestFormData).mockImplementation((_path, options) => new Promise((_resolve, reject) => {
    options!.signal!.addEventListener('abort', () => reject(deadline.signal.reason), { once: true });
  }));
  const preview = previewDrugBatch('hospital', new File(['TEST'], 'test.xlsx'));
  expect(timeout).toHaveBeenCalledWith(30000);
  deadline.abort(new DOMException('deadline', 'TimeoutError'));
  await expect(preview).rejects.toThrow('预检超时');
});

it('treats a stalled original-key lookup as a timeout instead of a missing receipt', async () => {
  const { deadline, timeout } = holdResponse();
  const lookup = lookupSubmission('hospital', 'original-key');
  expect(timeout).toHaveBeenCalledWith(30000);
  deadline.abort(new DOMException('deadline', 'TimeoutError'));
  await expect(lookup).rejects.toThrow('核实提交结果超时');
});

it.each([
  (signal: AbortSignal) => listSubmissions('hospital', 2, signal),
  (signal: AbortSignal) => submissionOptions('hospital', signal),
  (signal: AbortSignal) => getSubmissionDraft('hospital', 'application', signal),
  (signal: AbortSignal) => getSubmissionHistory('hospital', 'application', signal),
])('bounds application reads and passes through navigation cancellation (%#)', async read => {
  const { deadline, timeout } = holdResponse();
  const caller = new AbortController();
  const cancelled = read(caller.signal);
  expect(timeout).toHaveBeenCalledWith(30000);
  caller.abort();
  await expect(cancelled).rejects.toBe(caller.signal.reason);
  const stalled = read(new AbortController().signal);
  deadline.abort(new DOMException('deadline', 'TimeoutError'));
  await expect(stalled).rejects.toThrow('药品申请查询超时');
});

it.each([false, true])('cancels a stalled write without changing its request key, resubmission=%s', async resubmission => {
  const { timeout } = holdResponse();
  const caller = new AbortController();
  const draft = { genericName: 'TEST', manufacturer: 'TEST', specification: 'TEST', purchasePrice: 1 };
  const write = resubmission
    ? resubmitDrug('hospital', 'parent', 'original-key', 2, draft, caller.signal)
    : submitDrug('hospital', 'original-key', draft, caller.signal);
  expect(timeout).toHaveBeenCalledWith(30000);
  caller.abort();
  await expect(write).rejects.toBe(caller.signal.reason);
  expect(vi.mocked(requestJson).mock.calls.at(-1)?.[1]?.headers).toEqual({ 'Idempotency-Key': 'original-key' });
});

it('posts the contract form under one idempotency key', async () => {
  vi.mocked(requestFormData).mockReset();
  vi.mocked(requestFormData).mockResolvedValue({ data: { accepted: true } } as never);
  const draft = { genericName: 'TEST', manufacturer: 'TEST', specification: 'TEST', purchasePrice: 1 };
  const contract = new File(['%PDF-1.7 TEST'], 'test.pdf', { type: 'application/pdf' });
  await submitDrugWithContract('hospital', 'test-key-000000001', draft, contract, '2029-01-01', '2027-06-30',
    new AbortController().signal, undefined, '6');
  const call = vi.mocked(requestFormData).mock.calls.at(-1)!;
  expect(call[0]).toBe('/spd-instances/hospital/drug-submissions/with-contract');
  expect(call[1]?.method).toBe('POST');
  expect(call[1]?.headers).toEqual({ 'Idempotency-Key': 'test-key-000000001' });
  const body = call[1]?.body as FormData;
  expect(body.get('file')).toBe(contract);
  expect(body.get('expiryDate')).toBe('2029-01-01');
  expect(body.get('returnDeadline')).toBe('2027-06-30');
  expect(body.get('nearExpiryReturnMonths')).toBe('6');
  expect(JSON.parse(String(body.get('draft'))).genericName).toBe('TEST');
});

it('keeps the parent revision when a rejected application is resubmitted with a contract', async () => {
  vi.mocked(requestFormData).mockReset();
  vi.mocked(requestFormData).mockResolvedValue({ data: { accepted: true } } as never);
  const draft = { genericName: 'TEST', manufacturer: 'TEST', specification: 'TEST', purchasePrice: 1 };
  const contract = new File(['%PDF-1.7 TEST'], 'test.pdf', { type: 'application/pdf' });
  await submitDrugWithContract('hospital', 'test-key-000000001', draft, contract, '2029-01-01', '',
    new AbortController().signal, { id: 'submission-1', revision: 3 });
  const call = vi.mocked(requestFormData).mock.calls.at(-1)!;
  expect(call[0]).toBe('/spd-instances/hospital/drug-submissions/submission-1/resubmissions/with-contract');
  const body = call[1]?.body as FormData;
  expect(body.has('nearExpiryReturnMonths')).toBe(false);
  const sent = JSON.parse(String(body.get('draft')));
  expect(sent.expectedRevision).toBe(3);
  expect(sent.draft.genericName).toBe('TEST');
});
