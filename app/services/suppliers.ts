import type { MasterIdentity } from './masterData';
import { requestJson } from '../lib/api';
import type { PageResult } from './purchase';
import { toPageResult } from './pagination';

export type SupplierStatus = 'active' | 'inactive';
export type SupplierDrugHospital = {hospitalId:number;hospitalCode:string;hospitalName:string;instanceId:string|null;remoteSupplierId:number|null;canRead:boolean|number};
export async function listSupplierDrugHospitals(id:number) {
  return (await requestJson<SupplierDrugHospital[]>(`/suppliers/${id}/drug-hospitals`)).data;
}

export type SupplierItem = {
  userCount?: number;
  hospitalCount?: number;
  identity?: MasterIdentity;
  identityLocked?: boolean;
  id: number;
  code: string;
  name: string;
  category: string;
  city: string;
  contact: string;
  phone: string;
  status: SupplierStatus;
  cooperationDate: string;
};

export type SupplierPayload = Pick<
  SupplierItem,
  'code' | 'name' | 'category' | 'city' | 'contact' | 'phone' | 'status'
> & { identity?: MasterIdentity };

export const supplierQueryKey = ['suppliers'] as const;

export async function listSuppliers(current = 1, size = 20) {
  const search = new URLSearchParams({ current: String(current), size: String(size) });
  const result = await requestJson<PageResult<SupplierItem> | SupplierItem[]>(`/master-data/suppliers?${search.toString()}`);
  return toPageResult(result.data);
}

export async function createSupplier(payload: SupplierPayload) {
  const result = await requestJson<SupplierItem>('/master-data/suppliers', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return result.data;
}

export async function updateSupplier(id: number, payload: SupplierPayload) {
  const result = await requestJson<SupplierItem>(`/master-data/suppliers/${id}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  return result.data;
}

export async function deleteSuppliers(ids: number[]) {
  const result = await requestJson<{ deleted: number }>('/suppliers', {
    method: 'DELETE',
    body: JSON.stringify({ ids }),
  });
  return result.data;
}
