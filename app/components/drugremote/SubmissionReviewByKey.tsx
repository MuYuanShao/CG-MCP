import type {DrugIdentifier} from '../../services/drugCatalogFields';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ApiError } from '../../lib/api';
import { lookupSubmission } from '../../services/drugSubmissions';
import { Button } from '../ui/button';
import SubmissionReview from './SubmissionReview';

export default function SubmissionReviewByKey({ instance, ownerKey, requestKey, onClose, onOpenDrug }: {
  instance: string; ownerKey: string; requestKey: string; onClose: () => void;
  onOpenDrug?: (id: DrugIdentifier) => void;
}) {
  const [selectedId, setSelectedId] = useState('');
  const receipt = useQuery({
    queryKey: ['drug-submission-receipt', instance, ownerKey, requestKey],
    retry: false,
    gcTime: 0,
    staleTime: 0,
    queryFn: async ({ signal }) => {
      const result = await lookupSubmission(instance, requestKey, signal);
      if (result?.accepted !== true || result.submissionKey !== requestKey || !/^[A-Za-z0-9-]{1,36}$/.test(result.id ?? '')) {
        throw new Error('SPD 回执与原提交号不匹配。');
      }
      return result;
    },
  });
  if (receipt.isSuccess && !receipt.isFetching) {
    const id = selectedId || receipt.data.id;
    return <SubmissionReview key={id} instance={instance} ownerKey={ownerKey} id={id}
      onSelect={setSelectedId} onClose={onClose} onOpenDrug={onOpenDrug} />;
  }
  const error = receipt.error instanceof ApiError && receipt.error.status === 404
    ? '暂未查到该提交号对应的本人申请。' : receipt.error?.message;
  return <div className="space-y-2 rounded border p-2">
    {(receipt.isPending || receipt.isFetching) && <p role="status">正在按原提交号查找申请…</p>}
    {receipt.isError && <p role="alert" className="text-red-600">无法打开申请：{error}</p>}
    {receipt.isError && <Button type="button" variant="outline" onClick={() => void receipt.refetch()}>重新查找申请</Button>}
    <Button type="button" variant="outline" onClick={onClose}>关闭资料查看</Button>
  </div>;
}
