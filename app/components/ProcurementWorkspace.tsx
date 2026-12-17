import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getDrugCapabilities, listDrugInstances } from '../services/drugRemote';
import type { DrugIdentifier } from '../services/drugCatalogFields';
import { drugPurchaseBase } from '../services/drugPurchases';
import { acceptAndCreateSupplyTree, type SupplyTree } from '../services/drugSupplies';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
import DrugPurchaseInbox from './drugremote/DrugPurchaseInbox';
import InventoryLedger from './drugremote/InventoryLedger';
import DrugSupplierReadPanel from './drugremote/DrugSupplierReadPanel';
import DrugSupplyOrders from './drugremote/DrugSupplyOrders';
import DrugSupplyTree from './drugremote/DrugSupplyTree';

export type ProcurementSection = 'plans' | 'orders' | 'acceptance';

const sectionTitles: Record<ProcurementSection, string> = {
  plans: '采购计划', orders: '供货单', acceptance: '验收结果',
};

export default function ProcurementWorkspace({ permissions, ownerKey, legacy, initialInstance, section, onSectionChange }: {
  permissions: string[]; ownerKey: string; legacy: ReactNode; initialInstance?: string;
  section?: ProcurementSection; onSectionChange?: (section: ProcurementSection) => void;
}) {
  const canRead = permissions.includes('drugs:read');
  const canUseLegacy = section !== 'acceptance'
    && permissions.some(value => value.startsWith('purchasePlans:') || value.startsWith('purchaseOrders:'));
  const [source, setSource] = useState(canRead ? 'drugs' : 'products');
  const businessSwitch = canRead && (canUseLegacy || !!section) &&
    <Select value={canUseLegacy ? source : 'drugs'} onValueChange={setSource} disabled={!canUseLegacy}>
    <SelectTrigger aria-label="采购业务选择" size={section ? 'sm' : 'default'} className="max-w-full sm:w-44"><SelectValue /></SelectTrigger>
    <SelectContent>
      <SelectItem value="drugs">药品采购</SelectItem>
      {canUseLegacy && <SelectItem value="products">商品采购</SelectItem>}
    </SelectContent>
  </Select>;
  if (canRead && (source === 'drugs' || !canUseLegacy)) return <DrugHospitalWorkspace key={ownerKey} permissions={permissions}
    ownerKey={ownerKey} initialInstance={initialInstance} toolbar={businessSwitch} section={section} onSectionChange={onSectionChange} />;
  if (canUseLegacy) return <>{businessSwitch && <div className="flex justify-end px-6 pt-4">{businessSwitch}</div>}{legacy}</>;
  return <p className="p-6">当前账号没有采购访问权限，请联系管理员。</p>;
}

export function DrugHospitalWorkspace({ permissions, ownerKey, mode = 'purchase', initialInstance = '', toolbar, section, onSectionChange }: {
  permissions: string[]; ownerKey: string; mode?: 'purchase' | 'acceptance' | 'inventory' | 'returns'; initialInstance?: string;
  toolbar?: ReactNode; section?: ProcurementSection; onSectionChange?: (section: ProcurementSection) => void;
}) {
  const acceptanceOnly = mode === 'acceptance';
  const titles={purchase:'药品采购',acceptance:'药品验收结果',inventory:'本供应商院内药品库存',returns:'院方药品退货'};
  const descriptions={purchase:'接收已授权医院发送的药品采购单，办理接单、发货并查询院方验收结果。采购申请及审批由院方办理。',
    acceptance:'查询已授权医院对本人采购单的验收结果、批次和拒收原因。未生成或尚未确认的验收单会显示当前进度；验收及入库由院方办理。',
    inventory:'仅统计本供应商已确认供入医院、目前仍在库或院内调拨在途的药品，不包含其他供应商供入的同品规药品。',
    returns:'查询院方已批准、已出库或已签收的本人退货单。退货申请、审批和出库由院方办理；获签收授权后可对已出库退货整单确认签收。'};
  const allowed = permissions.includes('drugs:read');
  const [instance, setInstance] = useState(initialInstance);
  const hospitals = useQuery({ queryKey: ['drug-remote', 'instances', ownerKey],
    queryFn: ({ signal }) => listDrugInstances(signal), staleTime: 0, enabled: allowed });
  const choices = hospitals.isSuccess ? hospitals.data : [];
  // 只有一家已授权医院时直接选中；多院时不猜测业务归属。
  const selected = choices.some(row => row.id === instance) ? instance : choices.length === 1 ? choices[0]?.id ?? '' : '';
  const access = useQuery({ queryKey: ['drug-remote', selected, ownerKey, 'capabilities'],
    queryFn: ({ signal }) => getDrugCapabilities(selected, signal), enabled: allowed && !!selected,
    staleTime: 0, retry: false, refetchInterval: 60000 });
  if (!allowed) return <p className="p-6" role="alert">当前账号没有药品查询权限，请联系管理员配置授权。</p>;
  const refreshHospitals = <Button variant="outline" size="sm" disabled={hospitals.isFetching}
    onClick={() => void hospitals.refetch()}>刷新授权医院</Button>;
  const title = section ? sectionTitles[section] : titles[mode];
  const useListToolbar = mode === 'inventory' || acceptanceOnly || (mode === 'purchase' && !!section);
  const canShowPurchaseList = !!selected && access.isSuccess && access.data.read;
  const purchaseHospitalSelect = choices.length > 0 && <Select value={selected} onValueChange={setInstance}>
    <SelectTrigger className="max-w-full sm:w-64" size={section ? 'sm' : 'default'} aria-label="医院"><SelectValue placeholder="请选择授权医院" /></SelectTrigger>
    <SelectContent>{choices.map(row => <SelectItem key={row.id} value={row.id}>{row.name}</SelectItem>)}</SelectContent>
  </Select>;
  const listToolbar = useListToolbar && (toolbar || purchaseHospitalSelect || acceptanceOnly) &&
    <div className="flex min-w-0 flex-wrap items-center gap-2" aria-label="采购列表范围" role="group">
      {toolbar ?? (acceptanceOnly && <Select value="drugs" disabled>
        <SelectTrigger aria-label="采购业务选择" size="sm" className="max-w-full sm:w-44"><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="drugs">药品采购</SelectItem></SelectContent>
      </Select>)}
      {purchaseHospitalSelect}
    </div>;
  return <section className={section || acceptanceOnly ? "min-w-0 space-y-4" : "min-w-0 space-y-4 p-4 md:p-6"} aria-label={title+'工作区'}>
    {!section && !acceptanceOnly && mode !== 'inventory' ? <header className="flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="text-2xl font-semibold">{title}</h1>
        {mode !== 'purchase' && <p className="mt-2 text-sm text-muted-foreground">{descriptions[mode]}</p>}</div>
      {toolbar}
    </header> : useListToolbar && !canShowPurchaseList && listToolbar}
    {(useListToolbar ? !canShowPurchaseList : mode !== 'purchase' || !choices.length) && refreshHospitals}
    {hospitals.isPending && <p role="status">正在加载授权医院…</p>}
    {hospitals.isError && <p role="alert">授权医院加载失败：{hospitals.error.message}</p>}
    {hospitals.isSuccess && !choices.length && <p role="alert">当前账号尚未绑定已启用的医院和供应商身份，请联系管理员配置药品访问授权。</p>}
    {!useListToolbar && !!choices.length && (mode === 'purchase' ? <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-muted/30 px-3 py-2 text-sm">
      <span>医院</span>
      {purchaseHospitalSelect}
      {refreshHospitals}
    </div> : <label className="flex items-center gap-3">医院
      <select className="rounded border p-2" value={selected} onChange={event => setInstance(event.target.value)}>
        <option value="">请选择授权医院</option>{choices.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select></label>)}
    {!!selected && <>
      {access.isFetching && <p role="status">正在核验医院访问权限…</p>}
      {access.isError && <div><p role="alert">无法核验医院访问权限：{access.error.message}</p>
        <Button variant="outline" disabled={access.isFetching} onClick={() => void access.refetch()}>重试核验医院权限</Button></div>}
      {access.isSuccess && (access.data.read
        ? (mode==='inventory' ? <InventoryLedger key={ownerKey+':'+selected} instance={selected} ownerKey={ownerKey} toolbar={listToolbar} canExport={access.data.export && permissions.includes('drugs:export')} />
          : mode==='returns'
          ? <DrugSupplierReadPanel key={`${mode}:${selected}`} instance={selected} ownerKey={ownerKey} mode={mode}
              canSign={!access.isFetching&&access.data.returnSign===true&&permissions.includes('drugs:returns:sign')} />
          : acceptanceOnly
            ? <DrugPurchaseInbox key={selected} instance={selected} ownerKey={ownerKey}
                acceptanceOnly listToolbar={listToolbar} canReply={false} canShip={false} />
            : <DrugProcurementPanels key={ownerKey + ':' + selected} instance={selected} ownerKey={ownerKey}
                section={section} onSectionChange={onSectionChange} listToolbar={listToolbar}
                hospitalName={choices.find(row => row.id === selected)?.name ?? selected}
                canReply={permissions.includes('drugs:purchase:reply')} canShip={permissions.includes('drugs:purchase:ship')} />)
        : <p role="alert">当前账号没有该医院的药品访问权限，请联系管理员核对授权。</p>)}
    </>}
  </section>;
}

type SupplySelection = {nodeId?: string; tree?: SupplyTree; replyUnknown?: boolean; editDraft?: boolean; previewDraft?: boolean};
type SupplyWorkbench = SupplySelection & {purchaseId: DrugIdentifier; origin: 'plans' | 'orders'; trigger?: HTMLButtonElement};

function DrugProcurementPanels({instance, ownerKey, hospitalName, canReply, canShip, section, onSectionChange, listToolbar}: {
  instance: string; ownerKey: string; hospitalName: string; canReply: boolean; canShip: boolean;
  section?: ProcurementSection; onSectionChange?: (section: ProcurementSection) => void; listToolbar?: ReactNode;
}) {
  const client = useQueryClient();
  const [localTab, setLocalTab] = useState<ProcurementSection>('plans');
  const tab = section ?? localTab;
  const [workbench, setWorkbench] = useState<SupplyWorkbench | null>(null);
  const [requestedPurchase, setRequestedPurchase] = useState<DrugIdentifier | null>(null);
  const [hasOpenedOrders, setHasOpenedOrders] = useState(false);
  const [boundSupplier, setBoundSupplier] = useState<string | null>(null);
  const workbenchGuard = useRef<(() => Promise<boolean>) | null>(null);
  const panels = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<{field: 'purchaseId' | 'supplyNodeId'; id: string; trigger?: HTMLButtonElement} | null>(null);
  useEffect(() => {
    if (tab === 'orders') setHasOpenedOrders(true);
  }, [tab]);
  useEffect(() => {
    if (section && section !== 'orders') {
      setWorkbench(null);
      setRequestedPurchase(null);
    }
  }, [section]);
  useEffect(() => {
    if (!workbench && returnFocus.current) {
      const {field, id, trigger} = returnFocus.current;
      returnFocus.current = null;
      if (trigger?.isConnected && !trigger.closest('[hidden]')) {
        trigger.focus();
        return;
      }
      const actions = panels.current?.querySelectorAll<HTMLButtonElement>('button[data-purchase-id],button[data-supply-node-id]');
      const target = Array.from(actions ?? []).find(button => button.dataset[field] === id && !button.closest('[hidden]'));
      (target ?? panels.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ?? panels.current)?.focus();
    }
  }, [workbench, tab]);
  const workbenchBase = workbench && drugPurchaseBase(instance) + '/' + encodeURIComponent(String(workbench.purchaseId));
  const refreshLists = () => {
    void client.invalidateQueries({queryKey: ['drug-purchase-orders', instance, ownerKey, 'list']});
    void client.invalidateQueries({queryKey: ['drug-supply-orders', instance, ownerKey]});
  };
  const openSupply = (purchaseId: DrugIdentifier, selection: SupplySelection | undefined, origin: SupplyWorkbench['origin'], trigger?: HTMLButtonElement) => {
    setRequestedPurchase(null);
    setWorkbench({purchaseId, origin, trigger, ...selection});
  };
  const closeWorkbench = async () => {
    if (!workbench || (workbenchGuard.current && !await workbenchGuard.current())) return;
    returnFocus.current = workbench.origin === 'orders' && workbench.nodeId
      ? {field: 'supplyNodeId', id: workbench.nodeId, trigger: workbench.trigger}
      : {field: 'purchaseId', id: String(workbench.purchaseId)};
    setWorkbench(null);
  };
  const plan = <DrugPurchaseInbox instance={instance} ownerKey={ownerKey} hospitalName={hospitalName}
    initiallyExpanded canReply={canReply} canShip={canShip}
    active={tab === 'plans'} detailAsPage={!!section} onBoundSupplier={setBoundSupplier}
    listToolbar={listToolbar} preservePlanDetail={workbench?.origin === 'plans'}
    onOpenSupply={(purchaseId, selection) => openSupply(purchaseId, selection, tab === 'orders' ? 'orders' : 'plans')}
    requestedPurchase={requestedPurchase} onCloseRequestedPurchase={() => setRequestedPurchase(null)} />;
  const orders = <DrugSupplyOrders instance={instance} ownerKey={ownerKey}
    active={tab === 'orders' && !workbench} onOpen={(row, trigger) => openSupply(row.purchaseId, {nodeId: row.nodeId}, 'orders', trigger)}
    onOpenPurchase={setRequestedPurchase} listToolbar={listToolbar} />;
  return <>
    <div ref={panels} tabIndex={-1}
      className={section ? "min-w-0" : "min-w-0 rounded-lg border bg-card p-3 md:p-4"}>
      {section ? <>
        <div hidden={tab !== 'plans'}>{plan}</div>
        {(tab === 'orders' || hasOpenedOrders) && <div hidden={tab !== 'orders'}>{orders}</div>}
        {tab === 'acceptance' && <DrugPurchaseInbox instance={instance} ownerKey={ownerKey} hospitalName={hospitalName}
          acceptanceOnly listToolbar={listToolbar} canReply={false} canShip={false} />}
      </> :
      <Tabs value={tab} onValueChange={value => {
        setLocalTab(value as ProcurementSection);
      }}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
        <TabsList aria-label="药品采购工作区">
          <TabsTrigger value="plans">采购计划</TabsTrigger>
          <TabsTrigger value="orders">采购订单（供货单）</TabsTrigger>
        </TabsList>
        {boundSupplier && <p className="text-sm text-muted-foreground">绑定企业 <strong className="font-medium text-foreground">{boundSupplier}</strong></p>}
        </div>
        <TabsContent value="plans" forceMount hidden={tab !== 'plans'}>
          {plan}
        </TabsContent>
        <TabsContent value="orders" forceMount hidden={tab !== 'orders'}>
          {hasOpenedOrders && orders}
        </TabsContent>
      </Tabs>}
    </div>
    {workbench && workbenchBase && <Dialog open onOpenChange={open => { if (!open) void closeWorkbench(); }}>
      <DialogContent onCloseAutoFocus={event => event.preventDefault()} className="flex max-h-[92dvh] min-w-0 flex-col sm:max-w-[min(94vw,96rem)]">
        <DialogHeader>
          <DialogTitle>供货单工作台</DialogTitle>
          <DialogDescription>编辑供货批次、上传附件并核对供货进度。</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 min-w-0 overflow-y-auto">
        <DrugSupplyTree key={String(workbench.purchaseId) + ':' + (workbench.nodeId ?? '')} base={workbenchBase}
          ownerKey={ownerKey} hospitalName={hospitalName} showSourceHospital={!section} canWrite={canShip} standalone initialNodeId={workbench.nodeId}
          initialTree={workbench.tree} replyUnknown={workbench.replyUnknown} autoEditDraft={workbench.editDraft} onChanged={refreshLists}
          autoPreviewDraft={workbench.previewDraft}
          workbenchGuard={workbenchGuard}
          onRecheckAcceptance={canReply && canShip ? () => acceptAndCreateSupplyTree(workbenchBase + '/supply-tree') : undefined} />
        </div>
      </DialogContent>
    </Dialog>}
  </>;
}
