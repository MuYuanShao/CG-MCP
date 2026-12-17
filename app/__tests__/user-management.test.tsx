import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import UserManagement from '../components/UserManagement';
import { requestJson } from '../lib/api';

vi.mock('../lib/api', () => ({ requestJson: vi.fn() }));
vi.mock('../components/AppFeedback', () => ({ useFeedback: () => ({ notify: vi.fn() }) }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('requires confirmation and only deletes the visible selected users', async () => {
  const users = ['first','second'].map((username,index)=>({id:index+1,username,realName:username,status:1,supplierId:9,supplierName:'供应商甲'}));
  vi.mocked(requestJson).mockImplementation(async path=>({data:path==='/users'?users:[]}));
  render(<QueryClientProvider client={new QueryClient()}><UserManagement ownerKey="admin" permissions={['users:delete','users:resetPassword']}/></QueryClientProvider>);
  await screen.findByLabelText('选择 first');
  const reset = screen.getByRole<HTMLButtonElement>('button',{name:'重置密码'});
  expect(reset.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('选择 first'));
  expect(reset.disabled).toBe(false);
  fireEvent.click(screen.getByLabelText('选择 second'));
  expect(reset.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('搜索用户'),{target:{value:'second'}});
  fireEvent.click(screen.getByLabelText('全选查询结果'));
  fireEvent.click(screen.getByRole('button',{name:'批量删除'}));
  expect(vi.mocked(requestJson).mock.calls.some(([,init])=>init?.method==='DELETE')).toBe(false);
  fireEvent.click(screen.getByRole('button',{name:'确认删除'}));
  await waitFor(()=>expect(requestJson).toHaveBeenCalledWith('/users',{method:'DELETE',body:'{"ids":[2]}'}));
});

it('blocks mismatched passwords and sends the exact matching password once', async () => {
  vi.mocked(requestJson).mockImplementation(async path=>({data:path==='/users/suppliers'?[{id:9,name:'测试供应商'}]:path==='/users/roles'?[{id:'21',name:'证照申报员'}]:[]}));
  render(<QueryClientProvider client={new QueryClient()}><UserManagement ownerKey="admin" permissions={['users:create','users:assignRole']}/></QueryClientProvider>);
  fireEvent.click(screen.getByRole('button',{name:'新增用户'}));
  const dialog=within(screen.getByRole('dialog'));
  await dialog.findByRole('option',{name:'测试供应商'});
  await dialog.findByRole('option',{name:'证照申报员'});
  for(const [label,value] of Object.entries({
    用户名:'联调用户',姓名:'联调用户',手机号:'13800000000',所属供应商:'9',角色:'21',初始密码:' Test!123 ',确认密码:'Test!123',
  })) fireEvent.change(dialog.getByLabelText(label),{target:{value}});
  fireEvent.click(dialog.getByRole('button',{name:'确认保存'}));
  expect(dialog.getByRole('alert').textContent).toContain('两次输入的密码不一致');
  expect(vi.mocked(requestJson).mock.calls.some(([,init])=>init?.method==='POST')).toBe(false);
  fireEvent.change(dialog.getByLabelText('确认密码'),{target:{value:' Test!123 '}});
  fireEvent.click(dialog.getByRole('button',{name:'确认保存'}));
  await waitFor(()=>expect(requestJson).toHaveBeenCalledWith('/users',{
    method:'POST',body:JSON.stringify({username:'联调用户',password:' Test!123 ',profile:{
      realName:'联调用户',phone:'13800000000',email:'',remark:'',supplierId:9,status:1,
    },roleId:'21'}),
  }));
});
