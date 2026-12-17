import {requestJson} from '../lib/api';
import {fileSha256} from '../lib/fileSha256';
export type SupplyLine={id?:string;purchaseItemId:string;quantity:number;batchNo?:string;productionDate?:string;expiryDate?:string;udiDi?:string;udiPi?:string;traceCodes?:string[];traceFileId?:string;inspectionFileId?:string;coldChainFileId?:string};
export type SupplyHeader={trackingNumber?:string;carrier?:string;estimatedShipDate?:string;actualShipDate?:string;supplierRemark?:string;deliveryFileId?:string};
export type SupplySourceItem={purchaseItemId:string;drugId:string;drugName:string;spec:string|null;unit:string|null;quantity:number;unitPrice:string|null;amount:string|null;hospitalDrugCode:string|null;purchaseDrugCode?:string|null;batchRequirement:string|null;expiryRequirement:string|null;rule:{configured:boolean;revision:number;productionRequired?:boolean;traceabilityType?:string;traceRequired?:boolean;codesPerPurchaseUnit?:number;udiDi?:string|null;inspectionRequired?:boolean;coldChainRequired?:boolean;exemptionReason?:string|null}};
export type SupplyReceipt={accepted:boolean;inboundId:string;inboundNumber:string;inboundStatus:string;receivedAt:string;inbound?:{status:string;confirmedAt:string|null};inboundItems?:{supplyItemId:string;orderedQty:number;scannedQty:number;acceptedQty:number|null;batchNo:string;productionDate:string|null;expiryDate:string}[]};
export type SupplyFrozen={supplyId:string;supplyNumber:string;draftNodeId:string;submittedAmount:string;sourceHash?:string;receivingOrganizationId?:string|null;trackingNumber?:string;carrier?:string;deliveryFileId?:string;items:(SupplyLine&{drugId:string;unit:string;unitPrice:string;amount:string;traceabilityType:string})[]};
export type SupplyNode={id:string;parentId:string|null;number:string;path:string;depth:number;revision:number;state:string;scope:Record<string,number>;lines:SupplyLine[];header:SupplyHeader;receipt:SupplyReceipt|null;frozen:SupplyFrozen|null;lastError?:string;inboundProgress?:{closed:boolean;acceptedQty:number;rejectedQty:number}};
export type SupplyTree = {
  rootId: string | null;
  source: {
    contractVersion: number; sourceHash: string; canCreate: boolean; mode: string; unavailableReason: string;
    decision?: string; logisticsStatus?: string;
    hospital?: {name?: string};
    order: {
      purchaseId: string; purchaseNumber: string; supplierId: string; supplierName: string;
      receivingOrganizationId: string | null; receivingOrganizationName: string | null; receivingAddress?: string | null;
      currencyCode: string | null; taxBasis: string | null;
    };
    limits: {maxDepth: number; maxBatchRows: number; maxTraceCodes: number; maxFileBytes: number};
    items: SupplySourceItem[];
    fileOptions: {code: string; label: string}[];
    stateOptions: {code: string; label: string}[];
  };
  nodes: SupplyNode[];
  savedDestination?: {sourceHash?: string; receivingOrganizationId: string | null; receivingOrganizationName: string | null; receivingAddress: string | null};
  sourceUnavailable?: boolean; inboundClosed?: boolean; inboundResultsUnavailable?: boolean; inboundSync?: SupplyInboundSync;
  progress?: {
    purchaseItemId: string; drugName: string; unit: string; plannedQty: number; submittedQty: number;
    acceptedSupplyQty: number; pendingAcceptanceQty: number; remainingDraftQty: number;
    receivedQty?: number; rejectedQty?: number; awaitingInboundQty?: number;
  }[];
};
export type SupplyFile={id:string;kind:string;name:string;contentType:string;byteSize:number;sha256:string;usedSupplyId?:string|null};
export type SupplyInboundSync={failureCount:number;firstFailedAt:string|null;lastFailureCode:string|null;nextAttemptAt:string|null;lastSuccessAt:string|null};
export type SupplyConfirmation={confirmationId:string;receiptRevision:number;confirmedAt:string;actualArrivalAt:string|null;supplyItemId:string;acceptedQty:number;rejectedQty:number;rejectionReason:string|null;batchNo:string|null;productionDate:string|null;expiryDate:string|null};
export type SupplyDocumentState = 'DRAFT' | 'SPLIT' | 'PENDING' | 'ACCEPTED' | 'BLOCKED';
export type SupplyOrderRow = {
  nodeId: string; rootId: string; parentId: string | null; parentSupplyNumber: string | null; purchaseId: string; purchaseNumber: string;
  supplyNumber: string; supplierName: string; documentState: SupplyDocumentState; updatedAt: string; revision: number;
  receivingOrganizationName: string | null; receivingAddress: string | null; submittedAmount: string | null;
  documentQuantities: {unit: string | null; quantity: string}[];
  inboundNumber: string | null; inboundStatus: string | null; inboundCheckedAt: string | null; inboundVerificationPending?: boolean;
};
export type SupplySplitPreview = {
  revision: number; split: boolean; canSubmit: boolean; actualNumber: string; remainingNumber: string | null;
  amount: string; currencyCode: 'CNY';
  items: { purchaseItemId: string; unit: string; actualQty: number; remainingQty: number; expectedTraceCount?: number }[];
};
const read=async<T>(path:string,signal?:AbortSignal)=>(await requestJson<T>(path,{signal})).data;
export const readSupplyTree=(base:string,signal?:AbortSignal)=>read<SupplyTree>(base,signal);
export const readSupplyConfirmations=(base:string,nodeId:string,signal?:AbortSignal)=>read<SupplyConfirmation[]>(base+'/'+encodeURIComponent(nodeId)+'/confirmations',signal);
export const createSupplyTree=async(base:string)=>(await requestJson<SupplyTree>(base,{method:'POST'})).data;
export const acceptAndCreateSupplyTree = async (base: string) => (await requestJson<{
  replyState: 'CONFIRMED' | 'UNKNOWN'; supplyTree: SupplyTree;
}>(base + '/accept-and-create', {method: 'POST'})).data;
export const previewSupplySplit = async (base: string, node: SupplyNode) => (await requestJson<SupplySplitPreview>(
  base + '/' + encodeURIComponent(node.id) + '/split-preview',
  {method: 'POST', body: JSON.stringify({revision: node.revision})},
)).data;
export function readSupplyOrders(purchaseBase: string, page: number, keyword = '', documentState: SupplyDocumentState | '' = '', signal?: AbortSignal) {
  const params = new URLSearchParams({page: String(page), keyword, documentState});
  return read<{content: SupplyOrderRow[]; totalElements: number; page: number; size: number}>(
    purchaseBase + '/supply-orders?' + params, signal,
  );
}
export const saveSupplyDraft=async(base:string,node:SupplyNode,header:SupplyHeader,lines:SupplyLine[])=>(await requestJson<SupplyTree>(base+'/'+node.id+'/draft',{method:'POST',body:JSON.stringify({revision:node.revision,header,lines})})).data;
export const submitSupply=async(base:string,node:SupplyNode)=>(await requestJson<SupplyTree>(base+'/'+node.id+'/submit',{method:'POST',body:JSON.stringify({revision:node.revision})})).data;
export const refreshSupply=async(base:string,node:SupplyNode)=>(await requestJson<SupplyTree>(base+'/'+node.id+'/refresh',{method:'POST'})).data;
export const retrySupply=async(base:string,node:SupplyNode)=>(await requestJson<SupplyTree>(base+'/'+node.id+'/retry',{method:'POST'})).data;
export const readSupplyFiles=(base:string,node:Pick<SupplyNode,'id'>,signal?:AbortSignal)=>read<SupplyFile[]>(base+'/'+node.id+'/files',signal);
export async function downloadSupplyFile(base:string,node:Pick<SupplyNode,'id'>,id:string){
 const result=await read<{name:string;contentType:string;sha256:string;contentBase64:string}>(base+'/'+node.id+'/files/'+encodeURIComponent(id));
 const bytes=Uint8Array.from(atob(result.contentBase64),value=>value.charCodeAt(0));if(fileSha256(bytes.buffer)!==result.sha256)throw new Error('原文件摘要不一致，已阻止下载');
 const url=URL.createObjectURL(new Blob([bytes],{type:result.contentType}));const anchor=document.createElement('a');anchor.href=url;anchor.download=result.name;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export const readSupplyHistory=(base:string,page:number,signal?:AbortSignal)=>read<{content:{id:number;nodeId:string;actorId:string;action:string;detail:string;createdAt:string}[];totalElements:number}>(base+'/history?page='+page,signal);
export async function uploadSupplyFile(base:string,node:SupplyNode,file:File,kind:string,maxBytes:number){
 if(file.size<1||file.size>maxBytes)throw new Error('文件为空或超过医院允许大小，请拆分后上传。');
 const buffer=await file.arrayBuffer();const data=new Uint8Array(buffer);let binary='';for(const byte of data)binary+=String.fromCharCode(byte);
 const id='xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,char=>{const n=crypto.getRandomValues(new Uint8Array(1))[0]!&15;return (char==='x'?n:(n&3)|8).toString(16);});
 return (await requestJson<SupplyFile>(base+'/'+node.id+'/files',{method:'POST',body:JSON.stringify({fileId:id,kind,name:file.name,contentType:kind==='TRACE'?'text/plain':'application/pdf',contentBase64:btoa(binary),sha256:fileSha256(buffer)})})).data;
}
