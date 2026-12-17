import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { requestJson } from '../../lib/api';
import DrugMasterLinkSettings from './DrugMasterLinkSettings';
vi.mock('../../lib/api', () => ({ requestJson: vi.fn() }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });
const state = { hospital: null, suppliers: [], accounts: [], hospitalOptions: [{ id: 10, name: '联调医院', code: 'H-LOCAL' }], supplierOptions: [{ id: 20, name: '联调供应商', code: 'S-LOCAL' }] };
function mount() { render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><DrugMasterLinkSettings instance="local" /></QueryClientProvider>); }
it('saves explicit different system IDs and displays the returned account chain', async () => {
  vi.mocked(requestJson).mockResolvedValueOnce({ data: state }).mockResolvedValueOnce({ data: { ...state,
    hospital: { ...state.hospitalOptions[0], status: 1, deleted: 0 }, suppliers: [{ localSupplierId: 20, remoteSupplierId: 30, name: '联调供应商', code: 'S-LOCAL' }],
    accounts: [{ id: 99, username: 'testAccount', remoteSupplierId: 30, localSupplierId: 20, supplierName: '联调供应商', enabled: true }] } });
  mount(); await screen.findByRole('option', { name: '联调医院（H-LOCAL）' });
  fireEvent.change(screen.getByLabelText('MCP 医院'), { target: { value: '10' } });
  fireEvent.change(screen.getByLabelText('MCP 供应商'), { target: { value: '20' } });
  fireEvent.change(screen.getByLabelText('SPD-Z 供应商名单 ID'), { target: { value: '30' } });
  fireEvent.click(screen.getByRole('button', { name: '保存主数据关联' }));
  await screen.findByText(/testAccount → 联调供应商 → SPD-Z ID 30/);
  expect(requestJson).toHaveBeenLastCalledWith('/spd-instances/local/drug-master-links', { method: 'PUT', body: JSON.stringify({ hospitalId: 10, localSupplierId: 20, remoteSupplierId: 30 }) });
  expect((screen.getByLabelText('MCP 医院') as HTMLSelectElement).disabled).toBe(true);
});
it('shows server conflicts and does not report a successful association', async () => {
  vi.mocked(requestJson).mockResolvedValueOnce({ data: state }).mockRejectedValueOnce(new Error('供应商已存在不同的编码映射，不能直接覆盖'));
  mount(); await screen.findByRole('option', { name: '联调医院（H-LOCAL）' });
  fireEvent.change(screen.getByLabelText('MCP 医院'), { target: { value: '10' } });
  fireEvent.change(screen.getByLabelText('MCP 供应商'), { target: { value: '20' } });
  fireEvent.change(screen.getByLabelText('SPD-Z 供应商名单 ID'), { target: { value: '30' } });
  fireEvent.click(screen.getByRole('button', { name: '保存主数据关联' }));
  expect((await screen.findByRole('alert')).textContent).toContain('不能直接覆盖');
  expect(screen.queryByRole('status')).toBeNull();
});

it('requires confirmation before unlinking the selected supplier mapping', async () => {
  const hospital={...state.hospitalOptions[0]!,status:1,deleted:0};
  vi.mocked(requestJson).mockResolvedValueOnce({data:{...state,hospital,suppliers:[
    {localSupplierId:20,remoteSupplierId:30,name:'联调供应商',code:'S-LOCAL'},
  ]}}).mockResolvedValue({data:{...state,hospital}});
  mount();
  fireEvent.click(await screen.findByRole('button',{name:'解除供应商关联'}));
  expect(requestJson).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button',{name:'确认解除'}));
  await screen.findByText('主数据关联已解除。');
  expect(requestJson).toHaveBeenCalledWith('/spd-instances/local/drug-master-links/suppliers/20?remoteSupplierId=30',{method:'DELETE'});
});
