import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CategoryManagement from '../components/CategoryManagement';
import HospitalManagement from '../components/HospitalManagement';
import ProductManagement from '../components/ProductManagement';
import { requestJson } from '../lib/api';
import { listSuppliers } from '../services/suppliers';
import { listInventoryLedger } from '../services/inventory';
import { listRefunds } from '../services/refunds';

vi.mock('../lib/api', () => ({ requestJson: vi.fn() }));
vi.mock('../components/AppFeedback', () => ({ useFeedback: () => ({
  notify: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  confirm: vi.fn().mockResolvedValue(true),
}) }));

afterEach(() => { cleanup(); vi.resetAllMocks(); });
function mount(element: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{element}</QueryClientProvider>);
}

describe('分类与列表接口回归', () => {
  it('creates a category from the popup and displays the refreshed server record', async () => {
    const category = { id: 9, categoryName: 'AB实际分类', sortOrder: 2 };
    vi.mocked(requestJson).mockResolvedValueOnce({ data: [] })
      .mockResolvedValueOnce({ data: category }).mockResolvedValue({ data: [category] });
    mount(<CategoryManagement canManage />);
    await screen.findByText(/暂无分类数据/);
    fireEvent.click(screen.getByRole('button', { name: '新增' }));
    fireEvent.change(screen.getByPlaceholderText('请输入分类名称'), { target: { value: category.categoryName } });
    fireEvent.change(screen.getByPlaceholderText('请输入排序值'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await screen.findByText(category.categoryName);
    expect(requestJson).toHaveBeenCalledWith('/product-categories', {
      method: 'POST', body: JSON.stringify({ categoryName: category.categoryName, sortOrder: 2 }),
    });
  });

  it('disables both toolbar and row mutations for users without category management permission', async () => {
    vi.mocked(requestJson).mockResolvedValue({ data: [{ id: 9, categoryName: '只读分类', sortOrder: 0 }] });
    mount(<CategoryManagement />);
    await screen.findByText('只读分类');
    expect((screen.getByRole('button', { name: '新增' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTitle('编辑') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTitle('删除') as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows a query failure as an error instead of claiming the classification list is empty', async () => {
    vi.mocked(requestJson).mockRejectedValue(new Error('接口异常'));
    mount(<CategoryManagement canManage />);
    expect((await screen.findByRole('alert')).textContent).toContain('接口异常');
    expect(screen.queryByText(/暂无分类数据/)).toBeNull();
  });

  it('renders an array-backed hospital list and passes numeric pagination instead of QueryFunctionContext', async () => {
    vi.mocked(requestJson).mockResolvedValue({ data: [{
      id: 1, code: 'AB-H', name: 'AB实际医院', level: '三级', city: '杭州', contact: '张三',
      phone: '13800000000', status: 'active', cooperationDate: '2026-10-09',
    }] });
    mount(<HospitalManagement />);
    await screen.findByText('AB实际医院');
    await waitFor(() => expect(requestJson).toHaveBeenCalledWith('/master-data/hospitals?current=1&size=20'));
  });

  it.each([['supplier', listSuppliers], ['inventory', listInventoryLedger], ['refund', listRefunds]] as const)
    ('adapts the %s list for both real array and paginated responses', async (_name, list) => {
      vi.mocked(requestJson).mockResolvedValueOnce({ data: [] });
      expect((await list()).records).toEqual([]);
      const page = { records: [], total: 0, current: 2, size: 10 };
      vi.mocked(requestJson).mockResolvedValueOnce({ data: page });
      expect(await list(2, 10)).toEqual(page);
    });
});

it('paginates the product catalog and only selects products on the current page', async () => {
  const products = Array.from({ length: 51 }, (_, index) => ({
    id: index + 1, code: `P${index + 1}`, name: `分页商品-${index + 1}`, unitPrice: 1,
  }));
  vi.mocked(requestJson).mockImplementation(async path => ({
    data: path.startsWith('/products?') ? products : [],
  }) as never);
  mount(<ProductManagement canDispatch />);

  await screen.findByText('分页商品-1');
  expect(screen.getByText('第 1 页 / 共 3 页')).toBeTruthy();
  expect(screen.queryByText('分页商品-26')).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', { name: '选择本页商品' }));
  expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(26);

  fireEvent.click(screen.getByRole('button', { name: '第 2 页' }));
  expect(screen.getByText('分页商品-26')).toBeTruthy();
  expect(screen.queryByText('分页商品-1')).toBeNull();
  expect(screen.getAllByRole('checkbox', { checked: false })).toHaveLength(26);

  fireEvent.click(screen.getByRole('button', { name: '末页' }));
  expect(screen.getByText('分页商品-51')).toBeTruthy();
  expect((screen.getByRole('button', { name: '下一页' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '首页' }));
  expect(screen.getByText('分页商品-1')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  expect(screen.getByText('分页商品-26')).toBeTruthy();
});

it('queries the configured hospital catalog and confirms a record from a later page', async () => {
  vi.mocked(requestJson).mockImplementation(async path => {
    if (path === '/integration/material-catalog/instances') return { data: [{ id: 'hx', name: '联调医院' }] } as never;
    if (path.startsWith('/integration/instances/hx/material-catalog?')) {
      const query = new URLSearchParams(path.split('?')[1]);
      const second = query.get('current') === '2';
      return { data: { total: 21, records: [{
        hospListId: second ? 'B' : 'A', mcsProdCode: second ? '0002' : '0001',
        prodName: second ? '第二页耗材' : '第一页耗材', prodSpec: '10cm',
        hospPurcpric: '8.20', pubonlnPric: '9.50',
      }] } } as never;
    }
    return { data: [] } as never;
  });
  mount(<ProductManagement />);
  fireEvent.click(screen.getByRole('button', { name: '新增' }));
  fireEvent.click(screen.getByRole('button', { name: '查询招采子目录' }));
  await screen.findByText('第一页耗材');
  expect(screen.getByText('第 1 页 · 共 21 条')).toBeTruthy();
  fireEvent.change(screen.getByPlaceholderText('请输入本地编码'), { target: { value: '000' } });
  fireEvent.click(screen.getAllByRole('button', { name: '查询' }).at(-1)!);
  await waitFor(() => expect(requestJson).toHaveBeenCalledWith(expect.stringContaining('mcsProdCode=000'), expect.anything()));
  await screen.findByText('第一页耗材');
  fireEvent.click(screen.getAllByRole('button', { name: '下一页' }).at(-1)!);
  await screen.findByText('第二页耗材');
  fireEvent.click(screen.getByRole('radio', { name: 'Select material 0002' }));
  fireEvent.click(screen.getByRole('button', { name: '确认选择' }));
  expect((screen.getByPlaceholderText('请输入或点击放大镜查询') as HTMLInputElement).value).toBe('0002');
  expect(screen.queryByText('招采子目录查询')).toBeNull();
});
