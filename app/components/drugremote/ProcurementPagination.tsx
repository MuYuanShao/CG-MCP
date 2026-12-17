import { Fragment, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '../ui/button';
import { Pagination, PaginationContent, PaginationEllipsis, PaginationItem } from '../ui/pagination';

export default function ProcurementPagination({
  label, currentPage, pageSize, total, onPageChange, previousLabel, nextLabel, summary, busy = false,
}: {
  label: string;
  currentPage: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  previousLabel: string;
  nextLabel: string;
  summary: ReactNode;
  busy?: boolean;
}) {
  const last = Math.max(0, Math.ceil(total / pageSize) - 1);
  const pageNumbers = [...new Set([0, currentPage - 1, currentPage, currentPage + 1, last])]
    .filter(page => page >= 0 && page <= last).sort((a, b) => a - b);
  return <Pagination aria-label={label} className="flex-wrap gap-3 text-sm">
    <div className="mr-auto text-muted-foreground">{summary}</div>
    <PaginationContent className="ml-auto max-w-full flex-wrap justify-end">
      <PaginationItem>
        <Button type="button" variant="outline" size="icon" className="size-8" aria-label={previousLabel}
          disabled={busy || currentPage === 0} onClick={() => onPageChange(currentPage - 1)}>
          <ChevronLeft aria-hidden="true" />
        </Button>
      </PaginationItem>
      {pageNumbers.map((page, index) => <Fragment key={page}>
        {index > 0 && page > pageNumbers[index - 1]! + 1 && <PaginationItem><PaginationEllipsis /></PaginationItem>}
        <PaginationItem>
          <Button type="button" variant={page === currentPage ? 'default' : 'outline'} size="sm" className="min-w-8"
            aria-label={`第 ${page + 1} 页`} aria-current={page === currentPage ? 'page' : undefined}
            disabled={busy} onClick={() => onPageChange(page)}>{page + 1}</Button>
        </PaginationItem>
      </Fragment>)}
      <PaginationItem>
        <Button type="button" variant="outline" size="icon" className="size-8" aria-label={nextLabel}
          disabled={busy || currentPage >= last} onClick={() => onPageChange(currentPage + 1)}>
          <ChevronRight aria-hidden="true" />
        </Button>
      </PaginationItem>
    </PaginationContent>
  </Pagination>;
}
