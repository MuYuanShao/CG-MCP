// @vitest-environment jsdom
import { afterEach,beforeEach,expect,it,vi } from 'vitest';
import { cleanup,fireEvent,render,screen,waitFor,within } from '@testing-library/react';
import { QueryClient,QueryClientProvider } from '@tanstack/react-query';
import MasterManagement from './MasterManagement';
import CooperationDialog from './CooperationDialog';
import { listHospitals,createHospital,updateHospital } from '../../services/hospitals';
import { listSuppliers,createSupplier } from '../../services/suppliers';
import { cooperationTargets,cooperationRecords,submitCooperation,hospitalSuppliers } from '../../services/masterData';
import { identityOptions,identityChanges,submitIdentityChange } from '../../services/supplierIdentityChanges';
vi.mock('../../services/supplierIdentityChanges',async importOriginal=>({
 ...(await importOriginal<typeof import('../../services/supplierIdentityChanges')>()),
 identityOptions:vi.fn(),identityChanges:vi.fn(),submitIdentityChange:vi.fn(),
}));
vi.mock('../../services/hospitals',()=>({listHospitals:vi.fn(),createHospital:vi.fn(),updateHospital:vi.fn()}));
vi.mock('../../services/suppliers',()=>({listSuppliers:vi.fn(),createSupplier:vi.fn(),updateSupplier:vi.fn()}));
vi.mock('../../services/masterData',()=>({cooperationTargets:vi.fn(),cooperationRecords:vi.fn(),submitCooperation:vi.fn(),refreshCooperation:vi.fn(),checkCooperationIdentity:vi.fn(),cooperationState:vi.fn().mockResolvedValue({effectiveLabel:"有效合作",canPurchase:true}),hospitalSuppliers:vi.fn(),verificationLabels:{VERIFIED:'已核验',UNVERIFIED:'待核验'},cooperationLabels:{PENDING:'院方审批中'}}));
vi.mock('../drugremote/SupplierDrugCatalogs',()=>({default:()=>null}));
vi.mock('../AppFeedback',()=>({useFeedback:()=>({notify:{success:vi.fn(),error:vi.fn()}})}));
function mount(element:React.ReactNode){render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}})}>{element}</QueryClientProvider>);}
beforeEach(()=>{sessionStorage.clear();vi.clearAllMocks();vi.mocked(listHospitals).mockResolvedValue({records:[{id:1,code:'LOCAL-A',name:'联调甲院',city:'长沙',level:'三级',contact:'测试',phone:'123',status:'active',cooperationDate:'',identity:{revision:1,insuranceCode:'H43010000001',verificationStatus:'VERIFIED'}},{id:2,code:'LOCAL-B',name:'联调乙院',city:'株洲',level:'二级',contact:'测试',phone:'123',status:'active',cooperationDate:'',identity:{revision:0,verificationStatus:'UNVERIFIED'}}],current:1,size:20,total:2});vi.mocked(cooperationTargets).mockResolvedValue([{hospitalId:1,hospitalName:'联调甲院',hospitalCode:'LOCAL-A',instanceId:'hospital-a',cooperating:false}]);vi.mocked(cooperationRecords).mockResolvedValue([]);});
afterEach(cleanup);
it('blocks a formal hospital without an official institution code instead of accepting its name alone',async()=>{
 mount(<MasterManagement kind="hospital" permissions={['integration:manage']} ownerKey="admin"/>);
 await screen.findByText('联调甲院');fireEvent.click(screen.getByRole('button',{name:'新增医院'}));
 const dialog=within(screen.getByRole('dialog'));fireEvent.change(dialog.getByLabelText('医院名称'),{target:{value:'编码校验样本医院'}});
 fireEvent.click(dialog.getByRole('button',{name:'保存资料'}));
 expect(dialog.getByRole('alert').textContent).toContain('请填写医保机构编码');expect(createHospital).not.toHaveBeenCalled();
 expect(dialog.queryByLabelText('机构编号')).toBeNull();
});
it('rejects a supplier credit code with an incorrect check digit',async()=>{
 vi.mocked(listSuppliers).mockResolvedValue({records:[],total:0,current:1,size:20});
 mount(<MasterManagement kind="supplier" permissions={['integration:manage']} ownerKey="admin"/>);
 fireEvent.click(screen.getByRole('button',{name:'新增供应商'}));const dialog=within(screen.getByRole('dialog'));
 fireEvent.change(dialog.getByLabelText('供应商名称'),{target:{value:'编码校验样本企业'}});
 fireEvent.change(dialog.getByLabelText('统一社会信用代码'),{target:{value:'914301000000000001'}});
 fireEvent.click(dialog.getByRole('button',{name:'保存资料'}));expect(dialog.getByRole('alert').textContent).toContain('校验位正确');
 expect(createSupplier).not.toHaveBeenCalled();
});
it('only permits a testing exception when explicitly marked and explained',async()=>{
 vi.mocked(listSuppliers).mockResolvedValue({records:[],total:0,current:1,size:20});vi.mocked(createSupplier).mockResolvedValue({} as never);
 mount(<MasterManagement kind="supplier" permissions={['integration:manage']} ownerKey="admin"/>);
 fireEvent.click(screen.getByRole('button',{name:'新增供应商'}));const dialog=within(screen.getByRole('dialog'));
 fireEvent.change(dialog.getByLabelText('供应商名称'),{target:{value:'TEST仅供联调企业'}});fireEvent.click(dialog.getByLabelText('测试供应商'));
 fireEvent.click(dialog.getByRole('button',{name:'保存资料'}));expect(createSupplier).not.toHaveBeenCalled();
 expect(dialog.getByRole('alert').textContent).toContain('测试说明');
 await dialog.findByRole('button',{name:'保存资料'});
 fireEvent.change(dialog.getByLabelText('测试说明'),{target:{value:'仅供本机功能测试，不是真实供应商身份'}});
 fireEvent.click(dialog.getByRole('button',{name:'保存资料'}));
 await waitFor(()=>expect(createSupplier).toHaveBeenCalledWith(expect.objectContaining({code:'',identity:expect.objectContaining({testInstitution:true,verificationStatus:'UNVERIFIED'})})));
});
it('does not replace an absent formal institution code with an internal ID in the list',async()=>{
 mount(<MasterManagement kind="hospital" permissions={['integration:manage']} ownerKey="admin"/>);
 await screen.findByText('联调乙院');expect(screen.getByText('待补充机构编码')).toBeTruthy();expect(screen.queryByText('LOCAL-B')).toBeNull();
});
it('can edit legacy hospital rows with null optional contact and city fields',async()=>{vi.mocked(listHospitals).mockResolvedValueOnce({records:[{id:1,code:'TEST-LEGACY',name:'历史医院',level:null,city:null,contact:null,phone:null,status:'active',cooperationDate:null,identity:{revision:0}}],current:1,total:1,size:20} as never);vi.mocked(updateHospital).mockResolvedValue({} as never);mount(<MasterManagement kind="hospital" permissions={['integration:manage']} ownerKey="admin"/>);await screen.findByText('历史医院');fireEvent.click(screen.getByRole('button',{name:'编辑'}));const dialog=within(screen.getByRole('dialog'));expect((dialog.getByLabelText('联系电话') as HTMLInputElement).value).toBe('');fireEvent.change(dialog.getByLabelText('医保机构编码'),{target:{value:'H43010000002'}});fireEvent.click(dialog.getByRole('button',{name:'保存资料'}));await waitFor(()=>expect(updateHospital).toHaveBeenCalledWith(1,expect.objectContaining({city:'',contact:'',phone:'',level:''})));});

it('creates a supplier without sending hospital-only identity fields',async()=>{vi.mocked(listSuppliers).mockResolvedValue({records:[],total:0,current:1,size:20});vi.mocked(createSupplier).mockResolvedValue({} as never);mount(<MasterManagement kind="supplier" permissions={['integration:manage']} ownerKey="admin"/>);await screen.findByText('暂无符合条件的供应商资料。');fireEvent.click(screen.getByRole('button',{name:'新增供应商'}));const dialog=within(screen.getByRole('dialog'));fireEvent.change(dialog.getByLabelText('供应商名称'),{target:{value:'仅供测试企业'}});fireEvent.change(dialog.getByLabelText('统一社会信用代码'),{target:{value:'914301000000000000'}});fireEvent.click(dialog.getByRole('button',{name:'保存资料'}));await waitFor(()=>expect(createSupplier).toHaveBeenCalled());const body=vi.mocked(createSupplier).mock.calls[0]![0];expect(body.identity?.creditCode).toBe('914301000000000000');expect(body.identity?.testInstitution).toBe(false);expect(body.identity).not.toHaveProperty('insuranceCode');});
it('distinguishes official insurance code from institution code and hides formal editing from suppliers',async()=>{mount(<MasterManagement kind="hospital" permissions={['drugs:read']} ownerKey="supplier"/>);await screen.findByText('联调甲院');expect(screen.getByText('H43010000001')).toBeTruthy();expect(screen.queryByText('LOCAL-A')).toBeNull();expect(screen.queryByRole('button',{name:'编辑'})).toBeNull();expect((screen.getByRole('button',{name:'新增医院'}) as HTMLButtonElement).disabled).toBe(true);});
it('queries combined official-code and city conditions instead of silently ignoring the added code filter',async()=>{mount(<MasterManagement kind="hospital" permissions={['integration:manage']} ownerKey="admin"/>);await screen.findByText('联调乙院');fireEvent.change(screen.getByLabelText('官方编码筛选'),{target:{value:'H43010000001'}});fireEvent.change(screen.getByLabelText('城市筛选'),{target:{value:'长沙'}});fireEvent.click(screen.getByRole('button',{name:'查询'}));expect(screen.queryByText('联调乙院')).toBeNull();expect(screen.getByText('联调甲院')).toBeTruthy();});
it('saves official identity together with hospital profile using the actual loaded revision',async()=>{vi.mocked(createHospital).mockResolvedValue({} as never);mount(<MasterManagement kind="hospital" permissions={['integration:manage']} ownerKey="admin"/>);await screen.findByText('联调甲院');fireEvent.click(screen.getByRole('button',{name:'新增医院'}));fireEvent.change(screen.getByLabelText('医院名称'),{target:{value:'仅供测试新院'}});fireEvent.change(within(screen.getByRole('dialog')).getByLabelText('医保机构编码'),{target:{value:'H43010000003'}});fireEvent.click(screen.getByRole('button',{name:'保存资料'}));await waitFor(()=>expect(createHospital).toHaveBeenCalledWith(expect.objectContaining({code:'H43010000003',identity:expect.objectContaining({insuranceCode:'H43010000003',revision:0})})));});
it('keeps the original idempotency key and freezes content after a failed cooperation submission',async()=>{vi.mocked(submitCooperation).mockRejectedValue(new Error('提交结果待核实'));mount(<CooperationDialog supplier={{id:1,name:'测试供应商'}} ownerKey="supplier" canSubmit onClose={()=>{}}/>);await screen.findByText('联调甲院（尚未合作）');fireEvent.change(screen.getByLabelText('申请医院'),{target:{value:'1'}});fireEvent.change(screen.getByLabelText('合作申请说明'),{target:{value:'仅供本机测试合作申请，不用于正式业务'}});fireEvent.change(screen.getByRole('dialog').querySelector('input[type=file]')!,{target:{files:[new File(['%PDF-1.4'],'agreement.pdf',{type:'application/pdf'})]}});fireEvent.click(screen.getByRole('button',{name:'提交院方审批'}));await waitFor(()=>expect(submitCooperation).toHaveBeenCalledTimes(1));fireEvent.click(await screen.findByRole('button',{name:'使用原申请号重试'}));await waitFor(()=>expect(submitCooperation).toHaveBeenCalledTimes(2));expect(vi.mocked(submitCooperation).mock.calls[0]).toEqual(vi.mocked(submitCooperation).mock.calls[1]);expect((screen.getByLabelText('申请医院') as HTMLSelectElement).disabled).toBe(true);});

it('restores the original cooperation body after closing on LAN HTTP without randomUUID',async()=>{
 const originalCrypto=globalThis.crypto;vi.stubGlobal('crypto',{getRandomValues:originalCrypto.getRandomValues.bind(originalCrypto)});
 try{vi.mocked(submitCooperation).mockRejectedValue(new Error('响应丢失'));mount(<CooperationDialog supplier={{id:1,name:'测试供应商'}} ownerKey="lan-owner" canSubmit onClose={()=>{}}/>);await screen.findByText('联调甲院（尚未合作）');fireEvent.change(screen.getByLabelText('申请医院'),{target:{value:'1'}});fireEvent.change(screen.getByLabelText('合作申请说明'),{target:{value:'局域网关闭窗口后仍应保留原申请号和正文'}});fireEvent.change(screen.getByRole('dialog').querySelector('input[type=file]')!,{target:{files:[new File(['%PDF-1.4'],'agreement.pdf',{type:'application/pdf'})]}});fireEvent.click(screen.getByRole('button',{name:'提交院方审批'}));await waitFor(()=>expect(submitCooperation).toHaveBeenCalledTimes(1));const first=vi.mocked(submitCooperation).mock.calls[0];cleanup();mount(<CooperationDialog supplier={{id:1,name:'测试供应商'}} ownerKey="lan-owner" canSubmit onClose={()=>{}}/>);await waitFor(()=>expect((screen.getByRole('button',{name:'使用原申请号重试'}) as HTMLButtonElement).disabled).toBe(false));fireEvent.click(screen.getByRole('button',{name:'使用原申请号重试'}));await waitFor(()=>expect(submitCooperation).toHaveBeenCalledTimes(2));expect(vi.mocked(submitCooperation).mock.calls[1]?.slice(0,3)).toEqual(first?.slice(0,3));expect(vi.mocked(submitCooperation).mock.calls[1]?.[3]).toBeUndefined();expect((screen.getByLabelText('合作申请说明') as HTMLTextAreaElement).disabled).toBe(true);}finally{vi.unstubAllGlobals();}
});
it('locks name and legal identity in ordinary edit for a cooperating company',async()=>{vi.mocked(listSuppliers).mockResolvedValue({records:[{id:1,code:'TEST',name:'测试企业',category:'',city:'',contact:'',phone:'',status:'active',cooperationDate:'',identityLocked:true,identity:{revision:1,creditCode:'TEST-ONLY',testInstitution:true,legalPerson:'测试法人'}}],current:1,size:20,total:1});mount(<MasterManagement kind="supplier" permissions={['integration:manage']} ownerKey="admin"/>);await screen.findByText('测试企业');fireEvent.click(screen.getByRole('button',{name:'编辑'}));expect((screen.getByLabelText('供应商名称') as HTMLInputElement).disabled).toBe(true);expect((screen.getByLabelText('法定代表人') as HTMLInputElement).disabled).toBe(true);expect(screen.getByRole('button',{name:'身份变更',hidden:true})).toBeTruthy();});

it('opens hospital binding directly from the supplier row',async()=>{
 vi.mocked(listSuppliers).mockResolvedValue({records:[{id:1,code:'TEST',name:'测试企业',category:'',city:'',contact:'',phone:'',status:'active',cooperationDate:''}],current:1,size:20,total:1});
 mount(<MasterManagement kind="supplier" permissions={['drugs:read','drugs:submit']} ownerKey="supplier"/>);
 fireEvent.click(await screen.findByRole('button',{name:'绑定医院'}));
 const dialog=within(screen.getByRole('dialog'));
 expect(dialog.getByRole('heading',{name:'测试企业 · 绑定医院'})).toBeTruthy();
 await dialog.findByRole('option',{name:'联调甲院（尚未合作）'});
 expect((dialog.getByLabelText('申请医院') as HTMLSelectElement).value).toBe('');
});

it('submits a changed enterprise identity for the selected supplier',async()=>{
 vi.mocked(listSuppliers).mockResolvedValue({records:[{id:1,code:'TEST',name:'测试企业',category:'',city:'',contact:'',phone:'',status:'active',cooperationDate:'',identityLocked:true}],current:1,size:20,total:1});
 vi.mocked(identityOptions).mockResolvedValue({name:'测试企业',identity:{revision:2,legalPerson:'原法人'},canApply:true,hospitals:[{hospitalId:1,hospitalName:'联调甲院'}]});
 vi.mocked(identityChanges).mockResolvedValue([]);
 vi.mocked(submitIdentityChange).mockResolvedValue({} as never);
 mount(<MasterManagement kind="supplier" permissions={['drugs:read','drugs:submit']} ownerKey="supplier"/>);
 fireEvent.click(await screen.findByRole('button',{name:'身份变更'}));
 const dialog=within(screen.getByRole('dialog'));
 const fill=await dialog.findByRole('button',{name:'填写变更申请'});
 await waitFor(()=>expect((fill as HTMLButtonElement).disabled).toBe(false));
 fireEvent.click(fill);
 fireEvent.change(dialog.getByLabelText('身份变更申请说明'),{target:{value:'仅用于测试的企业法定代表人变更申请'}});
 const submit=dialog.getByRole('button',{name:'提交全部合作医院审批'}) as HTMLButtonElement;
 expect(submit.disabled).toBe(true);
 fireEvent.change(dialog.getByLabelText('变更后法定代表人'),{target:{value:'新法人'}});
 fireEvent.click(submit);
 await waitFor(()=>expect(submitIdentityChange).toHaveBeenCalledWith(1,expect.any(String),{
  name:'测试企业',legalPerson:'新法人',reason:'仅用于测试的企业法定代表人变更申请',expectedRevision:2,
 }));
});

it('lets users click submit and explains missing cooperation details', async () => {
 mount(<CooperationDialog supplier={{id:1,name:'测试供应商'}} ownerKey="supplier" canSubmit onClose={()=>{}} />);
 await screen.findByRole('option',{name:'联调甲院（尚未合作）'});
 const submit=screen.getByRole('button',{name:'提交院方审批'}) as HTMLButtonElement;
 expect(submit.disabled).toBe(false);
 fireEvent.click(submit);
 expect(screen.getByRole('alert').textContent).toContain('选择该医院的供应协议 PDF');
 expect(screen.getByRole('alert').textContent).toContain('填写至少 10 字');
 expect(submitCooperation).not.toHaveBeenCalled();
});

it('saves selected local hospital options in the hospital master', async () => {
 vi.mocked(createHospital).mockResolvedValue({} as never);
 mount(<MasterManagement kind="hospital" permissions={['integration:manage']} ownerKey="admin"/>);
 fireEvent.click(await screen.findByRole('button',{name:'新增医院'}));
 const dialog=within(screen.getByRole('dialog'));
 fireEvent.change(dialog.getByLabelText('医院名称'),{target:{value:'枚举测试医院'}});
 fireEvent.change(dialog.getByLabelText('医保机构编码'),{target:{value:'H33010012345'}});
 fireEvent.change(dialog.getByRole('combobox',{name:'医院等级'}),{target:{value:'三级甲等'}});
 fireEvent.change(dialog.getByRole('combobox',{name:'省份'}),{target:{value:'浙江省'}});
 fireEvent.change(dialog.getByRole('combobox',{name:'医疗机构类别'}),{target:{value:'综合医院'}});
 fireEvent.click(dialog.getByRole('button',{name:'保存资料'}));
 await waitFor(()=>expect(createHospital).toHaveBeenCalledWith(expect.objectContaining({
  level:'三级甲等',identity:expect.objectContaining({province:'浙江省',institutionType:'综合医院'}),
 })));
});

it('shows cooperation table headings when the hospital has no visible suppliers', async () => {
  vi.mocked(hospitalSuppliers).mockResolvedValue([]);
  mount(<MasterManagement kind="hospital" permissions={['integration:manage']} ownerKey="admin" />);
  fireEvent.click((await screen.findAllByRole('button', { name: '合作供应商' }))[0]!);
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByRole('columnheader', { name: '供应商编码' })).toBeTruthy();
  expect(dialog.getByRole('columnheader', { name: '供应商名称' })).toBeTruthy();
  expect(await dialog.findByText('暂无可见合作供应商。')).toBeTruthy();
});
