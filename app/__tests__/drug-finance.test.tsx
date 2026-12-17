import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import DrugFinance from '../components/DrugFinance'
import {requestJson} from '../lib/api'

vi.mock('../lib/api',()=>({requestJson:vi.fn()}))
vi.mock('../services/drugRemote',()=>({listDrugInstances:async()=>[{id:'hospital',name:'测试院区'}]}))
afterEach(()=>{cleanup();vi.resetAllMocks()})

it('院方未确认机构时隐藏发票登记，刷新授权后恢复',async()=>{
 vi.mocked(requestJson).mockRejectedValueOnce(new Error('请联系院方管理员指定结算机构')).mockResolvedValue({data:[]})
 render(<DrugFinance invoice permissions={['drugs:finance:read','drugs:finance:invoice']}/>)
 await screen.findByRole('alert')
 expect(screen.queryByText('登记已开发票')).toBeNull()
 fireEvent.click(screen.getByText('刷新发票'))
 await screen.findByText('登记已开发票')
})

it('数据库异常只展示中文处理建议',async()=>{
 vi.mocked(requestJson).mockRejectedValue(new Error('查询失败 PreparedStatementCallback; SELECT * FROM drug_invoice'))
 render(<DrugFinance invoice permissions={['drugs:finance:read']}/>)
 await screen.findByText(/请刷新核对单据状态/)
 expect(screen.queryByText(/PreparedStatement|drug_invoice/)).toBeNull()
})

it('同一医院切换结算和发票时展示对应列表',async()=>{
 vi.mocked(requestJson).mockResolvedValue({data:[]})
 const permissions=['drugs:finance:read']
 const view=render(<DrugFinance invoice permissions={permissions}/>)
 await screen.findByText('暂无发票')
 view.rerender(<DrugFinance invoice={false} permissions={permissions}/>)
 await screen.findByText('暂无结算单')
 view.rerender(<DrugFinance invoice permissions={permissions}/>)
 await screen.findByText('暂无发票')
})

it('仅已确认结算行允许加入发票，扣除已开和待审核金额',async()=>{
 const rows=[{id:1,status:'AGREED'},{id:2,status:'CONFIRMED'}]
 const line={id:4,amount:15.25,invoiced:5,occupied:2,qty:3,snapshot:'{"drugName":"测试批次"}'}
 vi.mocked(requestJson).mockImplementation(async(_,init)=>{
  const body=JSON.parse(String(init?.body))
  return {data:body.kind==='invoice'?[]:body.action==='list'?rows:{...rows[body.id-1],org_id:3,events:[],lines:[line]}}
 })
 render(<DrugFinance invoice permissions={['drugs:finance:read','drugs:finance:invoice']}/>)
 await screen.findByText('暂无发票')
 fireEvent.click(screen.getByText('登记已开发票'))
 fireEvent.click((await screen.findAllByText('查看明细'))[0]!)
 await screen.findByText(/测试批次/)
 expect(screen.queryByText('加入发票')).toBeNull()
 fireEvent.click(screen.getByText('返回发票登记'))
 fireEvent.click(screen.getAllByText('查看明细')[1]!)
 fireEvent.click(await screen.findByText('加入发票'))
 await waitFor(()=>expect(screen.getByDisplayValue('8.25')).toBeTruthy())
 expect((screen.getByText('加入发票') as HTMLButtonElement).disabled).toBe(true)
 fireEvent.click(screen.getByText('返回发票登记'))
 expect(screen.queryByRole('dialog')).toBeNull()
 expect(screen.getByDisplayValue('8.25')).toBeTruthy()
})

it('税额按含税金额反算，逐行舍入后汇总，支持零税率和尾差调整',async()=>{
 const lines=[1,2].map(id=>({id,amount:10,invoiced:0,occupied:0,qty:1}))
 vi.mocked(requestJson).mockResolvedValueOnce({data:[]}).mockResolvedValueOnce({data:[{id:1,status:'CONFIRMED'}]})
 .mockResolvedValueOnce({data:{id:1,status:'CONFIRMED',org_id:3,events:[],lines}})
 render(<DrugFinance invoice permissions={['drugs:finance:read','drugs:finance:invoice']}/>)
 fireEvent.click(await screen.findByText('登记已开发票'))
 fireEvent.click(await screen.findByText('查看明细'))
 const add=await screen.findAllByText('加入发票')
 fireEvent.click(add[0]!)
 fireEvent.click(add[1]!)
 fireEvent.click(screen.getByText('返回发票登记'))
 const change=(name:string,value:string,i=0)=>fireEvent.change(screen.getAllByRole('spinbutton',{name})[i]!,{target:{value}})
 const total=()=> (screen.getByRole('textbox',{name:'税额'}) as HTMLInputElement).value
 change('税率 %','0',1)
 change('税率 %','0.3')
 expect(total()).toBe('0.03')
 change('税率 %','13')
 expect(total()).toBe('1.15')
 change('含税金额','3')
 expect(total()).toBe('0.35')
 change('税率 %','',1)
 expect(total()).toBe('')
 change('税率 %','0',1)
 expect(total()).toBe('0.35')
 change('税率 %','100',1)
 change('含税金额','0.01',1)
 expect(total()).toBe('0.36')
 change('税额','0.34')
 expect(total()).toBe('0.35')
 fireEvent.click(screen.getAllByText('移除')[1]!)
 expect(total()).toBe('0.34')
 change('税率 %','')
 expect(total()).toBe('')
})

it('发票明细在弹窗打开，关闭后仍在原列表',async()=>{
 vi.mocked(requestJson).mockResolvedValueOnce({data:[{id:5,number:'26121603',status:'APPROVED'}]})
 .mockResolvedValueOnce({data:{id:5,status:'APPROVED',details:{number:'26121603'},events:[],lines:[]}})
 render(<DrugFinance invoice permissions={['drugs:finance:read']}/>)
 fireEvent.click(await screen.findByText('查看明细'))
 expect((await screen.findByRole('dialog',{name:'发票明细'})).textContent).toContain('26121603')
 fireEvent.click(screen.getByText('关闭明细'))
 expect(screen.queryByRole('dialog')).toBeNull()
 expect(screen.getByText('26121603')).toBeTruthy()
 expect(requestJson).toHaveBeenCalledTimes(2)
})

it('仅查询权限不能提交异议或代为确认',async()=>{
 vi.mocked(requestJson).mockResolvedValueOnce({data:[{id:1,status:'SENT'}]}).mockResolvedValueOnce({data:{id:1,status:'SENT',events:[],lines:[]}})
 render(<DrugFinance invoice={false} permissions={['drugs:finance:read']}/>)
 fireEvent.click(await screen.findByText('查看明细'))
 await screen.findByText(/版本/)
 expect(screen.queryByText('确认对账')).toBeNull()
 expect(screen.queryByText('提出异议')).toBeNull()
})
