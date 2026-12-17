import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import UnifiedDrugCatalog from './UnifiedDrugCatalog';
import DrugSyncSettingsPage from './drugremote/HunanSyncSettings';
import {listUnifiedDrugs,exportSelectedDrugs} from '../services/unifiedDrugCatalog';
import {emptyCatalogFilters} from '../services/unifiedDrugCatalog';
import {getDrug,getDrugCapabilities,listDrugInstances,getDrugCodeMappings,getDrugCodeMappingHistory} from '../services/drugRemote';
import {hunanStatus,saveHunanSync,hunanDeliveries} from '../services/drugSource';

vi.mock('../services/unifiedDrugCatalog',async importOriginal=>({...await importOriginal<typeof import('../services/unifiedDrugCatalog')>(),listUnifiedDrugs:vi.fn(),exportSelectedDrugs:vi.fn()}));
vi.mock('./drugremote/DrugEditDialog',()=>({default:({id}:{id:number})=><p>test-edit-{id}</p>}));
vi.mock('../services/drugRemote',()=>({getDrug:vi.fn(),getDrugAdmission:vi.fn().mockRejectedValue(new Error('D05独立用例另测')),getDrugCodeMappings:vi.fn(),getDrugCodeMappingHistory:vi.fn(),getDrugCapabilities:vi.fn(),listDrugInstances:vi.fn()}));
vi.mock('../services/drugSource',()=>({hunanDeliveries:vi.fn().mockResolvedValue([]),hunanStatus:vi.fn(),startHunanSync:vi.fn(),saveHunanSync:vi.fn()}));
vi.mock('./AppFeedback',()=>({useFeedback:()=>({notify:{success:vi.fn(),error:vi.fn()}})}));
vi.mock('./drugremote/DrugSubmissions',()=>({default:({canSubmit,initialTab,workspace}:{canSubmit:boolean;initialTab:string;workspace:boolean})=><>
 <p>{canSubmit?'可提交测试资料':'暂不可提交'}</p>
 {workspace&&<p>{initialTab==='new'?'默认新增资料':'默认本人记录'}</p>}
</>}));
beforeEach(()=>{
 vi.resetAllMocks();
 vi.mocked(hunanDeliveries).mockResolvedValue([]);
 vi.mocked(hunanStatus).mockResolvedValue({enabled:true,intervalSeconds:86400,publishedRunId:'published',runId:'published',nextPage:2,totalPages:1,totalRows:20,readRows:20,lastError:null});
 vi.mocked(listUnifiedDrugs).mockResolvedValue({records:[
  {key:'a:1',source:'HOSPITAL',instanceId:'a',drugId:1,values:{hospitalDrugCode:'YP00046',genericName:'医院测试药品'}},
  {key:'hunan:1',source:'HUNAN',publishedRunId:'published',instanceId:null,drugId:null,values:{platformItemId:'HN001',genericName:'招采测试药品'}},
 ],total:22,hospitalRecords:2,hunanRecords:20,page:0,pageSize:20});
 vi.mocked(listDrugInstances).mockResolvedValue([{id:'a',name:'医院甲'},{id:'b',name:'医院乙'}]);
 vi.mocked(getDrugCodeMappings).mockResolvedValue([]);
 vi.mocked(getDrugCodeMappingHistory).mockResolvedValue({content:[],totalElements:0,page:0,size:20});
 vi.mocked(getDrugCapabilities).mockResolvedValue({read:true,submit:true,export:false,contractUpload:false});
});
afterEach(cleanup);
function mountSyncSettings(){return render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}})}><DrugSyncSettingsPage ownerKey="testMCP" canManage canSubmit /></QueryClientProvider>);}
it('explains when a newer delivery is waiting for its failed predecessor',async()=>{
 vi.mocked(hunanDeliveries).mockResolvedValue([{runId:'new',instanceId:'a',name:'医院甲',complete:false,lastError:null,nextAttemptAt:'2026-11-26T10:00:00',waitingForPrevious:true}]);
 mountSyncSettings();await screen.findByText('医院甲：等待上一版本投递完成');
});
it('explains unknown insurance status without turning it into non-insurance',async()=>{
 vi.mocked(getDrug).mockResolvedValue({id:1,hospitalDrugCode:'YP00046',genericName:'医院测试药品',insuranceMark:'UNKNOWN',tradeName:null,dosageForm:null,specification:null,manufacturer:null,approvalNo:null,productCategory:null,specialFlags:null,enabled:true});
 await mount();fireEvent.click(screen.getAllByRole('button',{name:'详情'})[0]!);await screen.findByText(/医保标识待确认：请核对院方医保类别与有效医保编码/);
});
it('shows administrator read-only scope without enabling supplier edits',async()=>{
 const data=await vi.mocked(listUnifiedDrugs).getMockImplementation()!(0,'','ALL');
 vi.mocked(listUnifiedDrugs).mockResolvedValue({...data,hospitalScope:'ADMIN',records:data.records.map(r=>r.source==='HOSPITAL'?{...r,values:{...r.values,enabled:true,catalogReadOnly:true}}:r)});
 await mount(['drugs:read','drugs:submit','integration:manage']);
 expect(screen.getByText(/管理员目录：显示已授权接入医院/)).toBeTruthy();
 expect(screen.getByText('院内启用 · 管理查看')).toBeTruthy();
 for(const button of screen.getAllByRole('button',{name:'编辑'}))expect((button as HTMLButtonElement).disabled).toBe(true);
 vi.mocked(getDrug).mockResolvedValue({id:1,hospitalDrugCode:'YP00046',genericName:'医院测试药品',tradeName:null,dosageForm:null,specification:null,manufacturer:null,approvalNo:null,productCategory:null,specialFlags:null,enabled:true,catalogReadOnly:true});
 fireEvent.click(screen.getAllByRole('button',{name:'详情'})[0]!);
 await waitFor(()=>expect(getDrug).toHaveBeenCalled());
 expect(screen.queryByText('catalogReadOnly')).toBeNull();
});
async function mount(permissions=['drugs:read','drugs:submit']){
 const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
 const view=render(<QueryClientProvider client={client}><UnifiedDrugCatalog ownerKey="testMCP" permissions={permissions}/></QueryClientProvider>);
 if(permissions.includes('drugs:read'))await screen.findByText('YP00046');
 return {client,...view};
}
it('shows both sources in one table without a hospital selector or other workflows',async()=>{
 await mount();expect(screen.getAllByText('招采测试药品').length).toBeGreaterThan(0);
 expect(screen.getAllByRole('table')).toHaveLength(1);
 expect(screen.queryByLabelText('医院')).toBeNull();
 expect(screen.queryByRole('columnheader',{name:'医院'})).toBeNull();
 expect(screen.queryByText('采购单')).toBeNull();
 expect(listDrugInstances).not.toHaveBeenCalled();
});
it('queries the unified endpoint for pagination and source filtering',async()=>{
 await mount();fireEvent.click(screen.getByRole('button',{name:'下一页'}));
 await waitFor(()=>expect(listUnifiedDrugs).toHaveBeenLastCalledWith(1,'','ALL',expect.any(AbortSignal),emptyCatalogFilters));
 fireEvent.click(screen.getByRole('button',{name:'更多筛选'}));
 fireEvent.change(screen.getByLabelText('数据来源'),{target:{value:'HUNAN'}});
 fireEvent.click(screen.getByRole('button',{name:'查询'}));
 await waitFor(()=>expect(listUnifiedDrugs).toHaveBeenLastCalledWith(0,'','HUNAN',expect.any(AbortSignal),emptyCatalogFilters));
 fireEvent.change(screen.getByLabelText('药品名称或编码'),{target:{value:'测试'}});
 fireEvent.click(screen.getByRole('button',{name:'查询'}));
 await waitFor(()=>expect(listUnifiedDrugs).toHaveBeenLastCalledWith(0,'测试','HUNAN',expect.any(AbortSignal),emptyCatalogFilters));
});
it('applies combined filters on query, retains them when paging and clears all on reset',async()=>{
 await mount();const calls=vi.mocked(listUnifiedDrugs).mock.calls.length;
 fireEvent.change(screen.getByLabelText('生产厂家'),{target:{value:' 测试厂家 '}});
 fireEvent.change(screen.getByLabelText('批准文号'),{target:{value:'TEST-APP'}});
 fireEvent.change(screen.getByLabelText('医保编码'),{target:{value:'TEST-INS'}});
 fireEvent.click(screen.getByRole('button',{name:'更多筛选'}));
 fireEvent.change(screen.getByLabelText('剂型'),{target:{value:'片剂'}});
 fireEvent.change(screen.getByLabelText('规格'),{target:{value:'0.25g'}});
 fireEvent.change(screen.getByLabelText('目录状态'),{target:{value:'ENABLED'}});
 expect(listUnifiedDrugs).toHaveBeenCalledTimes(calls);
 fireEvent.click(screen.getByRole('button',{name:'查询'}));
 const applied={manufacturer:'测试厂家',approvalNo:'TEST-APP',insuranceCode:'TEST-INS',dosageForm:'片剂',specification:'0.25g',state:'ENABLED'};
 await waitFor(()=>expect(listUnifiedDrugs).toHaveBeenLastCalledWith(0,'','ALL',expect.any(AbortSignal),applied));
 await waitFor(()=>expect((screen.getByRole('button',{name:'下一页'}) as HTMLButtonElement).disabled).toBe(false));
 fireEvent.click(screen.getByRole('button',{name:'下一页'}));
 await waitFor(()=>expect(listUnifiedDrugs).toHaveBeenLastCalledWith(1,'','ALL',expect.any(AbortSignal),applied));
 fireEvent.click(screen.getByRole('button',{name:/收起筛选/}));
 expect(screen.queryByLabelText('规格')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'重置'}));
 await waitFor(()=>expect(listUnifiedDrugs).toHaveBeenLastCalledWith(0,'','ALL',expect.any(AbortSignal),emptyCatalogFilters));
 expect((screen.getByLabelText('生产厂家') as HTMLInputElement).value).toBe('');
});
it('looks up hospital details in their original authorized instance',async()=>{
 vi.mocked(getDrug).mockResolvedValue({id:1,hospitalDrugCode:'YP00046',genericName:'完整医院药品',tradeName:null,dosageForm:null,specification:null,manufacturer:null,approvalNo:null,productCategory:null,specialFlags:null,enabled:true});
 await mount();fireEvent.click(screen.getAllByRole('button',{name:'详情'})[0]!);
 await screen.findByText('完整医院药品');
 expect(getDrug).toHaveBeenCalledWith('a',1,expect.any(AbortSignal));
});
it('opens public source details without sending a hospital request',async()=>{
 await mount();fireEvent.click(screen.getAllByRole('button',{name:'详情'})[1]!);
 await screen.findByRole('dialog',{name:'药品详情'});
 expect(getDrug).not.toHaveBeenCalled();
});
it('requires an approval recipient only when creating a new drug',async()=>{
 await mount();fireEvent.click(screen.getByRole('button',{name:'新增药品'}));
 await screen.findByRole('option',{name:'医院甲'});
 fireEvent.change(screen.getByLabelText('提交审批至'),{target:{value:'b'}});
 await screen.findByText('可提交测试资料');
 expect(screen.getByText('默认新增资料')).toBeTruthy();
 expect(getDrugCapabilities).toHaveBeenCalledWith('b',expect.any(AbortSignal));
});
it('opens the consolidated records for read-only users without granting submission',async()=>{
 await mount(['drugs:read']);
 fireEvent.click(screen.getByRole('button',{name:'查看申报记录'}));
 await screen.findByRole('option',{name:'医院甲'});
 fireEvent.change(screen.getByLabelText('接收医院'),{target:{value:'a'}});
 await screen.findByText('默认本人记录');
 expect(screen.getByText('暂不可提交')).toBeTruthy();
 expect(screen.queryByRole('button',{name:'新增药品'})).toBeNull();
});
it('requires the selected hospital to authorize reads before opening submission content',async()=>{
 vi.mocked(getDrugCapabilities).mockResolvedValue({read:false,submit:false,export:false,contractUpload:false});
 await mount();
 fireEvent.click(screen.getByRole('button',{name:'新增药品'}));
 await screen.findByRole('option',{name:'医院甲'});
 fireEvent.change(screen.getByLabelText('提交审批至'),{target:{value:'a'}});
 await screen.findByText('当前账号没有该医院的药品访问权限。');
 expect(screen.queryByText(/默认新增资料|默认本人记录/)).toBeNull();
});
it('clears previous rows when refreshing fails instead of presenting an incomplete catalog',async()=>{
 await mount();vi.mocked(listUnifiedDrugs).mockRejectedValue(new Error('医院查询失败'));
 fireEvent.click(screen.getByRole('button',{name:'刷新目录'}));
 await screen.findByRole('alert');expect(screen.queryByText('YP00046')).toBeNull();
});
it('keeps sync scheduling accessible to authorized administrators',async()=>{
 await mount(['drugs:read','integration:manage']);
 expect(screen.queryByRole('button',{name:'同步设置'})).toBeNull();
 cleanup();
 mountSyncSettings();
 await screen.findByRole('heading',{name:'药品同步管理'});
 await screen.findByLabelText('同步周期（秒）');
 fireEvent.change(screen.getByLabelText('同步周期（秒）'),{target:{value:'7200'}});
 fireEvent.click(screen.getByRole('button',{name:'启用并保存周期'}));
 await waitFor(()=>expect(saveHunanSync).toHaveBeenCalledWith(true,7200));
});
it('does not fetch either source when the account has no catalog access',async()=>{
 await mount([]);expect(listUnifiedDrugs).not.toHaveBeenCalled();expect(hunanStatus).not.toHaveBeenCalled();
});
it('displays the insurance mark supplied by the directory without inferring from the source',async()=>{
 vi.mocked(listUnifiedDrugs).mockResolvedValue({records:[{key:'a:1',source:'HOSPITAL',instanceId:'a',drugId:1,values:{hospitalDrugCode:'YP00046',genericName:'院内药品',insuranceMark:'NON_INSURANCE'}},{key:'hunan:1',source:'HUNAN',publishedRunId:'published',instanceId:null,drugId:null,values:{platformItemId:'HN001',genericName:'官网药品',insuranceMark:'UNKNOWN'}}],total:2,hospitalRecords:1,hunanRecords:1,page:0,pageSize:20});
 await mount();expect(screen.getByRole('cell',{name:/^非医保$/})).toBeTruthy();expect(screen.getByRole('cell',{name:/^待确认$/})).toBeTruthy();
});
it('supports row selection and page selection, clearing on filter changes',async()=>{
 await mount(['drugs:read','drugs:export']);
 expect((screen.getByRole('button',{name:'批量导出（0）'}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('checkbox',{name:'选择药品 YP00046'}));
 expect(screen.getByRole('checkbox',{name:'选择本页药品'}).getAttribute('data-state')).toBe('indeterminate');
 await screen.findByRole('button',{name:'批量导出（1）'});
 fireEvent.click(screen.getByRole('checkbox',{name:'选择本页药品'}));await screen.findByRole('button',{name:'批量导出（2）'});
 fireEvent.change(screen.getByLabelText('生产厂家'),{target:{value:'厂家'}});fireEvent.click(screen.getByRole('button',{name:'查询'}));
 await screen.findByRole('button',{name:'批量导出（0）'});
});
it('places editing before details and keeps official source read-only',async()=>{
 await mount();const edit=screen.getAllByRole('button',{name:'编辑'});
 expect((edit[0] as HTMLButtonElement).disabled).toBe(false);expect((edit[1] as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(edit[0]!);await screen.findByText('test-edit-1');
});
it('exports only selected identifiers and clears the selection after a successful download',async()=>{
 vi.mocked(exportSelectedDrugs).mockResolvedValue({blob:new Blob(['test']),fileName:'勾选药品目录.xlsx'});
 const oldCreate=URL.createObjectURL,oldRevoke=URL.revokeObjectURL;URL.createObjectURL=vi.fn(()=> 'blob:test');URL.revokeObjectURL=vi.fn();const click=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
 try{await mount(['drugs:read','drugs:export']);fireEvent.click(screen.getByRole('checkbox',{name:'选择药品 YP00046'}));fireEvent.click(screen.getByRole('button',{name:'批量导出（1）'}));
 await waitFor(()=>expect(exportSelectedDrugs).toHaveBeenCalledWith([{source:'HOSPITAL',instanceId:'a',drugId:1}],expect.any(AbortSignal)));
 await screen.findByRole('button',{name:'批量导出（0）'});expect(click).toHaveBeenCalled();
 }finally{click.mockRestore();URL.createObjectURL=oldCreate;URL.revokeObjectURL=oldRevoke;}
});

it('exports the version selected in the source row and clears stale selections on failure',async()=>{
 vi.mocked(exportSelectedDrugs).mockRejectedValue(new Error('来源版本已更新，请重新勾选'));await mount(['drugs:read','drugs:export']);fireEvent.click(screen.getByRole('checkbox',{name:'选择药品 HN001'}));fireEvent.click(screen.getByRole('button',{name:'批量导出（1）'}));await waitFor(()=>expect(exportSelectedDrugs).toHaveBeenCalledWith([{source:'HUNAN',platformItemId:'HN001',catalogCategory:'',publishedRunId:'published'}],expect.any(AbortSignal)));await screen.findByText('来源版本已更新，请重新勾选');await screen.findByRole('button',{name:'批量导出（0）'});
});
it('shows old published rows with an explicit warning when the next synchronization fails',async()=>{vi.mocked(hunanStatus).mockResolvedValue({enabled:false,intervalSeconds:86400,publishedRunId:'published',runId:'failed-new',nextPage:2,totalPages:3,totalRows:41,readRows:20,lastError:'官网总量变更，本轮未发布',publishedRows:22,publishedAt:'2026-11-25T12:00:00'});await mount();expect(screen.getByText(/同步暂停：官网总量变更，本轮未发布/)).toBeTruthy();expect(screen.getByText(/已发布22条/)).toBeTruthy();expect(screen.getByText('YP00046')).toBeTruthy();});
it('loads encoding mappings only from the selected authorized hospital and keeps public details independent',async()=>{
 vi.mocked(getDrug).mockResolvedValue({id:1,hospitalDrugCode:'YP00046',genericName:'医院测试药品',tradeName:null,dosageForm:null,specification:null,manufacturer:null,approvalNo:null,productCategory:null,specialFlags:null,enabled:true});vi.mocked(getDrugCodeMappings).mockResolvedValue([{id:1,traceCode:null,gtin:'TEST-GTIN',nationalDrugCode:null,nmpaDrugId:null,insuranceCode:null,nonInsurance:false,status:'ACTIVE',version:1}]);await mount();fireEvent.click(screen.getAllByRole('button',{name:'详情'})[0]!);await screen.findByText('TEST-GTIN');expect(getDrugCodeMappings).toHaveBeenCalledWith('a',1,expect.any(AbortSignal));
});
it('aborts an in-flight export when the authenticated owner changes',async()=>{
 let finish!:(value:{blob:Blob;fileName:string})=>void;vi.mocked(exportSelectedDrugs).mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));const {client,rerender}=await mount(['drugs:read','drugs:export']);fireEvent.click(screen.getByRole('checkbox',{name:'选择药品 YP00046'}));fireEvent.click(screen.getByRole('button',{name:'批量导出（1）'}));await waitFor(()=>expect(exportSelectedDrugs).toHaveBeenCalled());const signal=vi.mocked(exportSelectedDrugs).mock.calls[0]![1]!;rerender(<QueryClientProvider client={client}><UnifiedDrugCatalog ownerKey="other-owner" permissions={['drugs:read','drugs:export']}/></QueryClientProvider>);await waitFor(()=>expect(signal.aborted).toBe(true));finish({blob:new Blob(['old-file']),fileName:'old.xlsx'});await screen.findByRole('button',{name:'批量导出（0）'});
});

it('keeps a hospital long identifier exact when opening detail and edit',async()=>{
 const id='102140196706844728';vi.mocked(listUnifiedDrugs).mockResolvedValue({records:[{key:'a:'+id,source:'HOSPITAL',instanceId:'a',drugId:id,values:{id,hospitalDrugCode:'YP00046',genericName:'长标识药品'}}],total:1,hospitalRecords:1,hunanRecords:0,page:0,pageSize:20});
 vi.mocked(getDrug).mockResolvedValue({id,hospitalDrugCode:'YP-LONG',genericName:'长标识药品',tradeName:null,dosageForm:null,specification:null,manufacturer:null,approvalNo:null,productCategory:null,specialFlags:null,enabled:true});
 await mount(['drugs:read','drugs:submit']);fireEvent.click(screen.getByRole('button',{name:'编辑'}));await screen.findByText('test-edit-'+id);fireEvent.click(screen.getByRole('button',{name:'详情'}));await waitFor(()=>expect(getDrug).toHaveBeenCalledWith('a',id,expect.any(AbortSignal)));
});

it('shows the target hospital and submits a secondary hospital filter',async()=>{
 const base=await vi.mocked(listUnifiedDrugs).getMockImplementation()!(0,'','ALL');
 const hospital={...base.records[0]!,hospitalName:'医院甲'};
 const options=[{id:'a',name:'医院甲'},{id:'b',name:'医院乙'}];
 vi.mocked(listUnifiedDrugs).mockImplementation(async(_page,_keyword,origin)=>({
  ...base,records:origin==='HOSPITAL'?[hospital]:base.records,hospitals:options,
 }));
 await mount();
 fireEvent.click(screen.getByRole('button',{name:'更多筛选'}));
 fireEvent.change(screen.getByLabelText('数据来源'),{target:{value:'HOSPITAL'}});
 fireEvent.change(screen.getByLabelText('目标医院'),{target:{value:'a'}});
 fireEvent.click(screen.getByRole('button',{name:'查询'}));
 await screen.findByRole('cell',{name:'医院甲'});
 expect(screen.getByRole('columnheader',{name:'目标医院'})).toBeTruthy();
 expect(listUnifiedDrugs).toHaveBeenLastCalledWith(0,'','HOSPITAL',expect.any(AbortSignal),emptyCatalogFilters,'a');
});

it('shows the current supplier confirmation directly on the catalog row',async()=>{
 const data=await vi.mocked(listUnifiedDrugs).getMockImplementation()!(0,'','ALL');
 vi.mocked(listUnifiedDrugs).mockResolvedValue({...data,records:data.records.map(row=>row.source==='HOSPITAL'
  ?{...row,values:{...row.values,supplierConfirmation:'DETAILS_PENDING'}}:row)});
 await mount();
 expect(screen.getByRole('button',{name:'确认药品资料'})).toBeTruthy();
 expect(screen.getByText('待确认资料')).toBeTruthy();
 expect(screen.queryByRole('button',{name:'确认同意供货'})).toBeNull();
 expect(screen.queryByRole('dialog')).toBeNull();
});
