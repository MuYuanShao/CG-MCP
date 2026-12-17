import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import '@testing-library/jest-dom/vitest';
import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import DrugCodeMappingPanel from './DrugCodeMappingPanel';
import {getDrugCodeMappings,getDrugCodeMappingHistory} from '../../services/drugRemote';
import {ApiError} from '../../lib/api';
vi.mock('../../services/drugRemote',()=>({getDrugCodeMappings:vi.fn(),getDrugCodeMappingHistory:vi.fn()}));
const codes={traceCode:null,gtin:null,nationalDrugCode:null,nmpaDrugId:null,insuranceCode:null};
const first={...codes,id:1,mappingId:10,drugId:46,version:1,status:'ACTIVE',insuranceCode:'00000001',nonInsurance:false,changeReason:'测试变更原因',operatorId:'TEST-OPERATOR'};
beforeEach(()=>{vi.resetAllMocks();vi.mocked(getDrugCodeMappings).mockResolvedValue([{...codes,id:10,drugId:46,version:2,nonInsurance:false,status:'ACTIVE',traceCode:'00000000',changeReason:'当前变更原因',conflictStatus:'NONE'}]);vi.mocked(getDrugCodeMappingHistory).mockImplementation(async(_,__,page)=>({content:[{...first,id:page+1,version:page+1}],totalElements:21,page,size:20}));});
afterEach(cleanup);
async function mount(){render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}})}><DrugCodeMappingPanel instance="hospital" id={46} ownerKey="supplier"/></QueryClientProvider>);await screen.findByText('当前变更原因');}
it('loads complete mapping fields and opens history lazily with bounded pages',async()=>{
 await mount();expect(getDrugCodeMappingHistory).not.toHaveBeenCalled();expect(screen.getByText('00000000')).toBeTruthy();expect(screen.getByText('否')).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'查看编码历史'}));await screen.findByText('TEST-OPERATOR');expect(screen.getByText('00000001')).toBeTruthy();expect(screen.getByRole('button',{name:'上一页编码历史'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'下一页编码历史'}));await waitFor(()=>expect(getDrugCodeMappingHistory).toHaveBeenLastCalledWith('hospital',46,1,expect.any(AbortSignal)));await screen.findByText('历史共 21 条，第 2 页');expect(screen.getByRole('button',{name:'下一页编码历史'})).toBeDisabled();
});
it('hides cached mappings and history after authorization is revoked',async()=>{
 await mount();fireEvent.click(screen.getByRole('button',{name:'查看编码历史'}));await screen.findByText('TEST-OPERATOR');vi.mocked(getDrugCodeMappingHistory).mockRejectedValue(new ApiError('权限已撤销',403));
 fireEvent.click(screen.getByRole('button',{name:'刷新编码及历史'}));await screen.findByText(/当前品规或编码历史无权访问/);expect(screen.queryByText('当前变更原因')).toBeNull();expect(screen.queryByText('TEST-OPERATOR')).toBeNull();
});
it('shows an actionable read error and empty history without inventing codes',async()=>{
 vi.mocked(getDrugCodeMappings).mockResolvedValue([]);vi.mocked(getDrugCodeMappingHistory).mockRejectedValueOnce(new Error('医院网络超时')).mockResolvedValue({content:[],totalElements:0,page:0,size:20});
 render(<QueryClientProvider client={new QueryClient()}><DrugCodeMappingPanel instance="hospital" id={46} ownerKey="supplier"/></QueryClientProvider>);await screen.findByText(/暂无已维护的编码映射/);fireEvent.click(screen.getByRole('button',{name:'查看编码历史'}));await screen.findByText(/医院网络超时/);fireEvent.click(screen.getByRole('button',{name:'刷新编码及历史'}));await screen.findByText('暂无编码版本历史。');
});
