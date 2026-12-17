import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { requestBlob } from '../../lib/api';
import DrugExport from './DrugExport';

vi.mock('../../lib/api', () => ({ requestBlob: vi.fn() }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.resetAllMocks(); });

const view = (instance: string) => <DrugExport instance={instance} keyword="TEST" dosageForm="" productCategory="" />;

it('discards a late export after changing hospitals', async () => {
  let finish!: (file: { blob: Blob; fileName: string }) => void;
  vi.mocked(requestBlob).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
  const page = render(view('old'));
  fireEvent.click(screen.getByRole('button', { name: '导出授权目录' }));
  const signal = vi.mocked(requestBlob).mock.calls[0]![1]!;
  page.rerender(view('new'));
  expect(signal.aborted).toBe(true);
  await act(async () => { finish({ blob: new Blob(['test']), fileName: 'old.xlsx' }); });
  expect(create).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '导出授权目录' })).toBeTruthy();
});
