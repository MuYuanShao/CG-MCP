import {expect,it,vi} from 'vitest';
import {requestJson} from '../lib/api';
import {listPendingSupplierReturns} from './drugRemote';

vi.mock('../lib/api',()=>({requestJson:vi.fn()}));

it('finds a pending return on a later page and excludes signed returns',async()=>{
  vi.mocked(requestJson)
    .mockResolvedValueOnce({data:{page:0,size:1,totalElements:2,content:[{id:1,status:'SIGNED'}]}} as never)
    .mockResolvedValueOnce({data:{page:1,size:1,totalElements:2,content:[{id:2,status:'SHIPPED'}]}} as never);
  await expect(listPendingSupplierReturns('hospital-a')).resolves.toEqual([{id:2,status:'SHIPPED'}]);
  expect(requestJson).toHaveBeenLastCalledWith('/spd-instances/hospital-a/drugs/returns?page=1&keyword=',expect.any(Object));
});
