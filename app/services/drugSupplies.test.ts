import {afterEach,expect,it,vi} from 'vitest';
import {requestJson} from '../lib/api';
import {fileSha256} from '../lib/fileSha256';
import {downloadSupplyFile,uploadSupplyFile,type SupplyNode} from './drugSupplies';
import {readPurchasePlans,readUnshippedPurchasePlans,emptyPurchaseFilter} from './drugPurchases';
vi.mock('../lib/api',()=>({requestJson:vi.fn()}));
afterEach(()=>vi.clearAllMocks());
const node={id:'original-draft'} as SupplyNode;
it('includes partial supply only when the eligible tree still has draft quantity',async()=>{
 const orders=[1,2].map(id=>({id,decision:'CONFIRMED',logisticsStatus:'PARTIALLY_RECEIVED',acceptedSupplyDocuments:1}));
 vi.mocked(requestJson)
  .mockResolvedValueOnce({data:{queryContractVersion:1,page:0,size:20,totalElements:2,content:orders,supplier:{},
    supplyStatisticsAvailable:true,summary:{acceptedSupplyDocuments:2,acceptedSupplyQuantities:[],acceptedSupplyAmounts:[],unknownSupplyMoneyDocuments:0}}} as never)
  .mockResolvedValueOnce({data:{rootId:'partial',source:{canCreate:true},progress:[{remainingDraftQty:2}]}} as never)
  .mockResolvedValueOnce({data:{rootId:'allocated',source:{canCreate:true},progress:[{remainingDraftQty:0}]}} as never);
 await expect(readUnshippedPurchasePlans('hospital')).resolves.toEqual([orders[0]]);
});
it('rejects oversized files before sending any request',async()=>{
 await expect(uploadSupplyFile('/tree',node,{size:131073} as File,'TRACE',131072)).rejects.toThrow('超过');expect(requestJson).not.toHaveBeenCalled();
});
it('uploads exact original bytes and hash bound to the draft, without submitting a supply',async()=>{
 const bytes=new TextEncoder().encode('99000000000000000001\n');const file={name:'real.txt',size:bytes.length,arrayBuffer:async()=>bytes.buffer} as File;
 vi.mocked(requestJson).mockResolvedValue({data:{id:'file'}} as never);await uploadSupplyFile('/tree',node,file,'TRACE',131072);
 expect(requestJson).toHaveBeenCalledTimes(1);const [path,options]=vi.mocked(requestJson).mock.calls[0]!;const body=JSON.parse(options!.body as string);
 expect(path).toBe('/tree/original-draft/files');expect(body.sha256).toBe(fileSha256(bytes.buffer));expect(atob(body.contentBase64)).toBe('99000000000000000001\n');expect(body.fileId).toMatch(/^[a-f0-9-]{36}$/);
});
it('blocks a downloaded original when its digest does not match',async()=>{
 vi.mocked(requestJson).mockResolvedValue({data:{name:'bad.txt',contentType:'text/plain',contentBase64:btoa('changed'),sha256:'0'.repeat(64)}} as never);
 await expect(downloadSupplyFile('/tree',node,'file')).rejects.toThrow('已阻止下载');
});
it('does not treat a partial advertised supply summary as valid totals',async()=>{
 vi.mocked(requestJson).mockResolvedValue({data:{queryContractVersion:1,supplier:{id:'1'},summary:{},supplyStatisticsAvailable:true}} as never);
 await expect(readPurchasePlans('/inbox',0,emptyPurchaseFilter)).rejects.toThrow('统计不完整');
});
it('keeps the earlier purchase contract readable before the hospital supports supply totals',async()=>{
 const data={queryContractVersion:1,supplier:{id:'1'},summary:{},supplyStatisticsAvailable:false};vi.mocked(requestJson).mockResolvedValue({data} as never);
 expect(await readPurchasePlans('/inbox',0,emptyPurchaseFilter)).toEqual(data);
});
