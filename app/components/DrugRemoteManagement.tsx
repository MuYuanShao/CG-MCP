import type {DrugIdentifier} from '../services/drugCatalogFields';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../lib/api';
import { drugFieldLabels } from '../services/drugCatalogFields';
import HunanDrugCatalog from './drugremote/HunanDrugCatalog';
import { getDrugCapabilities, getDrug, getDrugCodeMappings, getDrugMetadata, listDrugInstances, listDrugs } from '../services/drugRemote';
import { Button } from './ui/button';
import { Input } from './ui/input';
import DrugSubmissions from './drugremote/DrugSubmissions';
import DrugExport from './drugremote/DrugExport';
import DrugContracts from './drugremote/DrugContracts';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from './ui/dialog';

export default function DrugRemoteManagement({ permissions, ownerKey, mode = 'catalog', initialInstance = '', allowedInstances }: { permissions: string[]; ownerKey: string; mode?: 'catalog' | 'submissions'; initialInstance?: string; allowedInstances?: string[] }) {
  return <DrugRemoteScope key={`${ownerKey}:${mode}:${initialInstance}`} permissions={permissions} ownerKey={ownerKey} mode={mode} initialInstance={initialInstance} allowedInstances={allowedInstances} />;
}

function DrugRemoteScope({ permissions, ownerKey, mode = 'catalog', initialInstance = '', allowedInstances }: { permissions: string[]; ownerKey: string; mode?: 'catalog' | 'submissions'; initialInstance?: string; allowedInstances?: string[] }) {
  const client = useQueryClient();
  const [instance, setInstance] = useState(initialInstance);
  const [search, setSearch] = useState('');
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(1);
  const [dosageForm, setDosageForm] = useState('');
  const [productCategory, setProductCategory] = useState('');
  const [detailId, setDetailId] = useState<DrugIdentifier | null>(null);
  const [createOpen,setCreateOpen]=useState(false);
  const [sourceTab,setSourceTab]=useState(false);
  const allowed = permissions.includes('drugs:read');
  const instances = useQuery({ queryKey: ['drug-remote', 'instances', ownerKey], queryFn: ({ signal }) => listDrugInstances(signal), staleTime: 0, enabled: allowed });
  const hospitals = instances.isSuccess ? instances.data.filter(h => !allowedInstances || allowedInstances.includes(h.id)) : [];
  useEffect(() => { if (!instance && hospitals.length === 1) setInstance(hospitals[0]!.id); }, [hospitals, instance]);
  const selected = hospitals.some(item => item.id === instance) ? instance : '';
  const capabilities = useQuery({ queryKey: ['drug-remote', selected, ownerKey, 'capabilities'], queryFn: ({ signal }) => getDrugCapabilities(selected, signal), enabled: allowed && !!selected, staleTime: 0, retry: false, refetchInterval: 60000 });
  const readDenied = capabilities.data?.read === false
    || (capabilities.error instanceof ApiError && [401, 403].includes(capabilities.error.status));
  const canRead = allowed && !!selected && !readDenied;
  const available = capabilities.isSuccess && !capabilities.isError && capabilities.data.read ? capabilities.data : null;
  const catalog = useQuery({ queryKey: ['drug-remote', selected, ownerKey, 'catalog', keyword, page, dosageForm, productCategory],
    queryFn: ({ signal }) => listDrugs(selected, keyword, page, dosageForm, productCategory, signal), staleTime: 0, enabled: canRead && mode === 'catalog' });
  const catalogPage = catalog.isSuccess && !catalog.isFetching ? catalog.data : undefined;
  const lastPage = catalogPage ? Math.max(1, Math.ceil(catalogPage.total / catalogPage.pageSize)) : 1;
  const pageOutOfRange = !!catalogPage && page > lastPage;
  const metadata = useQuery({ queryKey: ['drug-remote', selected, ownerKey, 'metadata'],
    queryFn: ({ signal }) => getDrugMetadata(selected, signal), staleTime: 0, enabled: canRead && mode === 'catalog' });
  const detail = useQuery({ queryKey: ['drug-remote', selected, ownerKey, 'detail', detailId],
    queryFn: ({ signal }) => getDrug(selected, detailId!, signal), staleTime: 0, enabled: canRead && detailId !== null });
  const drug = canRead && detail.isSuccess && !detail.isFetching ? detail.data : undefined;
  const mappings = useQuery({ queryKey: ['drug-remote', selected, ownerKey, 'code-mappings', detailId],
    queryFn: ({ signal }) => getDrugCodeMappings(selected, detailId!, signal), staleTime: 0, enabled: !!drug });
  const dictionary = metadata.isSuccess && !metadata.isFetching ? metadata.data : undefined;
  const categories = dictionary?.productCategoryOptions ?? dictionary?.productCategories.map(code => ({ code, label: code, enabled: true }));
  useEffect(() => {
    if (!canRead) setDetailId(null);
    if (readDenied) {
      void client.cancelQueries({
        queryKey: ['drug-remote', selected, ownerKey],
        predicate: query => query.queryKey[3] !== 'capabilities',
      });
    }
  }, [canRead, client, ownerKey, readDenied, selected]);
  useEffect(() => {
    if (canRead && pageOutOfRange) setPage(current => current === page ? lastPage : current);
  }, [canRead, lastPage, page, pageOutOfRange]);

  function refreshAccess() {
    void capabilities.refetch();
    if (canRead) {
      void catalog.refetch();
      void metadata.refetch();
      if (detailId !== null) void detail.refetch();
    }
  }
  if (!allowed) return <section className="space-y-5 p-6"><p>当前账号尚未获得药品查询权限，请联系管理员。</p></section>;
  if(mode==='catalog'&&sourceTab)return <section className="space-y-5 p-6"><h1 className="text-2xl font-semibold">药品目录</h1><Button variant="outline" onClick={()=>setSourceTab(false)}>返回维护目录</Button><HunanDrugCatalog ownerKey={ownerKey}/></section>;
  return <section className="space-y-5 p-6">
    <div><h1 className="text-2xl font-semibold">{mode === 'catalog' ? '药品目录' : '药品资料申报'}</h1><p className="mt-2 text-sm text-slate-500">{mode === 'catalog' ? '维护授权医院的药品目录，药品字段与院方一致。' : '新增非医保药品并提交院方新药引进审批，回查资料与审批结果。'}</p></div>
    
    {mode==='catalog'&&<Button variant="outline" onClick={()=>{setDetailId(null);setCreateOpen(false);setSourceTab(true);}}>湖南招采来源目录</Button>}
    {instances.isError && <div className="space-y-2"><p role="alert" className="text-red-600">{instances.error.message}</p>
      <Button variant="outline" disabled={instances.isFetching} onClick={() => void instances.refetch()}>重试加载授权医院</Button></div>}
    {instances.isPending && <p>正在加载授权医院…</p>}
    {instances.isSuccess && instances.data.length === 0 && <p>尚未绑定已启用的医院和供应商身份，请联系管理员配置药品访问授权。</p>}
    <label className="flex items-center gap-3">医院
      <select className="rounded border p-2" value={selected} onChange={event => {
        setInstance(event.target.value); setPage(1); setSearch(''); setKeyword(''); setDetailId(null); setDosageForm(''); setProductCategory('');
      }}><option value="">请选择授权医院</option>{hospitals.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
    </label>
    {selected && <div className="space-y-2 text-sm">
        <Button variant="outline" disabled={capabilities.isFetching} onClick={refreshAccess}>{capabilities.isFetching ? '正在核验可用功能…' : '刷新可用功能'}</Button>
        {capabilities.isPending && <p>正在核验当前医院可用功能…</p>}
        {readDenied ? <p role="alert" className="text-red-600">当前账号没有该医院的药品访问权限。</p>
          : capabilities.isError && <p role="alert" className="text-red-600">无法确认医院可用功能，提交、合同上传与导出暂不可用：{capabilities.error.message}</p>}
        {available && <p className="text-slate-500">当前医院：资料提交{available.submit ? '可用' : '未授权'}；合同上传{available.contractUpload ? '可用' : '未授权'}；目录导出{available.export ? '可用' : '未授权'}。</p>}
    </div>}
    {canRead && <>
      {mode === 'submissions' && <>
        <DrugSubmissions key={`submissions:${selected}`} instance={selected} ownerKey={ownerKey} canUploadContract={available?.contractUpload === true} canSubmit={available?.submit === true} onOpenDrug={setDetailId} workspace />
      </>}
      {mode === 'catalog' && <>
      <Button disabled={available?.submit !== true} onClick={()=>setCreateOpen(true)}>新增非医保药品</Button>
      <form className="flex max-w-xl gap-3" onSubmit={event => {
        event.preventDefault();
        const nextKeyword = search.trim();
        if (nextKeyword === keyword && page === 1) {
          if (!catalog.isFetching) void catalog.refetch();
          return;
        }
        setKeyword(nextKeyword);
        setPage(1);
      }}>
        <Input aria-label="药品名称" placeholder="搜索通用名或商品名" maxLength={100} value={search} onChange={event => setSearch(event.target.value)} />
        <Button type="submit">查询</Button>
      </form>
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2">剂型<select aria-label="筛选剂型" className="rounded border bg-white p-2" value={dosageForm} disabled={!dictionary}
          onChange={event => { setDosageForm(event.target.value); setPage(1); }}><option value="">全部剂型</option>
          {dosageForm && !dictionary?.dosageForms.includes(dosageForm) && <option value={dosageForm}>{dosageForm}</option>}
          {dictionary?.dosageForms.map(value => <option key={value} value={value}>{value}</option>)}</select></label>
        <label className="flex items-center gap-2">产品类别<select aria-label="筛选产品类别" className="rounded border bg-white p-2" value={productCategory} disabled={!dictionary}
          onChange={event => { setProductCategory(event.target.value); setPage(1); }}><option value="">全部类别</option>
          {productCategory && !categories?.some(item => item.code === productCategory) && <option value={productCategory}>{productCategory}</option>}
          {categories?.map(item =>
            <option key={item.code} value={item.code}>{item.label}{!item.enabled ? '（历史项）' : ''}</option>)}</select></label>
        <Button variant="outline" onClick={() => { setSearch(''); setKeyword(''); setDosageForm(''); setProductCategory(''); setPage(1); }}>重置筛选</Button>
      </div>
      {available?.export === true && <DrugExport key={JSON.stringify([selected, keyword, dosageForm, productCategory])}
        instance={selected} keyword={keyword} dosageForm={dosageForm} productCategory={productCategory} disabled={capabilities.isFetching} />}
      {(catalog.isPending || catalog.isFetching || pageOutOfRange) && <p>正在查询药品目录…</p>}
      {catalog.isError && <div className="space-y-2"><p role="alert" className="text-red-600">{catalog.error.message}</p>
        <Button variant="outline" disabled={catalog.isFetching} onClick={() => void catalog.refetch()}>重试查询目录</Button></div>}
      {catalogPage && !pageOutOfRange && <>
        <p className="text-sm text-slate-500">共 {catalogPage.total} 条</p>
        <div className="overflow-x-auto rounded border bg-white"><table className="w-full text-left text-sm">
          <thead className="bg-slate-50"><tr>{['院内编码', '通用名', '商品名', '剂型', '规格', '生产企业', '合同与供货协议', '操作'].map(label => <th key={label} className="p-3">{label}</th>)}</tr></thead>
          <tbody>{catalogPage.records.map(drug => <tr key={drug.id} className="border-t">
            {[drug.hospitalDrugCode, drug.genericName, drug.tradeName, drug.dosageForm, drug.specification, drug.manufacturer].map((value, index) => <td key={index} className="p-3">{value || '—'}</td>)}
            <td className="p-3"><SupplyContractStatus blocks={drug.supplyContractBlocks} /></td>
            <td className="p-3"><Button variant="outline" onClick={() => setDetailId(drug.id)}>详情</Button></td>
          </tr>)}</tbody>
        </table>{catalogPage.records.length === 0 && <p className="p-6 text-slate-500">当前授权范围内没有符合条件的药品。</p>}</div>
        <div className="flex items-center gap-4"><Button variant="outline" disabled={page === 1} onClick={() => setPage(value => value - 1)}>上一页</Button>
          <span>第 {page} 页 / 共 {lastPage} 页</span><Button variant="outline" disabled={page >= lastPage} onClick={() => setPage(value => value + 1)}>下一页</Button></div>
      <details className="rounded border bg-white p-4"><summary className="cursor-pointer">目录字典</summary>
        {(metadata.isPending || metadata.isFetching) && <p className="mt-3">正在加载字典…</p>}
        {metadata.isError && <div className="mt-3 space-y-2"><p role="alert" className="text-red-600">{metadata.error.message}</p>
          <Button variant="outline" disabled={metadata.isFetching} onClick={() => void metadata.refetch()}>重试加载目录字典</Button></div>}
        {dictionary && <dl className="mt-3 space-y-2 text-sm"><dt>剂型</dt><dd>{dictionary.dosageForms.join('、') || '暂无可用值'}</dd>
          <dt>产品类别</dt><dd>{(dictionary.productCategoryOptions?.map(item => item.label) ?? dictionary.productCategories).join('、') || '暂无可用值'}</dd></dl>}
      </details>
      </>}
      </>}
    </>}
    <Dialog open={canRead && createOpen} onOpenChange={setCreateOpen}><DialogContent className="max-h-[85vh] max-w-4xl overflow-y-auto">
      <DialogHeader><DialogTitle>新增非医保药品</DialogTitle><DialogDescription>保存申请资料并进入院方新药引进审批，审批后回写目录。</DialogDescription></DialogHeader>
      {createOpen&&<DrugSubmissions instance={selected} ownerKey={ownerKey} canUploadContract={available?.contractUpload === true} canSubmit={available?.submit===true} createOnly onOpenDrug={id=>{setCreateOpen(false);setDetailId(id);void catalog.refetch();}}/>}
    </DialogContent></Dialog>
    <Dialog open={canRead && detailId !== null} onOpenChange={open => { if (!open) setDetailId(null); }}><DialogContent className="max-h-[85vh] max-w-4xl overflow-y-auto">
      <DialogHeader><DialogTitle>药品详情</DialogTitle><DialogDescription>当前医院授权范围内的药品基础信息。</DialogDescription></DialogHeader>
      {detail.isFetching && <p>正在加载详情…</p>}{detail.isError && <div className="space-y-2"><p role="alert" className="text-red-600">{detail.error instanceof ApiError && detail.error.status === 404
        ? '当前医院的药品目录中无法查看此品规，请确认供应关系和目录授权。' : detail.error.message}</p>
        <Button variant="outline" disabled={detail.isFetching} onClick={() => void detail.refetch()}>重试加载详情</Button></div>}
      {drug && <dl className="grid grid-cols-[100px_1fr] gap-3 text-sm">{([
        ['通用名', drug.genericName], ['商品名', drug.tradeName], ['院内编码', drug.hospitalDrugCode],
        ['剂型', drug.dosageForm], ['规格', drug.specification], ['生产企业', drug.manufacturer],
        ['批准文号', drug.approvalNo], ['产品类别', drug.productCategoryLabel || drug.productCategory], ['特殊标识', drug.specialFlags],
        ['合同与供货协议', <SupplyContractStatus blocks={drug.supplyContractBlocks} />],
      ] as const).map(([label, value]) => <div className="contents" key={label}><dt className="text-slate-500">{label}</dt><dd>{value || '—'}</dd></div>)}</dl>}
      {drug && <section className="space-y-3 border-t pt-4"><h3 className="font-medium">完整药品字段</h3>
        <dl className="grid grid-cols-[minmax(120px,1fr)_2fr] gap-3 text-sm">{Object.entries(drug).filter(([key])=>key!=='supplyContractBlocks').map(([key,value])=><div className="contents" key={key}><dt className="break-all text-slate-500">{drugFieldLabels[key] ?? key}</dt><dd className="break-all">{value===null||value===undefined?'未维护':typeof value==='boolean'?(value?'是':'否'):typeof value==='object'?JSON.stringify(value):String(value)}</dd></div>)}</dl>
      </section>}
      {drug && <section className="space-y-3 border-t pt-4"><h3 className="font-medium">药品编码映射</h3>
        <p className="text-xs text-slate-500">由 SPD 提供的品规编码映射；不代表实物追溯码库存。</p>
        {(mappings.isPending || mappings.isFetching) && <p className="text-sm">正在加载编码…</p>}
        {mappings.isError && <div role="alert" className="space-y-2 text-sm text-red-600"><p>{mappings.error.message}</p><Button variant="outline" onClick={() => void mappings.refetch()}>重试加载编码</Button></div>}
        {mappings.isSuccess && !mappings.isFetching && mappings.data.length === 0 && <p className="text-sm text-slate-500">SPD 尚未维护该药品的编码映射。</p>}
        {mappings.isSuccess && !mappings.isFetching && mappings.data.map(mapping => <div key={mapping.id} className="rounded border p-3 text-sm">
          <p className="mb-3 text-slate-500">版本 {mapping.version} · {mapping.status}{mapping.nonInsurance ? ' · 非医保' : ''}</p>
          <dl className="grid grid-cols-[120px_1fr] gap-2">{([
            ['代表追溯码', mapping.traceCode], ['商品条码（GTIN）', mapping.gtin], ['本位码', mapping.nationalDrugCode],
            ['国家药品标识码', mapping.nmpaDrugId], ['医保编码', mapping.insuranceCode],
          ] as const).map(([label, value]) => <div className="contents" key={label}><dt className="text-slate-500">{label}</dt><dd className="break-all">{value || '未维护'}</dd></div>)}</dl>
        </div>)}
      </section>}
      {mode === 'submissions' && drug && detailId !== null && <DrugContracts key={`${ownerKey}:${selected}:${detailId}`} instance={selected} drugId={detailId}
        ownerKey={ownerKey} canUpload={available?.contractUpload === true} onUploaded={() => { void catalog.refetch(); void detail.refetch(); }} />}
    </DialogContent></Dialog>
  </section>;
}

function SupplyContractStatus({ blocks }: { blocks?: string[] }) {
  if (!blocks) return <span className="text-slate-500">待核验</span>;
  return blocks.length
    ? <span className="text-amber-800">新采购受限 · {blocks.join('、')}</span>
    : <span>已通过</span>;
}
