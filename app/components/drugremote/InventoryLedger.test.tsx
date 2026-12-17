import {it,expect,vi,afterEach} from 'vitest'
import {cleanup,render,screen,fireEvent} from '@testing-library/react'
import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
import InventoryLedger from './InventoryLedger'

const request=vi.hoisted(()=>vi.fn())
vi.mock('../../lib/api',()=>({requestJson:request}))
afterEach(()=>{cleanup();request.mockReset()})

it('手动同步后从汇总进入批次及来源，关闭弹窗保留筛选',async()=>{
 let synced=false
 const row={drugName:'库存药品',drugId:'8',id:'17',batchNo:'B1',wholeQuantity:4,batches:1}
 request.mockImplementation(async(path:string,options:{method?:string})=>{
   if(path.endsWith('/sync'))synced=options.method==='POST'
   if(path.endsWith('/batch/17'))return {data:{batch:row,sources:[{inboundNo:'RK-17'}],flows:[]}}
   return {data:{total:synced?1:0,rows:synced?[row]:[],asOf:synced?'2026-12-16T01:00:00Z':''}}
 })
 render(<QueryClientProvider client={new QueryClient()}><InventoryLedger instance="hospital" ownerKey="user" toolbar={null} canExport={false}/></QueryClientProvider>)
 await screen.findByText('尚未初始化')
 expect(synced).toBe(false)
 fireEvent.click(screen.getByText('同步院方库存'))
 await screen.findByText('查看批次')
 fireEvent.change(screen.getByLabelText('生产批号'),{target:{value:'B1'}})
 fireEvent.click(screen.getByText('查询'))
 fireEvent.click(await screen.findByText('查看批次'))
 fireEvent.click(await screen.findByText('查看明细'))
 await screen.findByText('RK-17')
 expect(request.mock.calls.some(([path])=>path.includes('drugId=8&batchNo=B1'))).toBe(true)
 fireEvent.click(screen.getByText('关闭'))
 expect(screen.queryByRole('dialog')).toBeNull()
 expect(screen.getByDisplayValue('B1')).toBeTruthy()
 expect(screen.queryByText('导出 Excel')).toBeNull()
})

it('近效期申请截止当天与普通退换货日期分列提示',async()=>{
 const row={id:'17',drugId:'8',drugName:'药品',batchNo:'B',expiryDate:'2028-12-31',
  contractExpiry:'2029-01-01',returnMonths:6,nearDeadline:'2028-06-30',ordinaryDeadline:'2028-06-29'}
 request.mockResolvedValue({data:{total:1,today:'2028-06-30',asOf:'2028-06-30T01:00:00Z',rows:[row]}})
 render(<QueryClientProvider client={new QueryClient()}><InventoryLedger instance="hospital" ownerKey="user" toolbar={null} canExport={false}/></QueryClientProvider>)
 await screen.findByText('查看批次')
 fireEvent.click(screen.getByText('退货期限提醒'))
 await screen.findByText('今天截止')
 expect(screen.getByText('已截止')).toBeTruthy()
 expect(request.mock.calls.some(([path])=>path.includes('view=deadline'))).toBe(true)
})

it('对账记录弹窗展示三种数量并保留同步列表',async()=>{
 request.mockImplementation(async(path:string)=>{
   const rows=path.includes('/sync/12/differences')?[{id:'7',drugName:'药品',batchNo:'B1',
    wholeBefore:7,wholeAfter:1,splitBefore:2,splitAfter:1,transitBefore:0,transitAfter:2}]:
    path.includes('view=sync')?[{id:'12',state:'SUCCESS',balanceCheck:'ADJUSTED',changed:1}]:[]
   return {data:{total:rows.length,rows}}
 })
 render(<QueryClientProvider client={new QueryClient()}><InventoryLedger instance="hospital" ownerKey="user" toolbar={null} canExport={false}/></QueryClientProvider>)
 await screen.findByText('尚未初始化')
 fireEvent.click(screen.getByText('对账与同步记录'))
 fireEvent.click(await screen.findByText('查看变动'))
 await screen.findByText('7 → 1')
 expect(screen.getByText('2 → 1')).toBeTruthy()
 expect(screen.getByText('0 → 2')).toBeTruthy()
 fireEvent.click(screen.getByText('关闭'))
 expect(screen.getByText('已校正并核对')).toBeTruthy()
})
