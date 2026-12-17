import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import {render,screen,fireEvent,cleanup} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {listSupplierDrugHospitals} from '../../services/suppliers';
import SupplierDrugCatalogs from './SupplierDrugCatalogs';
vi.mock('../../services/suppliers',()=>({listSupplierDrugHospitals:vi.fn()}));
vi.mock('../DrugRemoteManagement',()=>({default:({initialInstance,allowedInstances}:{initialInstance:string;allowedInstances:string[]})=><p>目录范围：{initialInstance} / {allowedInstances.join(',')}</p>}));
vi.mock('./DrugMasterLinkSettings',()=>({default:()=>null}));
afterEach(cleanup);beforeEach(()=>vi.resetAllMocks());
function mount(){render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}})}><SupplierDrugCatalogs supplier={{id:1,name:'测试供应商'}} permissions={['drugs:read']} ownerKey="test" onClose={()=>{}}/></QueryClientProvider>);}
it('switches the same supplier between hospitals without reusing the previous scope',async()=>{
 vi.mocked(listSupplierDrugHospitals).mockResolvedValue([{hospitalId:1,hospitalCode:'A',hospitalName:'医院A',instanceId:'a',remoteSupplierId:10,canRead:true},{hospitalId:2,hospitalCode:'B',hospitalName:'医院B',instanceId:'b',remoteSupplierId:20,canRead:true}]);mount();
 fireEvent.click(await screen.findByRole('button',{name:'医院A'}));await screen.findByText('目录范围：a / a');
 fireEvent.click(screen.getByRole('button',{name:'医院B'}));await screen.findByText('目录范围：b / b');expect(screen.queryByText('目录范围：a / a')).toBeNull();
});
it('does not equate a cooperation hospital relation with drug access',async()=>{
 vi.mocked(listSupplierDrugHospitals).mockResolvedValue([{hospitalId:1,hospitalCode:'A',hospitalName:'医院A',instanceId:'a',remoteSupplierId:10,canRead:false}]);mount();fireEvent.click(await screen.findByRole('button',{name:'医院A'}));await screen.findByText(/合作医院关系本身不代表药品授权/);expect(screen.queryByText(/目录范围/)).toBeNull();
});
