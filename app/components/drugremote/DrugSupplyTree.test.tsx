import type {ComponentProps} from 'react';
import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import DrugSupplyTree from './DrugSupplyTree';
import {ApiError} from '../../lib/api';
import * as api from '../../services/drugSupplies';
import type {SupplyTree} from '../../services/drugSupplies';
vi.mock('../../services/drugSupplies',()=>({readSupplyTree:vi.fn(),createSupplyTree:vi.fn(),saveSupplyDraft:vi.fn(),submitSupply:vi.fn(),refreshSupply:vi.fn(),readSupplyFiles:vi.fn(),readSupplyHistory:vi.fn(),uploadSupplyFile:vi.fn(),downloadSupplyFile:vi.fn(),previewSupplySplit:vi.fn()}));
const feedback=vi.hoisted(()=>({notify:{success:vi.fn(),error:vi.fn()},confirm:vi.fn(async()=>false)}));
vi.mock('../AppFeedback',()=>({useFeedback:()=>feedback}));
afterEach(()=>{cleanup();vi.clearAllMocks();vi.mocked(api.readSupplyTree).mockReset();feedback.confirm.mockResolvedValue(false);});
function fixture(root=true):SupplyTree{return {rootId:root?'root':null,source:{contractVersion:1,sourceHash:'a'.repeat(64),canCreate:true,mode:'NOT_STARTED',unavailableReason:'',order:{purchaseId:'41',purchaseNumber:'CG-TEST',supplierId:'101',supplierName:'测试企业',receivingOrganizationId:'201',receivingOrganizationName:'真实收货机构',currencyCode:'CNY',taxBasis:'TAX_INCLUDED'},limits:{maxDepth:8,maxBatchRows:200,maxTraceCodes:2000,maxFileBytes:131072},items:[{purchaseItemId:'9007199254740993',drugId:'51',drugName:'测试药品',spec:'测试规格',unit:'盒',quantity:100,unitPrice:'10.00',amount:'1000.00',hospitalDrugCode:'YP-TEST',batchRequirement:null,expiryRequirement:'效期≥2个月',rule:{configured:true,revision:1,traceabilityType:'DRUG_TRACE',productionRequired:true,traceRequired:true,codesPerPurchaseUnit:1}}],fileOptions:[{code:'TRACE',label:'逐行追溯文本'}],stateOptions:[{code:'DRAFT',label:'草稿'},{code:'SPLIT',label:'已拆分'},{code:'PENDING',label:'已提交，受理待核实'}]},nodes:root?[{id:'root',parentId:null,number:'GH1',path:'',depth:0,revision:1,state:'DRAFT',scope:{'9007199254740993':100},lines:[],header:{},receipt:null,frozen:null}]:[],progress:root?[{purchaseItemId:'9007199254740993',drugName:'测试药品',unit:'盒',plannedQty:100,submittedQty:0,acceptedSupplyQty:0,pendingAcceptanceQty:0,remainingDraftQty:100}]:[]};}
function show(data:SupplyTree,canWrite=true){vi.mocked(api.readSupplyTree).mockResolvedValue(data);vi.mocked(api.readSupplyFiles).mockResolvedValue([]);const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0},mutations:{retry:false}}});const active=vi.fn();const view=render(<QueryClientProvider client={client}><DrugSupplyTree base="/orders/41" ownerKey="one" canWrite={canWrite} onActiveChange={active}/></QueryClientProvider>);const details=view.container.querySelector('details')!;details.open=true;fireEvent(details,new Event('toggle'));return {view,client,active};}
it('read-only users see a real empty state and cannot generate another supplier root',async()=>{show(fixture(false),false);const button=await screen.findByRole<HTMLButtonElement>('button',{name:'一键生成供货草稿'});expect(button.disabled).toBe(true);expect(api.createSupplyTree).not.toHaveBeenCalled();});
it('legacy receipt orders explicitly preserve the original workflow',async()=>{const data=fixture(false);data.source.canCreate=false;data.source.unavailableReason='此原单已有旧验收入库单，保留历史流程，不自动补造供货树';show(data);await screen.findByText(data.source.unavailableReason);expect((await screen.findByRole<HTMLButtonElement>('button',{name:'一键生成供货草稿'})).disabled).toBe(true);});
it('copies every source scope row into a draft beyond the current display page without inventing dates',async()=>{
 const data=fixture();const original=data.source.items[0]!;for(let n=1;n<25;n++){const id='9007199254741'+String(n).padStart(3,'0');data.source.items.push({...original,purchaseItemId:id,drugId:'51'+n,drugName:'测试药品'+n});data.nodes[0]!.scope[id]=100;}
 vi.mocked(api.saveSupplyDraft).mockResolvedValue(data);show(data);fireEvent.click(await screen.findByRole('button',{name:'填写批次并保存草稿'}));const dialog=within(screen.getByRole('dialog'));fireEvent.click(dialog.getByRole('button',{name:'带入全部可供行'}));expect(dialog.getByLabelText<HTMLInputElement>('批次1生产日期').value).toBe('');expect(dialog.getByLabelText<HTMLInputElement>('批次1有效期').value).toBe('');fireEvent.click(dialog.getByRole('button',{name:'保存供货草稿'}));await waitFor(()=>expect(api.saveSupplyDraft).toHaveBeenCalled());const args=vi.mocked(api.saveSupplyDraft).mock.calls[0]!;expect(args[3].length).toBe(25);expect(args[3].every(line=>line.productionDate===''&&line.expiryDate==='')).toBe(true);expect(api.submitSupply).not.toHaveBeenCalled();
});
it('cancelling formal confirmation does not submit, split or create RK',async()=>{const data=fixture();data.nodes[0]!.lines=[{id:'batch',purchaseItemId:'9007199254740993',quantity:60,batchNo:'BATCH'}];show(data);fireEvent.click(await screen.findByRole('button',{name:'正式提交本次供货'}));await waitFor(()=>expect(feedback.confirm).toHaveBeenCalledWith(expect.objectContaining({title:'正式提交供货单'})));expect(api.submitSupply).not.toHaveBeenCalled();});
it('missing hospital settings allow draft editing while blocking formal submission',async()=>{const data=fixture();data.source.order.receivingOrganizationId=null;data.source.order.receivingOrganizationName=null;data.source.items[0]!.rule={configured:false,revision:0};data.nodes[0]!.lines=[{purchaseItemId:'9007199254740993',quantity:10}];show(data);await screen.findByText('测试药品：院方尚未配置供货字段规则。');expect((screen.getByRole('button',{name:'正式提交本次供货'})as HTMLButtonElement).disabled).toBe(true);expect((screen.getByRole('button',{name:'填写批次并保存草稿'})as HTMLButtonElement).disabled).toBe(false);});
it('partial local submission shows pending acceptance and a clean remainder without a fabricated RK',async()=>{
 const before=fixture();before.nodes[0]!.lines=[{id:'batch',purchaseItemId:'9007199254740993',quantity:60,batchNo:'BATCH'}];const after=fixture();after.nodes[0]!.state='SPLIT';after.nodes.push({...after.nodes[0]!,id:'one',parentId:'root',number:'GH1-1',depth:1,path:'1',state:'PENDING',scope:{'9007199254740993':60},lines:before.nodes[0]!.lines},{...after.nodes[0]!,id:'two',parentId:'root',number:'GH1-2',depth:1,path:'2',state:'DRAFT',scope:{'9007199254740993':40},lines:[],header:{}});after.progress![0]={...after.progress![0]!,submittedQty:60,pendingAcceptanceQty:60,remainingDraftQty:40};feedback.confirm.mockResolvedValue(true);vi.mocked(api.submitSupply).mockResolvedValue(after);show(before);fireEvent.click(await screen.findByRole('button',{name:'正式提交本次供货'}));await screen.findByText('GH1-1',{exact:false});expect(screen.getByText('受理待核实，保留原号')).toBeTruthy();expect(screen.getByText('草稿未建RK')).toBeTruthy();expect(screen.getByText('汇总父单不建RK')).toBeTruthy();expect(api.submitSupply).toHaveBeenCalledTimes(1);
});
it('failed refresh hides stale supply totals rather than displaying old success',async()=>{show(fixture());await screen.findByRole('table',{name:'供货数量守恒'});vi.mocked(api.readSupplyTree).mockRejectedValue(new Error('医院暂不可用'));fireEvent.click(screen.getByRole('button',{name:'刷新供货树'}));await screen.findByRole('alert');expect(screen.queryByRole('table',{name:'供货数量守恒'})).toBeNull();});

function showWorkbench(tree:SupplyTree,props:Partial<ComponentProps<typeof DrugSupplyTree>>={}) {
 vi.mocked(api.readSupplyTree).mockResolvedValue(tree);
 vi.mocked(api.readSupplyFiles).mockResolvedValue([]);
 const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0},mutations:{retry:false}}});
 render(<QueryClientProvider client={client}><DrugSupplyTree base="/orders/41" ownerKey="one" canWrite standalone {...props}/></QueryClientProvider>);
 return client;
}

it('keeps a missing ledger node unselected until an explicit node choice',async()=>{
 const tree=fixture();
 tree.source.order.receivingAddress='中心库房二层';
 showWorkbench(tree,{initialNodeId:'missing'});
 await screen.findByText('中心库房二层');
 expect(screen.getByText(/未找到指定的供货节点/)).toBeTruthy();
 expect(screen.queryByRole('region',{name:'供货节点详情'})).toBeNull();
 expect(screen.queryByRole('table',{name:'供货单递归树'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'供货分支'}));
 const branches=within(screen.getByRole('region',{name:'供货分支'}));
 fireEvent.click(branches.getByRole('button',{name:'查看节点 GH1'}));
 await screen.findByRole('region',{name:'供货节点详情'});
 expect(screen.queryByRole('region',{name:'供货分支'})).toBeNull();
 expect(screen.getByRole('region',{name:'供货节点详情'})).toBeTruthy();
});

it('keeps the purchase lines and operation history in panels within the workbench',async()=>{
 vi.mocked(api.readSupplyHistory).mockResolvedValue({content:[],totalElements:0});
 showWorkbench(fixture());
 const detail=await screen.findByRole('button',{name:'采购单明细'});
 expect(screen.queryByRole('table',{name:'原采购行及已保存供货范围'})).toBeNull();
 expect(api.readSupplyHistory).not.toHaveBeenCalled();
 fireEvent.click(detail);
 const purchase=within(screen.getByRole('region',{name:'采购单明细'}));
 expect(purchase.getByRole('table',{name:'原采购行及已保存供货范围'})).toBeTruthy();
 expect(purchase.getByText('测试药品')).toBeTruthy();
 fireEvent.click(detail);
 fireEvent.click(screen.getByRole('button',{name:'查看供货历史'}));
 const history=within(screen.getByRole('region',{name:'供货历史'}));
 expect(await history.findByText('暂无供货历史。')).toBeTruthy();
});

it('shows the original drug immediately and saves actual supply quantity with both shipping dates',async()=>{
 const tree=fixture();
 tree.source.fileOptions.push({code:'DELIVERY',label:'随货单'});
 vi.mocked(api.saveSupplyDraft).mockResolvedValue(tree);
 showWorkbench(tree);
 const editor=within(await screen.findByRole('region',{name:'编辑供货草稿'}));
 expect(editor.getByText('测试药品')).toBeTruthy();
 expect(editor.getByLabelText<HTMLInputElement>('批次1数量').value).toBe('100');
 fireEvent.change(editor.getByLabelText('批次1数量'),{target:{value:'6'}});
 const shipping=within(editor.getByRole('region',{name:'运输信息与随货单'}));
 expect(shipping.getByRole('button',{name:'上传随货单'})).toBeTruthy();
 fireEvent.change(shipping.getByLabelText('预计发货日期'),{target:{value:'2026-12-04'}});
 fireEvent.change(shipping.getByLabelText('实际发货日期'),{target:{value:'2026-12-05'}});
 fireEvent.click(editor.getByRole('button',{name:'保存草稿'}));
 await waitFor(()=>expect(vi.mocked(api.saveSupplyDraft).mock.calls[0]?.[2]).toMatchObject({
  estimatedShipDate:'2026-12-04',actualShipDate:'2026-12-05',
 }));
 expect(vi.mocked(api.saveSupplyDraft).mock.calls[0]?.[3]).toMatchObject([{quantity:6}]);
});

it('selects today independently for both shipping dates',async()=>{
 const tree=fixture();
 showWorkbench(tree);
 const today=new Intl.DateTimeFormat('sv-SE').format(new Date());
 for(const label of ['预计发货日期','实际发货日期']){
  const input=await screen.findByLabelText<HTMLInputElement>(label);
  fireEvent.change(input,{target:{value:'2024-01-01'}});
  fireEvent.click(screen.getByRole('button',{name:`选择${label}`}));
  const calendar=screen.getByRole('group',{name:label});
  fireEvent.click(within(calendar).getByRole('button',{name:'今天'}));
  expect(input.value).toBe(today);
  expect(screen.queryByRole('group',{name:label})).toBeNull();
 }
});

it('opens the draft editor directly in the workbench',async()=>{
 const tree=fixture();
 showWorkbench(tree,{autoEditDraft:true,initialNodeId:tree.rootId!});
 const editor=within(await screen.findByRole('region',{name:'编辑供货草稿'}));
 expect(editor.getByLabelText('批次1数量')).toBeTruthy();
 expect(screen.queryByRole('dialog')).toBeNull();
});

it('defaults every missing purchase row in a partially saved draft, including later pages',async()=>{
 const tree=fixture();
 const original=tree.source.items[0]!;
 const node=tree.nodes[0]!;
 node.revision=2;
 node.lines=[{purchaseItemId:original.purchaseItemId,quantity:6}];
 for(let number=2;number<=25;number++){
  const purchaseItemId=String(number);
  tree.source.items.push({...original,purchaseItemId,quantity:number,rule:{...original.rule,traceRequired:false}});
  node.scope[purchaseItemId]=number;
 }
 vi.mocked(api.saveSupplyDraft).mockResolvedValue(tree);
 showWorkbench(tree);
 const editor=within(await screen.findByRole('region',{name:'编辑供货草稿'}));
 expect(editor.getByLabelText<HTMLInputElement>('批次1数量').value).toBe('6');
 expect(editor.getByLabelText<HTMLInputElement>('批次2数量').value).toBe('2');
 expect(editor.getAllByRole('button',{name:'取消本次供货'})).toHaveLength(20);
 expect(within(editor.getByLabelText('批次2数量').closest('tr')!).queryByRole('button',{name:'上传追溯文本附件'})).toBeNull();
 fireEvent.click(editor.getByRole('button',{name:'批次下一页'}));
 expect(editor.getByLabelText<HTMLInputElement>('批次25数量').value).toBe('25');
 fireEvent.change(editor.getByLabelText('批次24数量'),{target:{value:'7'}});
 fireEvent.click(editor.getAllByRole('button',{name:'取消本次供货'})[4]!);
 expect(editor.getByLabelText<HTMLInputElement>('批次25数量').value).toBe('0');
 fireEvent.click(editor.getByRole('button',{name:'保存草稿'}));
 await waitFor(()=>expect(api.saveSupplyDraft).toHaveBeenCalled());
 expect(vi.mocked(api.saveSupplyDraft).mock.calls[0]![3].map(line=>line.quantity)).toEqual([6,
  ...Array.from({length:22},(_,index)=>index+2),7,0]);
});

it('shows required traceability and attachments on the batch without an expand action',async()=>{
 const tree=fixture();
 tree.nodes[0]!.lines=[{purchaseItemId:tree.source.items[0]!.purchaseItemId,quantity:5,
  batchNo:'B1',productionDate:'2026-12-03',expiryDate:'2027-12-31'}];
 showWorkbench(tree);
 const editor=within(await screen.findByRole('region',{name:'编辑供货草稿'}));
 const batch=within(editor.getByLabelText('批次1数量').closest('tr')!);
 expect(batch.queryByRole('button',{name:'上传追溯文本附件'})).toBeNull();
 expect(editor.getByLabelText<HTMLInputElement>('批次1数量').value).toBe('5');
 expect(editor.queryByRole('columnheader',{name:'追溯码 / UDI'})).toBeNull();
 expect(batch.queryByRole('textbox',{name:'追溯码（每行一个实物码）'})).toBeNull();
 expect(editor.queryByRole('button',{name:'追溯与附件'})).toBeNull();
});

it('preserves delivery and non-drug trace attachment behavior',async()=>{
 const tree=fixture();
 tree.source.items[0]!.rule.traceabilityType='UDI';
 tree.source.fileOptions.push({code:'DELIVERY',label:'随货单'});
 const delivery=new File(['%PDF-1.4'],'delivery.pdf',{type:'application/pdf'});
 const trace=new File(['12345678901234567890'],'trace.txt',{type:'text/plain'});
 const files=[{id:'delivery-1',kind:'DELIVERY',name:delivery.name,contentType:delivery.type,byteSize:delivery.size,sha256:'a'.repeat(64)},
  {id:'trace-1',kind:'TRACE',name:trace.name,contentType:trace.type,byteSize:trace.size,sha256:'b'.repeat(64)}];
 vi.mocked(api.uploadSupplyFile).mockImplementation(async(_base,_node,_file,kind)=>files.find(file=>file.kind===kind)!);
 vi.mocked(api.saveSupplyDraft).mockResolvedValue(tree);
 showWorkbench(tree);
 vi.mocked(api.readSupplyFiles).mockResolvedValue(files);
 const editor=within(await screen.findByRole('region',{name:'编辑供货草稿'}));
 const shipping=within(editor.getByRole('region',{name:'运输信息与随货单'}));
 const batch=within(editor.getByLabelText('批次1数量').closest('tr')!);
 fireEvent.change(shipping.getByLabelText('选择随货单'),{target:{files:[delivery]}});
 await shipping.findByRole('button',{name:'delivery.pdf'});
 fireEvent.change(batch.getByLabelText('选择追溯文本附件'),{target:{files:[trace]}});
 await batch.findByRole('button',{name:'trace.txt'});
 expect(api.uploadSupplyFile).toHaveBeenCalledWith('/orders/41/supply-tree',tree.nodes[0],delivery,'DELIVERY',131072);
 expect(api.uploadSupplyFile).toHaveBeenCalledWith('/orders/41/supply-tree',tree.nodes[0],trace,'TRACE',131072);
 fireEvent.click(editor.getByRole('button',{name:'保存草稿'}));
 await waitFor(()=>expect(api.saveSupplyDraft).toHaveBeenCalledWith('/orders/41/supply-tree',tree.nodes[0],
  expect.objectContaining({deliveryFileId:'delivery-1'}),[expect.objectContaining({traceFileId:'trace-1'})]));
});

it('locates an invalid batch on another page and does not save it',async()=>{
 const tree=fixture();
 const purchaseItemId=tree.source.items[0]!.purchaseItemId;
 tree.nodes[0]!.lines=Array.from({length:25},()=>({purchaseItemId,quantity:1}));
 showWorkbench(tree);
 const editor=within(await screen.findByRole('region',{name:'编辑供货草稿'}));
 fireEvent.click(editor.getByRole('button',{name:'批次下一页'}));
 fireEvent.change(editor.getByLabelText('批次21数量'),{target:{value:'-1'}});
 fireEvent.click(editor.getByRole('button',{name:'批次上一页'}));
 fireEvent.click(editor.getByRole('button',{name:'保存草稿'}));
 expect(within(editor.getByLabelText('批次21数量').closest('tr')!).getByRole('alert').textContent).toContain('供货数量');
 expect(editor.getByLabelText('批次21数量')).toBeTruthy();
 expect(api.saveSupplyDraft).not.toHaveBeenCalled();
});

it('requires a fresh saved revision preview, then submits that node once',async()=>{
 const tree=fixture();
 const node=tree.nodes[0]!;
 node.revision=2;
 node.lines=[{purchaseItemId:tree.source.items[0]!.purchaseItemId,quantity:60,batchNo:'BATCH',productionDate:'2026-01-01',expiryDate:'2029-01-01',traceFileId:'uploaded'}];
 const result={revision:2,split:true,canSubmit:true,actualNumber:'GH1-1',remainingNumber:'GH1-2',amount:'600.00',currencyCode:'CNY' as const,items:[{purchaseItemId:node.lines[0]!.purchaseItemId,unit:'盒',actualQty:60,remainingQty:40}]};
 vi.mocked(api.previewSupplySplit).mockRejectedValueOnce(new ApiError('供货节点已更新，请刷新原树',409)).mockResolvedValueOnce(result);
 vi.mocked(api.submitSupply).mockResolvedValue({...tree,nodes:[{...node,revision:3,state:'PENDING'}]});
 showWorkbench(tree,{initialTree:tree});
 fireEvent.click(screen.getByRole('button',{name:'预览本次供货'}));
 await screen.findByText(/当前供货单已由其他操作更新/);
 expect(screen.getByRole<HTMLButtonElement>('button',{name:'预览本次供货'}).disabled).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'刷新供货单'}));
 await waitFor(()=>expect(screen.getByRole<HTMLButtonElement>('button',{name:'预览本次供货'}).disabled).toBe(false));
 fireEvent.click(screen.getByRole('button',{name:'预览本次供货'}));
 const preview=within(await screen.findByRole('region',{name:'预览本次供货'}));
 expect(preview.getByText('GH1-1')).toBeTruthy();
 expect(preview.getByText('GH1-2')).toBeTruthy();
 expect(preview.getByText('40 盒')).toBeTruthy();
 expect(api.submitSupply).not.toHaveBeenCalled();
 fireEvent.click(preview.getByRole('button',{name:'确认提交'}));
 await waitFor(()=>expect(api.submitSupply).toHaveBeenCalledExactlyOnceWith('/orders/41/supply-tree',node));
 expect(feedback.confirm).not.toHaveBeenCalled();
});

it('shows an invalid expiry beside the batch input and clears it after correction',async()=>{
 const tree=fixture();
 tree.nodes[0]!.lines=[{purchaseItemId:tree.source.items[0]!.purchaseItemId,quantity:1,productionDate:'2026-12-09',expiryDate:'2026-12-09'}];
 showWorkbench(tree);
 const editor=within(await screen.findByRole('region',{name:'编辑供货草稿'}));
 const expiry=editor.getByLabelText('批次1有效期');
 expect(expiry.getAttribute('aria-invalid')).toBe('true');
 expect(editor.getByRole('alert').textContent).toBe('实物效期须晚于生产日期');
 fireEvent.change(expiry,{target:{value:'2027-12-09'}});
 expect(expiry.getAttribute('aria-invalid')).toBeNull();
 expect(editor.queryByRole('alert')).toBeNull();
});

it('keeps the preview open and shows the hospital rejection beside confirmation',async()=>{
 const tree=fixture();
 const node=tree.nodes[0]!;
 node.lines=[{purchaseItemId:tree.source.items[0]!.purchaseItemId,quantity:60,batchNo:'BATCH',productionDate:'2026-01-01',expiryDate:'2029-01-01',traceFileId:'uploaded'}];
 vi.mocked(api.previewSupplySplit).mockResolvedValue({revision:1,split:true,canSubmit:true,actualNumber:'GH1-1',remainingNumber:'GH1-2',amount:'600.00',currencyCode:'CNY',items:[]});
 vi.mocked(api.submitSupply).mockRejectedValueOnce(new ApiError('追溯码数须等于本批次数量',400));
 showWorkbench(tree,{initialTree:tree});
 fireEvent.click(screen.getByRole('button',{name:'预览本次供货'}));
 const preview=within(await screen.findByRole('region',{name:'预览本次供货'}));
 fireEvent.click(preview.getByRole('button',{name:'确认提交'}));
 expect((await preview.findByRole('alert')).textContent).toContain('追溯码数须等于本批次数量');
 expect(preview.getByRole('button',{name:'返回草稿'})).toBeTruthy();
 expect(api.submitSupply).toHaveBeenCalledExactlyOnceWith('/orders/41/supply-tree',node);
});

it('previews and submits the saved revision when an earlier read finishes after saving',async()=>{
 const tree=fixture();
 const node=tree.nodes[0]!;
 node.lines=[{purchaseItemId:tree.source.items[0]!.purchaseItemId,quantity:60,batchNo:'BEFORE',productionDate:'2026-01-01',expiryDate:'2029-01-01',traceFileId:'uploaded'}];
 const saved={...node,revision:2,lines:[{...node.lines[0]!,batchNo:'AFTER'}]};
 const updated={...tree,nodes:[saved]};
 vi.mocked(api.saveSupplyDraft).mockResolvedValue(updated);
 vi.mocked(api.previewSupplySplit).mockResolvedValue({revision:2,split:true,canSubmit:true,actualNumber:'GH1-1',remainingNumber:'GH1-2',amount:'600.00',currencyCode:'CNY',items:[]});
 vi.mocked(api.submitSupply).mockResolvedValue({...tree,nodes:[{...saved,revision:3,state:'PENDING'}]});
 const client=showWorkbench(tree);
 const editor=within(await screen.findByRole('region',{name:'编辑供货草稿'}));
 fireEvent.change(editor.getByLabelText('批次1批号'),{target:{value:'AFTER'}});
 let finishRead!: (value:SupplyTree)=>void;
 vi.mocked(api.readSupplyTree).mockImplementationOnce(()=>new Promise(resolve=>{finishRead=resolve;}));
 act(()=>{void client.refetchQueries({queryKey:['drug-supply-tree']});});
 await waitFor(()=>expect(finishRead).toBeTypeOf('function'));
 fireEvent.click(editor.getByRole('button',{name:'保存草稿'}));
 await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
 await act(async()=>{finishRead(tree);});
 expect(client.getQueryData<SupplyTree>(['drug-supply-tree','/orders/41/supply-tree','one'])?.nodes[0]?.revision).toBe(2);
 const previewButton=await screen.findByRole('button',{name:'预览本次供货'});
 fireEvent.click(previewButton);
 await waitFor(()=>expect(api.previewSupplySplit).toHaveBeenCalledWith('/orders/41/supply-tree',saved));
 const preview=within(await screen.findByRole('region',{name:'预览本次供货'}));
 fireEvent.click(preview.getByRole('button',{name:'确认提交'}));
 await waitFor(()=>expect(api.submitSupply).toHaveBeenCalledExactlyOnceWith('/orders/41/supply-tree',saved));
});

it('keeps a restored unknown draft editable and rechecks its original purchase',async()=>{
 const unknown=fixture();
 unknown.source.canCreate=false;
 unknown.source.logisticsStatus='SENT';
 unknown.sourceUnavailable=true;
 unknown.nodes[0]!.lines=[{purchaseItemId:unknown.source.items[0]!.purchaseItemId,quantity:5,batchNo:'SAVED'}];
 const confirmed={...unknown,sourceUnavailable:false,source:{...unknown.source,canCreate:true,decision:'CONFIRMED'}};
 const recheck=vi.fn(async()=>({replyState:'CONFIRMED' as const,supplyTree:confirmed}));
 const guard: {current: (()=>Promise<boolean>) | null}={current:null};
 showWorkbench(unknown,{onRecheckAcceptance:recheck,workbenchGuard:guard});
 await screen.findByText('接单结果待核实，当前草稿已保留。');
 expect(screen.getByText(/原采购单暂时无法读取/)).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'采购单明细'}));
 const savedPurchase=within(screen.getByRole('region',{name:'采购单明细'}));
 expect(savedPurchase.getByText('SAVED')).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'采购单明细'}));
 expect(screen.getByRole<HTMLButtonElement>('button',{name:'预览本次供货'}).disabled).toBe(true);
 const editor=within(await screen.findByRole('region',{name:'编辑供货草稿'}));
 fireEvent.change(editor.getByLabelText('批次1批号'),{target:{value:'UNSAVED'}});
 act(()=>{void guard.current?.();});
 const discard=within(await screen.findByRole('group',{name:'未保存的修改'}));
 expect(screen.queryByRole('dialog')).toBeNull();
 fireEvent.click(discard.getByRole('button',{name:'继续编辑'}));
 expect(editor.getByLabelText<HTMLInputElement>('批次1批号').value).toBe('UNSAVED');
 fireEvent.click(screen.getByRole('button',{name:'核对接单结果'}));
 await waitFor(()=>expect(screen.getByRole<HTMLButtonElement>('button',{name:'预览本次供货'}).disabled).toBe(false));
 expect(recheck).toHaveBeenCalledTimes(1);
});
