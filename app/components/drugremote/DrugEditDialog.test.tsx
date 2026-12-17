import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import DrugEditDialog from './DrugEditDialog';
import {getDrugEditForm,submitDrugEdit,lookupDrugEdit} from '../../services/unifiedDrugCatalog';
import {getDrugCapabilities} from '../../services/drugRemote';
import {ApiError} from '../../lib/api';
vi.mock('../../services/unifiedDrugCatalog',()=>({getDrugEditForm:vi.fn(),submitDrugEdit:vi.fn(),lookupDrugEdit:vi.fn()}));
vi.mock('../../services/drugRemote',()=>({getDrugCapabilities:vi.fn()}));
vi.mock('../AppFeedback',()=>({useFeedback:()=>({notify:{success:vi.fn(),error:vi.fn()}})}));
beforeEach(()=>{vi.resetAllMocks();sessionStorage.clear();vi.mocked(getDrugCapabilities).mockResolvedValue({read:true,submit:true,export:true,contractUpload:false});vi.mocked(getDrugEditForm).mockResolvedValue({expectedHash:'a'.repeat(64),values:{genericName:'原药品',purchasePrice:10},pending:false,metadata:{draftFields:[{name:'genericName',type:'String'},{name:'purchasePrice',type:'BigDecimal',fraction:2}]}});vi.mocked(lookupDrugEdit).mockRejectedValue(new ApiError('尚未查到修改申请',404));});
afterEach(cleanup);
async function mount(unlocked=true){render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}})}><DrugEditDialog instance="hospital" id={46} ownerKey="supplier" onClose={()=>{}} onSubmitted={()=>{}}/></QueryClientProvider>);await screen.findByDisplayValue('原药品');await waitFor(()=>expect(screen.getByLabelText('通用名').matches(':disabled')).toBe(!unlocked));}
it('submits only changed fields with the original baseline and shows pending approval',async()=>{vi.mocked(submitDrugEdit).mockImplementation(async(_,__,key)=>({id:'request',submissionKey:key,drugId:46,businessStatus:'PENDING',accepted:true}));await mount();fireEvent.change(screen.getByLabelText('通用名'),{target:{value:'修改药品'}});fireEvent.click(screen.getByRole('button',{name:'提交修改申请'}));await screen.findByText('已受理，等待SPD-Z药品编辑审批');expect(vi.mocked(submitDrugEdit).mock.calls[0]?.[3]).toEqual({expectedHash:'a'.repeat(64),changes:{genericName:'修改药品'}});});
it('keeps the same key and body after an uncertain response and reopening',async()=>{vi.mocked(submitDrugEdit).mockRejectedValue(new Error('结果待核实'));await mount();fireEvent.change(screen.getByLabelText('采购价'),{target:{value:'12.34'}});fireEvent.click(screen.getByRole('button',{name:'提交修改申请'}));await screen.findByText('结果待核实');const first=vi.mocked(submitDrugEdit).mock.calls[0]!;cleanup();await mount(false);fireEvent.click(screen.getByRole('button',{name:'用原提交号重试'}));await waitFor(()=>expect(submitDrugEdit).toHaveBeenCalledTimes(2));expect(vi.mocked(submitDrugEdit).mock.calls[1]?.slice(0,4)).toEqual(first.slice(0,4));});
it('does not send unchanged data',async()=>{await mount();fireEvent.click(screen.getByRole('button',{name:'提交修改申请'}));expect(submitDrugEdit).not.toHaveBeenCalled();});
it('does not submit an unchanged monetary value just because its decimal text has trailing zeros',async()=>{await mount();fireEvent.change(screen.getByLabelText('采购价'),{target:{value:'10.00'}});fireEvent.click(screen.getByRole('button',{name:'提交修改申请'}));expect(submitDrugEdit).not.toHaveBeenCalled();});
it('allows a fresh stale form to reload only after verifying its rejected key was not accepted',async()=>{
 vi.mocked(submitDrugEdit).mockRejectedValue(new ApiError('药品版本已变化',409));await mount();fireEvent.change(screen.getByLabelText('采购价'),{target:{value:'12'}});fireEvent.click(screen.getByRole('button',{name:'提交修改申请'}));await screen.findByRole('button',{name:'重新加载药品'});expect(lookupDrugEdit).toHaveBeenCalled();
});
it('does not discard an uncertain request after a later permission failure',async()=>{
 vi.mocked(submitDrugEdit).mockRejectedValueOnce(new Error('结果待核实')).mockRejectedValueOnce(new ApiError('权限已撤销',403));
 await mount();fireEvent.change(screen.getByLabelText('采购价'),{target:{value:'12'}});fireEvent.click(screen.getByRole('button',{name:'提交修改申请'}));await screen.findByText('结果待核实');
 fireEvent.click(screen.getByRole('button',{name:'用原提交号重试'}));await screen.findByText('权限已撤销');expect(screen.queryByRole('button',{name:'重新加载药品'})).toBeNull();expect(JSON.parse(sessionStorage.getItem('drug-edit:supplier:hospital:46')!).uncertain).toBe(true);
});
it('queries an uncertain original key before writing and stops when it was already accepted',async()=>{
 sessionStorage.setItem('drug-edit:supplier:hospital:46',JSON.stringify({key:'original-request-00001',expectedHash:'a'.repeat(64),changes:{purchasePrice:12},uncertain:true}));
 vi.mocked(lookupDrugEdit).mockResolvedValue({id:'original',submissionKey:'original-request-00001',drugId:46,businessStatus:'PENDING',accepted:true});
 await mount(false);await screen.findByText('已受理，等待SPD-Z药品编辑审批');fireEvent.click(screen.getByRole('button',{name:'用原提交号重试'}));expect(submitDrugEdit).not.toHaveBeenCalled();
});
it.each(['{broken','null','{"key":"bad","changes":{}}'])('blocks new submissions when stored attempt %s is damaged',async(raw)=>{
 sessionStorage.setItem('drug-edit:supplier:hospital:46',raw);await mount(false);await screen.findByText(/原修改请求记录无法读取/);expect((screen.getByRole('button',{name:'提交修改申请'}) as HTMLButtonElement).disabled).toBe(true);expect(sessionStorage.getItem('drug-edit:supplier:hospital:46')).toBe(raw);
});
it('does not accept a receipt for a different drug or key',async()=>{
 vi.mocked(submitDrugEdit).mockImplementation(async(_,__,key)=>({id:'other',submissionKey:key,drugId:99,businessStatus:'APPROVED',accepted:true}));
 await mount();fireEvent.change(screen.getByLabelText('采购价'),{target:{value:'12'}});fireEvent.click(screen.getByRole('button',{name:'提交修改申请'}));await screen.findByText(/修改回执与原申请不一致/);expect(screen.queryByText('审批通过，已更新原药品')).toBeNull();expect(screen.queryByRole('button',{name:'重新加载药品'})).toBeNull();
});
it('shows persisted original values and final decision after reopening',async()=>{
 sessionStorage.setItem('drug-edit:supplier:hospital:46',JSON.stringify({key:'original-request-00001',expectedHash:'a'.repeat(64),changes:{purchasePrice:12}}));
 vi.mocked(lookupDrugEdit).mockResolvedValue({id:'original',submissionKey:'original-request-00001',drugId:46,businessStatus:'REJECTED',accepted:true,beforeValues:{purchasePrice:10},changes:{purchasePrice:12},decidedAt:'2026-11-25 10:00:00',decidedBy:1,decisionDetail:'院方驳回修改'});
 await mount(false);await screen.findByText('院方已驳回，原药品保持不变');expect(screen.getByText('10')).toBeTruthy();expect(screen.getByText('12')).toBeTruthy();expect(screen.getByText(/处理人：1/)).toBeTruthy();
});
it('offers all active product categories while retaining a disabled historical value',async()=>{
 vi.mocked(getDrugEditForm).mockResolvedValue({expectedHash:'a'.repeat(64),values:{genericName:'原药品',productCategory:'OLD'},pending:false,metadata:{draftFields:[{name:'genericName',type:'String',maxLength:128,required:true},{name:'productCategory',type:'String',dictionaryType:'PRODUCT_CATEGORY'}],productCategoryOptions:[{code:'OLD',label:'旧类别',enabled:false}],draftProductCategoryOptions:[{code:'NEW',label:'未供货的新启用类别'}]}});
 await mount();const category=screen.getByLabelText('产品类别') as HTMLSelectElement;expect(category.value).toBe('OLD');expect(category.querySelector('option[value="OLD"]')?.hasAttribute('disabled')).toBe(true);expect(screen.getByRole('option',{name:'未供货的新启用类别'})).toBeTruthy();expect(screen.getByLabelText('通用名').getAttribute('maxlength')).toBe('128');
});
it('uses metadata precision and sends decimal text without rounding through Number',async()=>{
 vi.mocked(getDrugEditForm).mockResolvedValue({expectedHash:'a'.repeat(64),values:{genericName:'原药品',listingPricePrep:'1.0000',vbp:false},pending:false,metadata:{draftFields:[{name:'genericName',type:'String'},{name:'listingPricePrep',type:'BigDecimal',integerDigits:8,fraction:4,minimum:'0'},{name:'vbp',type:'Boolean',nullable:false}]}});
 vi.mocked(submitDrugEdit).mockImplementation(async(_,__,key)=>({id:'request',submissionKey:key,drugId:46,businessStatus:'PENDING',accepted:true}));await mount();const price=screen.getByLabelText('挂网价（制剂）');expect(price.getAttribute('step')).toBe('0.0001');expect(price.getAttribute('max')).toBe('99999999.9999');expect(screen.getByLabelText('集采中选').querySelector('option[value=""]')).toBeNull();
 fireEvent.change(price,{target:{value:'0.1000'}});fireEvent.click(screen.getByRole('button',{name:'提交修改申请'}));await screen.findByText('已受理，等待SPD-Z药品编辑审批');expect(vi.mocked(submitDrugEdit).mock.calls[0]?.[3].changes).toEqual({listingPricePrep:'0.1000'});
});
it('blocks an edit when the hospital field contract is missing',async()=>{
 vi.mocked(getDrugEditForm).mockResolvedValue({expectedHash:'a'.repeat(64),values:{},pending:false,metadata:{draftFields:[]}});
 render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><DrugEditDialog instance="hospital" id={46} ownerKey="supplier" onClose={()=>{}} onSubmitted={()=>{}}/></QueryClientProvider>);await screen.findByText(/院方字段契约不可用/);expect((screen.getByRole('button',{name:'提交修改申请'}) as HTMLButtonElement).disabled).toBe(true);expect(submitDrugEdit).not.toHaveBeenCalled();
});
it('keeps rejected price editable without querying a missing receipt',async()=>{
 vi.mocked(submitDrugEdit).mockRejectedValue(new ApiError('采购单价必填且必须大于 0',400));
 await mount();const price=screen.getByLabelText('采购价');
 fireEvent.change(price,{target:{value:'12.34'}});fireEvent.click(screen.getByRole('button',{name:'提交修改申请'}));
 await screen.findByText('采购单价必填且必须大于 0');
 await waitFor(()=>expect(price.matches(':disabled')).toBe(false));
 expect(screen.getByDisplayValue('12.34')).toBe(price);
 expect(lookupDrugEdit).not.toHaveBeenCalled();
 expect(sessionStorage.getItem('drug-edit:supplier:hospital:46')).toBeNull();
});
it('reopens a previously refused submission as editable',async()=>{
 sessionStorage.setItem('drug-edit:supplier:hospital:46',JSON.stringify({key:'original-request-00001',expectedHash:'a'.repeat(64),changes:{purchasePrice:12},uncertain:false}));
 await mount();expect(lookupDrugEdit).not.toHaveBeenCalled();
});
