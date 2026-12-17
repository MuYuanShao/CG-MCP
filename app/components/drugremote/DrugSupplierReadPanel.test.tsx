import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getSupplierReturn, listSupplierReturns, listSupplierStock } from '../../services/drugRemote';
import DrugSupplierReadPanel from './DrugSupplierReadPanel';
vi.mock('../../services/drugRemote',()=>({getSupplierReturn:vi.fn(),listSupplierReturns:vi.fn(),listSupplierStock:vi.fn()}));
afterEach(()=>{cleanup();vi.resetAllMocks();});
function show(mode:'inventory'|'returns', canSign = false) {
 const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
 render(<QueryClientProvider client={client}><DrugSupplierReadPanel instance="hospital" ownerKey="testMCP" mode={mode} canSign={canSign}/></QueryClientProvider>);
}
it.each(['APPROVED','SHIPPED'])('未交运时有签收权限也不能签收 %s',async status=>{
 const order={id:42,returnNumber:'RETURN-42',drugCode:'YP1',drugName:'测试药品',spec:null,unit:'盒',quantity:2,outboundQuantity:status==='SHIPPED'?2:0,returnReason:'QUALITY',status,createdAt:'NOW',signedAt:null};
 vi.mocked(listSupplierReturns).mockResolvedValue({content:[order],totalElements:1,page:0,size:20});
 vi.mocked(getSupplierReturn).mockResolvedValue({order,applicationLines:[],items:[],dispatches:[],totalItems:0,page:0,size:20});
 show('returns',true);
 fireEvent.click(await screen.findByRole('button',{name:'查看退货详情'}));
 await screen.findByText('退货物流');
 expect(screen.getByRole('dialog',{name:/退货详情/})).toBeTruthy();
 expect(screen.queryByRole('button',{name:'签收退货'})).toBeNull();
 expect(screen.queryByRole('button',{name:'分批签收或登记差异'})).toBeNull();
 if(status==='APPROVED'){
   expect(screen.getByRole('button',{name:'同意退货'})).toBeTruthy();
   const decline=screen.getByRole('button',{name:'驳回退货'}) as HTMLButtonElement;
   expect(decline.disabled).toBe(true);
   fireEvent.change(screen.getByLabelText('驳回原因'),{target:{value:'批次不符'}});
   expect(decline.disabled).toBe(false);
 }
});
it('shows source-scoped quantities separately without mixing split or transit with whole packages',async()=>{
 vi.mocked(listSupplierStock).mockResolvedValue({content:[{drugId:1,drugCode:'YP1',drugName:'测试药品',spec:'规格',batchNo:'OWN-BATCH',expiryDate:'2029-11-20',wholeQuantity:2,splitPackageCount:1,inTransitQuantity:3}],totalElements:1,page:0,size:20,asOf:'NOW',summary:{batchCount:1,wholeQuantity:2,splitPackageCount:1,inTransitQuantity:3}});
 show('inventory');await screen.findByText('OWN-BATCH / 2029-11-20');
 expect(screen.getByText('整包装在库 2 · 已拆零包装 1 · 院内调拨在途 3')).toBeTruthy();expect(listSupplierReturns).not.toHaveBeenCalled();
});
it('shows a service error rather than fake empty inventory and allows a retry',async()=>{
 vi.mocked(listSupplierStock).mockRejectedValueOnce(new Error('院方暂不可用'));
 show('inventory');await screen.findByRole('alert');
 expect(screen.queryByText(/没有可核验/)).toBeNull();
 vi.mocked(listSupplierStock).mockResolvedValue({content:[],totalElements:0,page:0,size:20,asOf:'NOW',summary:{batchCount:0,wholeQuantity:0,splitPackageCount:0,inTransitQuantity:0}});
 fireEvent.click(screen.getByRole('button',{name:'刷新记录'}));await screen.findByText(/没有可核验/);
});
it('pages stock queries on the server and resets pagination when searching',async()=>{
 vi.mocked(listSupplierStock).mockResolvedValue({content:[],totalElements:21,page:0,size:20,asOf:'NOW',summary:{batchCount:21,wholeQuantity:0,splitPackageCount:0,inTransitQuantity:0}});
 show('inventory');fireEvent.click(await screen.findByRole('button',{name:'下一页'}));
 await vi.waitFor(()=>expect(listSupplierStock).toHaveBeenCalledWith('hospital',1,'',expect.any(AbortSignal)));
 await vi.waitFor(()=>expect(screen.getByRole<HTMLButtonElement>('button',{name:'查询'}).disabled).toBe(false));
 fireEvent.change(screen.getByPlaceholderText('药品编码、名称或批号'),{target:{value:' BATCH '}});
 fireEvent.click(screen.getByRole('button',{name:'查询'}));
 await vi.waitFor(()=>expect(listSupplierStock).toHaveBeenCalledWith('hospital',0,'BATCH',expect.any(AbortSignal)));
});
it('reads approved return details without creating, approving or signing a return',async()=>{
 const order={id:42,returnNumber:'RETURN-42',drugCode:'YP1',drugName:'测试药品',spec:null,unit:'盒',quantity:2,outboundQuantity:1,returnReason:'QUALITY',status:'SHIPPED',createdAt:'NOW',signedAt:null};
 vi.mocked(listSupplierReturns).mockResolvedValue({content:[order],totalElements:1,page:0,size:20});
 vi.mocked(getSupplierReturn).mockResolvedValue({order,
  applicationLines:[{id:1,drugName:'测试药品',batchNo:'RETURN-BATCH',expiryDate:'2029-11-20',requestedQuantity:2,outboundQuantity:1,unit:'盒'}],
  items:[{drugCode:'YP1',drugName:'测试药品',batchNo:'RETURN-BATCH',expiryDate:'2029-11-20',scannedQuantity:1,unit:'盒',status:'SHIPPED'}],totalItems:1,page:0,size:20});
 show('returns');fireEvent.click(await screen.findByRole('button',{name:'查看退货详情'}));
 const detail=within(screen.getByRole('region',{name:'院方药品退货详情'}));
 const application=within(await detail.findByRole('table',{name:'退货申请批次'}));
 expect(application.getByText('RETURN-BATCH / 2029-11-20')).toBeTruthy();
 expect(application.getByRole('cell',{name:'2 盒'})).toBeTruthy();
 expect(application.getByRole('cell',{name:'1 盒'})).toBeTruthy();
 expect(detail.getByText('实际出库：1 盒')).toBeTruthy();
 expect(detail.getByText('院方记录的签收时间：尚未签收')).toBeTruthy();expect(screen.queryByRole('button',{name:'确认签收'})).toBeNull();expect(listSupplierStock).not.toHaveBeenCalled();
});
