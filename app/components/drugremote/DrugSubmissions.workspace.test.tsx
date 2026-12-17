import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import DrugSubmissions from './DrugSubmissions';
import {listSubmissions,submissionOptions,getSubmissionDraft,previewDrugBatch,submitDrug,type SubmissionReceipt} from '../../services/drugSubmissions';
import {getDrugSyncSettings,listDrugSyncJobs,scheduleDrug} from '../../services/drugSync';
import {requestJson} from '../../lib/api';
import {useDrugBatchSubmission} from './useDrugBatchSubmission';
import {getDrugMetadata} from '../../services/drugRemote';
vi.mock('../../services/drugRemote',()=>({getDrugMetadata:vi.fn()}));

vi.mock('../../services/drugSubmissions',()=>({listSubmissions:vi.fn(),submissionOptions:vi.fn(),getSubmissionDraft:vi.fn(),getSubmissionHistory:vi.fn(),previewDrugBatch:vi.fn(),submitDrug:vi.fn(),resubmitDrug:vi.fn(),lookupSubmission:vi.fn()}));
vi.mock('../../services/drugSync',()=>({getDrugSyncSettings:vi.fn(),listDrugSyncJobs:vi.fn(),scheduleDrug:vi.fn(),saveDrugSyncSettings:vi.fn(),changeDrugSyncTime:vi.fn(),cancelDrugSync:vi.fn(),resumeDrugSync:vi.fn()}));
vi.mock('../../lib/api',async original=>({...await original<typeof import('../../lib/api')>(),requestJson:vi.fn()}));
vi.mock('./useDrugBatchSubmission',()=>({useDrugBatchSubmission:vi.fn()}));
vi.mock('./DrugDraftFields',()=>({default:()=>null}));
vi.mock('../AppFeedback',()=>({useFeedback:()=>({notify:{success:vi.fn()},confirm:vi.fn()})}));
const receipt:SubmissionReceipt={id:'test-record',submissionKey:'test-workspace-key',pendingId:1,revision:1,createdAt:'',genericName:'TEST RECORD',businessStatus:'PENDING',formalDrugId:null,accepted:true};
beforeEach(()=>{
 vi.resetAllMocks();sessionStorage.clear();
 vi.mocked(getDrugMetadata).mockResolvedValue({dosageForms:[],productCategories:[],draftFields:['genericName','specification','manufacturer','purchasePrice'].map(name=>({name,type:name==='purchasePrice'?'BigDecimal':'String',required:true}))});
 vi.mocked(listSubmissions).mockResolvedValue({content:[receipt],totalElements:1});
 vi.mocked(submissionOptions).mockResolvedValue({productCategories:[]});
 vi.mocked(getDrugSyncSettings).mockResolvedValue({defaultDelaySeconds:0,pollSeconds:60});
 vi.mocked(listDrugSyncJobs).mockResolvedValue([]);
 vi.mocked(requestJson).mockResolvedValue({data:{items:[],hasMore:false}});
 vi.mocked(useDrugBatchSubmission).mockReturnValue({rows:[],legacy:false,running:false,busy:false,activity:'idle',blocked:false,complete:false,prepared:false,canCancelQueued:false,error:'',prepare:vi.fn(),run:vi.fn(),pause:vi.fn(),clear:vi.fn(),refresh:vi.fn(),cancelQueued:vi.fn()});
});
afterEach(cleanup);
function mount(canSubmit=true){return render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}})}><DrugSubmissions workspace instance="test-hospital" ownerKey="test-owner" canSubmit={canSubmit}/></QueryClientProvider>);}
function tab(name:string){const target=screen.getByRole('tab',{name});fireEvent.mouseDown(target,{button:0,ctrlKey:false});fireEvent.click(target);}
it('filters every business status on the server and resets paging',async()=>{
 vi.mocked(listSubmissions).mockResolvedValue({content:[receipt],totalElements:41});mount(false);await screen.findByText('共 3 页');
 fireEvent.click(screen.getByRole('button',{name:'下一页记录'}));await waitFor(()=>expect(vi.mocked(listSubmissions).mock.lastCall?.[1]).toBe(2));
 fireEvent.change(screen.getByLabelText('业务状态筛选'),{target:{value:'REJECTED'}});
 await waitFor(()=>expect(listSubmissions).toHaveBeenLastCalledWith('test-hospital',1,expect.any(AbortSignal),'REJECTED'));
 fireEvent.change(screen.getByLabelText('业务状态筛选'),{target:{value:'IMPORTED'}});
 await waitFor(()=>expect(listSubmissions).toHaveBeenLastCalledWith('test-hospital',1,expect.any(AbortSignal),'IMPORTED'));
 fireEvent.change(screen.getByLabelText('业务状态筛选'),{target:{value:''}});
 await waitFor(()=>expect(listSubmissions).toHaveBeenLastCalledWith('test-hospital',1,expect.any(AbortSignal),''));
});
it('blocks a damaged original submission record without replacing its key',async()=>{
 sessionStorage.setItem('spd-drug-submission:test-owner:test-hospital','{damaged');mount();await screen.findByRole('table',{name:'本人提交记录'});tab('资料申报');
 expect(screen.getByText(/原申报记录无法读取/)).toBeTruthy();expect((screen.getByRole('button',{name:'提交资料'}) as HTMLButtonElement).disabled).toBe(true);expect(submitDrug).not.toHaveBeenCalled();expect(sessionStorage.getItem('spd-drug-submission:test-owner:test-hospital')).toBe('{damaged');
});

it('opens records first and queries synchronization and operations only when selected',async()=>{
 mount(false);await screen.findByRole('table',{name:'本人提交记录'});
 expect(screen.getAllByRole('tab')).toHaveLength(4);
 expect(screen.queryByRole('button',{name:'提交资料'})).toBeNull();
 expect(listDrugSyncJobs).not.toHaveBeenCalled();expect(requestJson).not.toHaveBeenCalled();
 tab('本人对接记录');await screen.findByRole('table',{name:'本人对接记录'});
 expect(screen.queryByRole('table',{name:'本人提交记录'})).toBeNull();
 expect(requestJson).toHaveBeenCalledTimes(1);
 expect(screen.queryByRole('tab',{name:'定时同步'})).toBeNull();
 expect(listDrugSyncJobs).not.toHaveBeenCalled();
 tab('本人提交记录');await screen.findByRole('table',{name:'本人提交记录'});
 expect(listSubmissions).toHaveBeenCalledTimes(2);
});

it('preserves unsent fields when moving between the form and synchronization',async()=>{
 mount();await screen.findByRole('table',{name:'本人提交记录'});tab('资料申报');
 fireEvent.change(screen.getByLabelText('通用名 *'),{target:{value:'TEST UNSENT'}});
 fireEvent.change(screen.getByLabelText('采购价 *'),{target:{value:'12.34'}});
 const schedule=screen.getByText('安排定时提交',{selector:'summary'});
 fireEvent.click(schedule);
 expect(screen.getByText(/使用“资料申报”页签当前填写的资料：TEST UNSENT/)).toBeTruthy();
 tab('本人提交记录');await screen.findByRole('table',{name:'本人提交记录'});tab('资料申报');
 expect((screen.getByLabelText('通用名 *') as HTMLInputElement).value).toBe('TEST UNSENT');
 expect((screen.getByLabelText('采购价 *') as HTMLInputElement).value).toBe('12.34');
 expect(submitDrug).not.toHaveBeenCalled();expect(scheduleDrug).not.toHaveBeenCalled();
});

it('loads the selected rejected record and switches to the correction form',async()=>{
 const rejected={...receipt,businessStatus:'REJECTED'};
 vi.mocked(listSubmissions).mockResolvedValue({content:[rejected],totalElements:1});
 vi.mocked(getSubmissionDraft).mockResolvedValue({receipt:rejected,draft:{genericName:'TEST CORRECTION',specification:'TEST',manufacturer:'TEST',purchasePrice:10}});
 mount();fireEvent.click(await screen.findByRole('button',{name:'修改后重新申请'}));
 await waitFor(()=>expect(screen.getByRole('tab',{name:'资料申报'}).getAttribute('aria-selected')).toBe('true'));
 expect((screen.getByLabelText('通用名 *') as HTMLInputElement).value).toBe('TEST CORRECTION');
 expect(screen.getByRole('button',{name:'提交新的申请'})).toBeTruthy();expect(submitDrug).not.toHaveBeenCalled();
});

it('shows precheck rows in a table and brings the selected row into the form',async()=>{
 vi.mocked(previewDrugBatch).mockResolvedValue([{rowNumber:2,errors:[],draft:{genericName:'TEST BATCH',specification:'TEST',manufacturer:'TEST',purchasePrice:10}}]);
 mount();await screen.findByRole('table',{name:'本人提交记录'});tab('批量导入');
 fireEvent.change(screen.getByLabelText('预检工作簿'),{target:{files:[new File(['TEST'],'test.xlsx')]}});
 fireEvent.click(screen.getByRole('button',{name:'开始预检'}));
 const table=await screen.findByRole('table',{name:'预检结果行'});
 fireEvent.click(within(table).getByRole('button',{name:'带入单条申请'}));
 await waitFor(()=>expect(screen.getByRole('tab',{name:'资料申报'}).getAttribute('aria-selected')).toBe('true'));
 expect((screen.getByLabelText('通用名 *') as HTMLInputElement).value).toBe('TEST BATCH');expect(submitDrug).not.toHaveBeenCalled();
});

it('starts on the create tab inside the catalog and fills matched tender fields without using the listing price as purchase price',async()=>{
 vi.mocked(requestJson).mockResolvedValueOnce({data:{total:1,records:[{key:'a',values:{
  platformItemId:'HN001',genericName:'招采测试通用名',tradeName:'测试商品名',manufacturer:'测试药企',
  specification:'5 mg',dosageForm:'片剂',approvalNo:'测试批准文号',minPackageQty:'24',
  insuranceCode:'TEST-INSURANCE',listingPrice:'12.00',catalogCategory:'测试类别',
 }}]}});
 render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}})}>
  <DrugSubmissions workspace initialTab="new" instance="test-hospital" ownerKey="test-owner" canSubmit/>
 </QueryClientProvider>);
 expect(screen.getByRole('tab',{name:'资料申报'}).getAttribute('aria-selected')).toBe('true');
 expect(listSubmissions).not.toHaveBeenCalled();
 fireEvent.change(await screen.findByLabelText('招采药品编码'),{target:{value:'HN001'}});
 fireEvent.click(screen.getByRole('button',{name:'查询招采药品'}));
 fireEvent.click(await screen.findByRole('radio'));
 fireEvent.click(screen.getByRole('button',{name:'确认选择'}));
 await screen.findByText(/已带入 招采测试通用名/);
 expect(requestJson).toHaveBeenCalledWith('/drug-catalog?page=0&keyword=HN001&origin=HUNAN',expect.any(Object));
 expect((screen.getByLabelText('通用名 *') as HTMLInputElement).value).toBe('招采测试通用名');
 expect((screen.getByLabelText('采购价 *') as HTMLInputElement).value).toBe('');
});

it('requires confirmation when the draft changes while an exact-code lookup is pending',async()=>{
 let complete!: (result: Awaited<ReturnType<typeof requestJson>>) => void;
 vi.mocked(requestJson).mockImplementationOnce(()=>new Promise(resolve=>{complete=resolve;}));
 render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}})}>
  <DrugSubmissions createOnly instance="test-hospital" ownerKey="test-owner" canSubmit/>
 </QueryClientProvider>);
 fireEvent.change(await screen.findByLabelText('招采药品编码'),{target:{value:'HN001'}});
 fireEvent.click(screen.getByRole('button',{name:'查询招采药品'}));
 await waitFor(()=>expect(requestJson).toHaveBeenCalled());
 const name=screen.getByLabelText('通用名 *') as HTMLInputElement;
 fireEvent.change(name,{target:{value:'手工填写的通用名'}});
 complete({data:{total:1,records:[{key:'a',values:{platformItemId:'HN001',genericName:'招采通用名',tradeName:'',manufacturer:'药企',
  specification:'5 mg',dosageForm:'片剂',approvalNo:'',minPackageQty:'24',insuranceCode:'',listingPrice:'',catalogCategory:'测试类别'}}]}});
 fireEvent.click(await screen.findByRole('radio'));
 expect(name.value).toBe('手工填写的通用名');
 fireEvent.click(screen.getByRole('button',{name:'确认选择'}));
 expect(name.value).toBe('招采通用名');
});
