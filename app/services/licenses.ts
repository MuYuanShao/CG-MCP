import { requestBlob, requestFormData, requestJson } from '../lib/api';

export type LicenseItem = {
  id: number;
  licenseCode: string;
  licenseName: string;
  licenseType: string;
  relatedProduct: string;
  hospitalName: string;
  issueDate: string | null;
  expiryDate: string | null;
  expiryStatus: 'normal' | 'warning' | 'urgent' | 'critical' | 'expired';
  status: 'pending' | 'active' | 'rejected' | 'expired';
  fileUrl?: string | null;
  remark?: string | null;
};

export type LicenseSearchParams = {
  licenseType: string;
  productName: string;
  manufacturer: string;
  registrationNo: string;
  contractCode: string;
  licenseCode: string;
};

export type LicenseSavePayload = {
  productId?: number;
  licenseCode: string;
  licenseName: string;
  licenseType: string;
  relatedProduct: string;
  hospitalName: string;
  issueDate: string;
  expiryDate: string;
  fileUrl: string;
  remark: string;
};

export type LicenseUploadResult = {
  fileUrl: string;
  originalFilename: string;
  size: number;
  contentType: string;
};

function licenseQuery(params: LicenseSearchParams) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value.trim()) search.set(key, value.trim());
  });
  return search.size ? `?${search}` : '';
}

export function exportLicenses(params: LicenseSearchParams) {
  return requestBlob(`/licenses/export${licenseQuery(params)}`);
}

export async function searchLicenses(params: LicenseSearchParams) {
  const result = await requestJson<LicenseItem[]>(`/licenses${licenseQuery(params)}`);
  return result.data;
}

export async function uploadLicenseImage(file: File) {
  const formData = new FormData();
  formData.append('file', file);
  const result = await requestFormData<LicenseUploadResult>('/licenses/upload', {
    method: 'POST',
    body: formData,
  });
  return result.data;
}

export async function createLicense(payload: LicenseSavePayload) {
  const result = await requestJson<LicenseItem>('/licenses', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return result.data;
}

export async function updateLicense(id: number, payload: LicenseSavePayload) {
  const result = await requestJson<LicenseItem>(`/licenses/${id}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  return result.data;
}

export async function deleteLicenses(ids: number[]) {
  const result = await requestJson<{ deleted: number }>('/licenses', {
    method: 'DELETE',
    body: JSON.stringify({ ids }),
  });
  return result.data;
}

export async function updateLicenseBatch(ids: number[], expiryDate?: string, remark?: string) {
  const result = await requestJson<LicenseItem[]>('/licenses/batch', {
    method: 'PUT',
    body: JSON.stringify({ ids, expiryDate, remark }),
  });
  return result.data;
}
export type TypedLicenseFilters = {
  type: string;
  hospitalId: string;
  supplierId: string;
  drugId: string;
  productId: string;
  licenseNo: string;
};

export type TypedLicenseRow = {
  id: number;
  licenseNo: string | null;
  licenseName: string | null;
  hospitalId: number | null;
  hospitalName: string | null;
  supplierId: number | null;
  drugId: number | null;
  productId: number | null;
  relatedProduct: string | null;
  issueDate: string | null;
  expiryDate: string | null;
  attachmentName: string | null;
  status: number | null;
  remark: string | null;
  hasAttachment: boolean;
  instanceId?: string | null;
  drugRef?: string | null;
  supplierName?: string | null;
  editable?: boolean;
  canSubmit?: boolean;
  revision?: string | null;
};

function typedLicenseQuery(filters: TypedLicenseFilters) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value.trim()) search.set(key, value.trim());
  }
  return search;
}

export function exportTypedLicenses(filters: TypedLicenseFilters, signal?: AbortSignal, view?: 'catalog' | 'drafts') {
  const search = typedLicenseQuery(filters);
  if (view) search.set('view', view);
  return requestBlob(`/licenses/typed/export?${search}`, signal);
}

export async function queryTypedLicenses(filters: TypedLicenseFilters, page: number, signal?: AbortSignal, view?: 'catalog' | 'drafts') {
  const search = typedLicenseQuery(filters);
  if (view) search.set('view', view);
  search.set('page', String(page));
  search.set('size', '25');
  const result = await requestJson<import('./purchase').PageResult<TypedLicenseRow>>(
    `/licenses/typed?${search}`, { signal },
  );
  return result.data;
}

export async function readTypedLicenseAttachment(type: string, id: number, signal?: AbortSignal) {
  const result = await requestJson<{ contentType: string; content: string }>(
    `/licenses/typed/${encodeURIComponent(type)}/${id}/attachment`, { signal },
  );
  return result.data;
}
export type TypedLicenseDraft = {
  instanceId: string;
  drugId: string | null;
  licenseNo: string;
  issueDate: string | null;
  expiryDate: string | null;
  revision: string | null;
};

const licenseDraftPath = (type: string) => `/licenses/typed/${encodeURIComponent(type)}/drafts`;

export async function saveTypedLicenseDraft(type: string, draft: TypedLicenseDraft, file?: File, id?: number) {
  const body = new FormData();
  body.append('draft', new Blob([JSON.stringify(draft)], { type: 'application/json' }));
  if (file) body.append('file', file);
  return (await requestFormData<{ id: number; revision: string }>(licenseDraftPath(type) + (id === undefined ? '' : `/${id}`), {
    method: id === undefined ? 'POST' : 'PUT', body,
  })).data;
}

export async function deleteTypedLicenseDraft(type: string, id: number, instanceId: string, revision: string) {
  const params = new URLSearchParams({ instanceId, revision });
  await requestJson(`${licenseDraftPath(type)}/${id}?${params}`, { method: 'DELETE' });
}

export type LicenseSubmissionState = 'QUEUED' | 'SENDING' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'FAILED' | 'ROLLED_BACK';

export type LicenseSubmission = {
  instanceId: string;
  hospitalName?: string;
  type: string;
  licenseId: number;
  licenseNo: string;
  revision: string;
  restoredRevision?: string | null;
  submissionKey: string;
  state: LicenseSubmissionState;
  scheduledAt: string;
  decisionReason: string | null;
  lastError: string | null;
};

export async function listLicenseSubmissions(signal?: AbortSignal) {
  return (await requestJson<LicenseSubmission[]>('/licenses/typed/submissions', { signal })).data;
}

export async function submitTypedLicenseDraft(
  type: string, id: number, instanceId: string, revision: string, scheduledAt?: string,
) {
  const params = new URLSearchParams({ instanceId, revision });
  if (scheduledAt) params.set('scheduledAt', scheduledAt);
  return (await requestJson<{ submissionKey: string; state: LicenseSubmissionState; scheduledAt: string }>(
    `${licenseDraftPath(type)}/${id}/submit?${params}`, { method: 'POST' },
  )).data;
}

export async function rollbackLicenseSubmission(job: LicenseSubmission) {
  const params = new URLSearchParams({ instanceId: job.instanceId, submissionKey: job.submissionKey });
  await requestJson(`${licenseDraftPath(job.type)}/${job.licenseId}/rollback?${params}`, { method: 'POST' });
}
