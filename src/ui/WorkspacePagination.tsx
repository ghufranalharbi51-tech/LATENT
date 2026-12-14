import { ChevronLeft, ChevronRight } from 'lucide-react';

export default function WorkspacePagination({ label, page, pages, onChange }: {
  label: string;
  page: number;
  pages: number;
  onChange: (page: number) => void;
}) {
  if (pages < 2) return null;
  return <nav className="workspace-pagination" aria-label={label}>
    <button type="button" aria-label="Previous page" aria-disabled={page === 0}
      onClick={() => { if (page > 0) onChange(page - 1); }}><ChevronLeft size={16} aria-hidden="true" /></button>
    <span role="status">Page {page + 1} of {pages}</span>
    <button type="button" aria-label="Next page" aria-disabled={page + 1 === pages}
      onClick={() => { if (page + 1 < pages) onChange(page + 1); }}><ChevronRight size={16} aria-hidden="true" /></button>
  </nav>;
}
