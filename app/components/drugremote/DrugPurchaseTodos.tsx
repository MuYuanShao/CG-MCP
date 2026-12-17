import {useQueries, useQuery} from '@tanstack/react-query';
import {getDrugCapabilities, listDrugInstances, listPendingSupplierReturns} from '../../services/drugRemote';
import {drugPurchaseBase, emptyPurchaseFilter, readPurchasePlans, readUnshippedPurchasePlans} from '../../services/drugPurchases';
import {listSubmissions} from '../../services/drugSubmissions';
import {Button} from '../ui/button';

export default function DrugPurchaseTodos({ownerKey, canReply, canSubmit, canSign, canShip, onOpen, onOpenSubmissions, onOpenReturns}: {
  ownerKey: string; canReply: boolean; canSubmit: boolean; canSign: boolean; canShip: boolean;
  onOpen: (instance: string) => void; onOpenSubmissions: () => void; onOpenReturns: (instance: string) => void;
}) {
  const hospitals = useQuery({
    queryKey: ['drug-remote', 'instances', ownerKey],
    queryFn: ({signal}) => listDrugInstances(signal),
  });
  const instances = hospitals.isSuccess ? hospitals.data : [];
  const pending = useQueries({queries: (canReply ? instances : []).map(instance => ({
    queryKey: ['drug-purchase-todos', ownerKey, instance.id],
    queryFn: ({signal}: {signal: AbortSignal}) => readPurchasePlans(drugPurchaseBase(instance.id), 0, {...emptyPurchaseFilter, replyState: 'PENDING'}, signal),
    retry: false,
    refetchInterval: 60_000,
  }))});
  const rejected = useQueries({queries: (canSubmit ? instances : []).map(instance => ({
    queryKey: ['drug-submission-todos', ownerKey, instance.id],
    queryFn: ({signal}: {signal: AbortSignal}) => listSubmissions(instance.id, 1, signal, 'REJECTED'),
    retry: false,
    refetchInterval: 60_000,
  }))});
  const shipping = useQueries({queries: (canShip ? instances : []).map(instance => ({
    queryKey: ['drug-shipping-todos', ownerKey, instance.id],
    queryFn: ({signal}: {signal: AbortSignal}) => readUnshippedPurchasePlans(instance.id, signal),
    retry: false,
    refetchInterval: 60_000,
  }))});
  const returns = useQueries({queries: (canSign ? instances : []).map(instance => ({
    queryKey: ['drug-return-todos', ownerKey, instance.id],
    queryFn: async ({signal}: {signal: AbortSignal}) => {
      const access = await getDrugCapabilities(instance.id, signal);
      if (!access.read || !access.returnSign) return null;
      return listPendingSupplierReturns(instance.id, signal);
    },
    retry: false,
    refetchInterval: 60_000,
  }))});
  return <section className="space-y-3 rounded border bg-white p-4" aria-label="药品业务待办">
    <h2 className="font-medium">药品业务待办</h2>
    {shipping.some(query => query.isPending) && <p role="status">正在核对待发货采购单…</p>}
    {instances.map((instance,index) => {
      const query = shipping[index];
      if (query?.isError) return <p key={instance.id} role="alert">{instance.name}的发货状态暂时无法核对。</p>;
      if (!query?.data?.length) return null;
      return <div key={instance.id} className="flex flex-wrap items-center gap-3">
        <span>{instance.name} · {query.data.length} 张采购单仍有待供货量</span>
        <Button variant="outline" onClick={() => onOpen(instance.id)}>查看采购单</Button>
      </div>;
    })}
    {(hospitals.isPending || pending.some(query => query.isPending)) && <p role="status">正在核对待接单采购单…</p>}
    {hospitals.isError && <p role="alert">无法读取授权医院：{hospitals.error.message}</p>}
    {canReply && hospitals.isSuccess && pending.every(query => query.isSuccess && query.data.totalElements === 0) && <p>暂无待接单采购单。</p>}
    {instances.map((instance, index) => {
      const query = pending[index];
      if (query?.isError) return <p key={instance.id} role="alert">{instance.name}的待接单状态暂时无法核对。</p>;
      if (!query?.data?.totalElements) return null;
      return <div key={instance.id} className="flex flex-wrap items-center gap-3">
        <span>{instance.name} · {query.data.totalElements} 张采购单待接单</span>
        <Button variant="outline" onClick={() => onOpen(instance.id)}>查看采购单</Button>
      </div>;
    })}
    {rejected.some(query => query.isPending) && <p role="status">正在核对资料审批结果…</p>}
    {instances.map((instance, index) => {
      const query = rejected[index];
      if (query?.isError) return <p key={instance.id} role="alert">{instance.name}的资料审批结果暂时无法核对。</p>;
      if (!query?.data?.totalElements) return null;
      return <div key={instance.id} className="flex flex-wrap items-center gap-3">
        <span>{instance.name} · {query.data.totalElements} 条资料申报已驳回</span>
        <Button variant="outline" onClick={onOpenSubmissions}>查看资料申报</Button>
      </div>;
    })}
    {canSubmit && hospitals.isSuccess && rejected.every(query => query.isSuccess && query.data.totalElements === 0) && <p>暂无驳回的资料申报。</p>}
    {returns.some(query => query.isPending) && <p role="status">正在核对退货签收状态…</p>}
    {instances.map((instance, index) => {
      const query = returns[index];
      if (query?.isError) return <p key={instance.id} role="alert">{instance.name}的退货签收状态暂时无法核对。</p>;
      if (!query?.data?.length) return null;
      return <div key={instance.id} className="flex flex-wrap items-center gap-3">
        <span>{instance.name} · {query.data.length} 张待签收退货单 · {query.data.slice(0,3).map(order => order.returnNumber).join('、')}{query.data.length > 3 ? ' 等' : ''}</span>
        <Button variant="outline" onClick={() => onOpenReturns(instance.id)}>查看退货单</Button>
      </div>;
    })}
  </section>;
}
