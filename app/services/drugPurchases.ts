import { requestJson } from '../lib/api';
import type { DrugIdentifier } from './drugCatalogFields';
import {readSupplyTree} from './drugSupplies';

const activeSupplyStatuses = new Set(['CONFIRMED', 'SHIPPED', 'IN_TRANSIT', 'DELIVERED', 'PARTIALLY_RECEIVED']);

export type PurchaseDecision = 'CONFIRMED' | 'REJECTED';
type PurchaseQuantity = { unit: string; quantity: string };
type PurchaseAmount = { currencyCode: string; taxBasis: string | null; amount: string };
export type DrugPurchase = {
  id: DrugIdentifier; orderNumber: string; logisticsStatus: string; publishedAt?: string;
  planDate?: string | null; totalAmount: string | number | null; currencyCode?: string | null; taxBasis?: string | null;
  itemCount?: number | null;
  decision: PurchaseDecision | null; reason: string | null; trackingNumber?: string | null;
  carrier?: string | null; shippedAt?: string | null; arrivedAt?: string | null;
  acceptedSupplyDocuments?: number;
  supplyState?: string; inboundState?: string;
  receivingOrganizationId?: DrugIdentifier | null; receivingOrganizationName?: string | null; receivingAddress?: string | null;
  acceptedSupplyQuantities?: PurchaseQuantity[]; remainingSupplyQuantities?: PurchaseQuantity[]; inboundAcceptedQuantities?: PurchaseQuantity[];
};
export type DrugPurchaseItem = {
  id: DrugIdentifier; drugCode: string | null; drugName: string; spec: string | null; quantity: string | number;
  unit: string | null; unitPrice: string | number | null; amount?: string | number | null;
  batchRequirement?: string | null; expiryRequirement?: string | null;
  hospitalDrugCode?: string | null;
};
export type DrugPurchaseDetail = { order: DrugPurchase; items: DrugPurchaseItem[]; totalItems: number; itemSearchSupported?: boolean };
export type PurchaseFilter = { keyword: string; planDateFrom: string; planDateUntil: string; replyState: string; supplyState?: string; inboundState?: string };
export const emptyPurchaseFilter: PurchaseFilter = { keyword: '', planDateFrom: '', planDateUntil: '', replyState: '' };
export type PurchasePlanInbox = {
  queryContractVersion: number; content: DrugPurchase[]; totalElements: number; page: number; size: number;
  supplier: { id: DrugIdentifier; name: string; creditCode: string | null };
  summary: { orderCount: number; quantities: PurchaseQuantity[];
    amounts: PurchaseAmount[];
    unknownUnitRows: number; unknownMoneyOrders: number; missingPlanDateOrders: number;
    acceptedSupplyDocuments?: number; acceptedSupplyQuantities?: PurchaseQuantity[];
    acceptedSupplyAmounts?: PurchaseAmount[]; unknownSupplyMoneyDocuments?: number;
    remainingSupplyQuantities?: PurchaseQuantity[]; remainingSupplyAmounts?: PurchaseAmount[];
    inboundAcceptedQuantities?: PurchaseQuantity[]; inboundAcceptedAmounts?: PurchaseAmount[];
    legacyOrderCount?: number; unknownProgressOrders?: number; unknownInboundMoneyLines?: number; unknownRemainingMoneyLines?: number };
  replyOptions: { code: string; label: string }[]; taxBasisOptions?: { code: string; label: string }[];
  supplyOptions?: { code: string; label: string }[]; inboundOptions?: { code: string; label: string }[];
  currencyOptions?: { code: string; label: string }[]; fulfillmentStatisticsAvailable: boolean;
  supplyStatisticsAvailable?: boolean;
};
export const drugPurchaseBase = (instance: string) => '/spd-instances/' + encodeURIComponent(instance) + '/drug-purchase-orders';
export async function readPurchasePlans(base: string, page: number, filter: PurchaseFilter, signal?: AbortSignal) {
  const {supplyState, inboundState, ...baseFilter} = filter;
  const params = new URLSearchParams({ page: String(page), ...baseFilter });
  if (supplyState) params.set('supplyState', supplyState);
  if (inboundState) params.set('inboundState', inboundState);
  const result = (await requestJson<PurchasePlanInbox>(base + '/query?' + params, { signal })).data;
  // 旧服务不能伪装为已支持完整筛选统计；保留明确的升级提示。
  if (result.queryContractVersion !== 1 || !result.summary || !result.supplier) throw new Error('院方采购查询版本尚未更新，请联系管理员重启新版后端。');
  if (result.supplyStatisticsAvailable && (!Number.isInteger(result.summary.acceptedSupplyDocuments)
    || !Array.isArray(result.summary.acceptedSupplyQuantities) || !Array.isArray(result.summary.acceptedSupplyAmounts)
    || !Number.isInteger(result.summary.unknownSupplyMoneyDocuments))) throw new Error('院方供货统计不完整，请刷新后重试。');
  return result;
}
export async function readPurchaseInbox(base: string, page: number, signal?: AbortSignal) {
  return (await requestJson<{content: DrugPurchase[]; totalElements: number}>(base + '?page=' + page, { signal })).data;
}
export async function readUnshippedPurchasePlans(instance: string, signal?: AbortSignal) {
  const base = drugPurchaseBase(instance);
  const filter = {...emptyPurchaseFilter, replyState: 'CONFIRMED'};
  const first = await readPurchasePlans(base, 0, filter, signal);
  if (!Number.isSafeInteger(first.size) || first.size <= 0 || !Number.isSafeInteger(first.totalElements) || first.totalElements < 0) {
    throw new Error('院方采购分页信息无效');
  }
  const waiting = new Map<DrugIdentifier,DrugPurchase>();
  for (let page = 0; page < Math.max(1,Math.ceil(first.totalElements / first.size)); page++) {
    const result = page === 0 ? first : await readPurchasePlans(base, page, filter, signal);
    if (result.page !== page || result.size !== first.size || result.totalElements !== first.totalElements || !result.supplyStatisticsAvailable) {
      throw new Error('暂时无法核对院方正式供货记录');
    }
    for (const order of result.content) {
      if (order.decision !== 'CONFIRMED' || !activeSupplyStatuses.has(order.logisticsStatus) || waiting.has(order.id)) continue;
      if (order.logisticsStatus !== 'CONFIRMED' && !order.acceptedSupplyDocuments) continue;
      const tree = await readSupplyTree(base + '/' + encodeURIComponent(String(order.id)) + '/supply-tree', signal);
      if (!tree.source.canCreate || tree.inboundClosed) continue;
      if (!tree.rootId ? tree.source.items.some(row => row.quantity > 0)
        : tree.progress?.some(row => row.remainingDraftQty > 0)) {
        waiting.set(order.id, order);
      }
    }
  }
  return Array.from(waiting.values());
}
export async function readPurchaseDetail(base: string, page: number, signal?: AbortSignal, itemKeyword = '') {
  const params = new URLSearchParams({page: String(page)});
  if (itemKeyword.trim()) params.set('itemKeyword', itemKeyword.trim());
  return (await requestJson<DrugPurchaseDetail>(base + '?' + params, { signal })).data;
}
export const decidePurchase = (base: string, decision: PurchaseDecision, reason: string) => requestJson<DrugPurchase>(base + '/decision', {
  method: 'POST', body: JSON.stringify({ decision, ...(decision === 'REJECTED' ? { reason: reason.trim() } : {}) }),
});
export const shipPurchase = (base: string, trackingNumber: string, carrier: string) => requestJson<DrugPurchase>(base + '/shipment', {
  method: 'POST', body: JSON.stringify({ trackingNumber: trackingNumber.trim(), carrier: carrier.trim() }),
});
export async function readPurchaseAcceptance<T>(base: string, page: number, signal?: AbortSignal) {
  return (await requestJson<T>(base + '/acceptance?page=' + page, { signal })).data;
}
/** 精确字符串展示：不将后端DECIMAL合计转换为可能丢失小数的浮点数。 */
export function purchaseDecimal(value: string | number | null | undefined) {
  if (value == null) return '待确认';
  const text = String(value); const parts = text.split('.');
  return /^-?\d+(\.\d+)?$/.test(text) ? (parts[0] ?? '').replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (parts.length > 1 ? '.' + parts[1] : '') : '待确认';
}
