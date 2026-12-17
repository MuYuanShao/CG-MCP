import { useEffect, useRef, useState } from 'react';
import { AnnotationMode, GlobalWorkerOptions, getDocument, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { Button } from './ui/button';

GlobalWorkerOptions.workerSrc = workerUrl;

const assetBase = import.meta.env.DEV
  ? '/node_modules/pdfjs-dist/'
  : `${import.meta.env.BASE_URL}pdf-preview-assets/`;

export default function LicensePdfPreview({ bytes, title }: { bytes: Uint8Array<ArrayBuffer>; title: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [document, setDocument] = useState<PDFDocumentProxy>();
  const [page, setPage] = useState(1);
  const [renderedPage, setRenderedPage] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const loading = getDocument({
      data: bytes.slice(),
      cMapUrl: `${assetBase}cmaps/`,
      standardFontDataUrl: `${assetBase}standard_fonts/`,
      iccUrl: `${assetBase}iccs/`,
      wasmUrl: `${assetBase}wasm/`,
      useWasm: false,
      enableXfa: false,
      disableWorkerRendering: true,
    });
    void loading.promise.then(value => {
      if (active) setDocument(value);
    }).catch(() => {
      if (active) setError('无法读取此 PDF，请下载原件查看。');
    });
    return () => {
      active = false;
      void loading.destroy().catch(() => undefined);
    };
  }, [bytes]);

  useEffect(() => {
    if (!document) return;
    const target = canvas.current;
    if (!target) return;
    let active = true;
    let render: RenderTask | undefined;
    void document.getPage(page).then(pdfPage => {
      if (!active) return;
      const size = pdfPage.getViewport({ scale: 1 });
      // Bound the canvas allocation even for oversized and scanned pages.
      const viewport = pdfPage.getViewport({ scale: Math.min(2, 1500 / size.width, 2200 / size.height) });
      target.width = Math.ceil(viewport.width);
      target.height = Math.ceil(viewport.height);
      render = pdfPage.render({ canvas: target, viewport, annotationMode: AnnotationMode.ENABLE });
      return render.promise;
    }).then(() => {
      if (active) setRenderedPage(page);
    }).catch(() => {
      if (active) setError('此页无法预览，请下载原件查看。');
    });
    return () => {
      active = false;
      render?.cancel();
    };
  }, [document, page]);

  if (error) return <p role="alert" className="text-sm text-destructive">{error}</p>;
  return <div className="space-y-2">
    <div className="max-h-[60vh] overflow-auto rounded border border-border bg-muted/40 p-2">
      {renderedPage !== page && <p role="status" className="p-2 text-sm">正在绘制 PDF…</p>}
      <canvas ref={canvas} role="img" aria-label={`${title} 第 ${page} 页`}
        className={`mx-auto h-auto max-w-full bg-white ${renderedPage === page ? 'block' : 'hidden'}`} />
    </div>
    {document && document.numPages > 1 && <nav aria-label="PDF 分页" className="flex items-center justify-center gap-3 text-sm">
      <Button type="button" size="sm" variant="outline" disabled={page === 1 || renderedPage !== page}
        onClick={() => setPage(page - 1)}>上一页</Button>
      <span>第 {page} / {document.numPages} 页</span>
      <Button type="button" size="sm" variant="outline" disabled={page === document.numPages || renderedPage !== page}
        onClick={() => setPage(page + 1)}>下一页</Button>
    </nav>}
  </div>;
}
