import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import DrugSyncPanel from './DrugSyncPanel';
import {getDrugSyncSettings,listDrugSyncJobs,scheduleDrug,changeDrugSyncTime,cancelDrugSync,type DrugSyncJob} from '../../services/drugSync';
const {confirm,success}=vi.hoisted(()=>({confirm:vi.fn(),success:vi.fn()}));
vi.mock('../AppFeedback',()=>({useFeedback:()=>({confirm,notify:{success}})}));
vi.mock('../../services/drugSync',()=>({getDrugSyncSettings:vi.fn(),listDrugSyncJobs:vi.fn(),scheduleDrug:vi.fn(),saveDrugSyncSettings:vi.fn(),changeDrugSyncTime:vi.fn(),cancelDrugSync:vi.fn(),resumeDrugSync:vi.fn()}));
const draft={genericName:'TEST SYNC',specification:'TEST',manufacturer:'TEST',purchasePrice:10};
const job:DrugSyncJob={id:'job-0',requestKey:'TEST-SYNC-0',state:'WAITING',dueAt:'2030-01-01 10:00:00',receipt:null,errorCode:null,createdAt:'2026-11-25 10:00:00'};
beforeEach(()=>{vi.resetAllMocks();sessionStorage.clear();vi.mocked(getDrugSyncSettings).mockResolvedValue({defaultDelaySeconds:0,pollSeconds:60});vi.mocked(listDrugSyncJobs).mockResolvedValue([job]);});
afterEach(cleanup);
function wrapper(){const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});return ({children}:{children:React.ReactNode})=><QueryClientProvider client={client}>{children}</QueryClientProvider>;}

it('edits the selected job after paging without scheduling another application',async()=>{
 vi.mocked(listDrugSyncJobs).mockResolvedValue(Array.from({length:21},(_,i)=>({...job,id:`job-${i}`,requestKey:`TEST-SYNC-${i}`})));
 vi.mocked(changeDrugSyncTime).mockResolvedValue({code:'SUCCESS',message:'',data:null});
 render(<DrugSyncPanel embedded instance="hospital" ownerKey="owner" draft={draft} canSubmit/>,{wrapper:wrapper()});
 await screen.findByRole('table',{name:'定时同步任务'});fireEvent.click(screen.getByRole('button',{name:'下一页任务'}));
 const key=await screen.findByText('TEST-SYNC-20');const row=key.closest('tr')!;
 fireEvent.click(within(row).getByRole('button',{name:'调整触发时间'}));
 const dialog=await screen.findByRole('dialog');
 fireEvent.change(within(dialog).getByLabelText('新的触发时间'),{target:{value:'2030-12-25T10:00'}});
 fireEvent.click(within(dialog).getByRole('button',{name:'保存触发时间'}));
 await waitFor(()=>expect(changeDrugSyncTime).toHaveBeenCalledWith('hospital','job-20',new Date('2030-12-25T10:00').toISOString()));
 expect(scheduleDrug).not.toHaveBeenCalled();await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
});

it('cancels only after confirmation and keeps read-only users from task actions',async()=>{
 confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
 vi.mocked(cancelDrugSync).mockResolvedValue({code:'SUCCESS',message:'',data:null});
 const view=render(<DrugSyncPanel embedded instance="hospital" ownerKey="owner" draft={draft} canSubmit/>,{wrapper:wrapper()});
 fireEvent.click(await screen.findByRole('button',{name:'取消触发'}));
 await waitFor(()=>expect(confirm).toHaveBeenCalledTimes(1));expect(cancelDrugSync).not.toHaveBeenCalled();
 await waitFor(()=>expect((screen.getByRole('button',{name:'取消触发'}) as HTMLButtonElement).disabled).toBe(false));
 fireEvent.click(screen.getByRole('button',{name:'取消触发'}));await waitFor(()=>expect(cancelDrugSync).toHaveBeenCalledWith('hospital','job-0'));
 view.rerender(<DrugSyncPanel embedded instance="hospital" ownerKey="owner" draft={draft} canSubmit={false}/>);
 await screen.findByRole('table',{name:'定时同步任务'});
 expect(screen.queryByRole('button',{name:'取消触发'})).toBeNull();expect(screen.queryByRole('button',{name:'调整触发时间'})).toBeNull();
 expect(screen.getByRole('button',{name:'查看任务'})).toBeTruthy();
});

it('keeps an uncertain original key and draft across panel changes',async()=>{
 vi.mocked(scheduleDrug).mockRejectedValueOnce(new Error('TEST RESULT UNCERTAIN')).mockResolvedValueOnce({id:'same-job',requestKey:'same-request'});
 const view=render(<DrugSyncPanel embedded instance="hospital" ownerKey="owner" draft={draft} canSubmit/>,{wrapper:wrapper()});
 const start=await screen.findByRole('button',{name:'按当前药品资料安排提交'});
 await waitFor(()=>expect((start as HTMLButtonElement).disabled).toBe(false));fireEvent.click(start);
 await screen.findByText('TEST RESULT UNCERTAIN');const first=vi.mocked(scheduleDrug).mock.calls[0]!;
 view.rerender(<DrugSyncPanel embedded active={false} instance="hospital" ownerKey="owner" draft={{...draft,genericName:'OTHER DRAFT'}} canSubmit/>);
 view.rerender(<DrugSyncPanel embedded active instance="hospital" ownerKey="owner" draft={{...draft,genericName:'OTHER DRAFT'}} canSubmit/>);
 fireEvent.click(await screen.findByRole('button',{name:'按原请求核实定时任务'}));
 await waitFor(()=>expect(scheduleDrug).toHaveBeenCalledTimes(2));expect(vi.mocked(scheduleDrug).mock.calls[1]).toEqual(first);
 expect(vi.mocked(scheduleDrug).mock.calls[1]?.[2].genericName).toBe('TEST SYNC');
});
