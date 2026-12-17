import { lazy, Suspense, useEffect, useState } from 'react';
import { Button } from './ui/button';

const LicensePdfPreview = lazy(() => import('./LicensePdfPreview'));

export default function LicenseAttachment({ content, contentType, title }: { content: string; contentType: string; title: string }) {
  const [attachment, setAttachment] = useState<{ url: string; bytes: Uint8Array<ArrayBuffer> }>();
  const [error, setError] = useState('');
  useEffect(() => {
    setAttachment(undefined);
    setError('');
    if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf'].includes(contentType)) {
      setError('该附件格式暂不支持预览');
      return;
    }
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = Uint8Array.from(atob(content), char => char.charCodeAt(0));
    } catch {
      setError('附件内容无法读取');
      return;
    }
    if (!bytes.length) {
      setError('附件内容为空');
      return;
    }
    if (contentType === 'application/pdf' && String.fromCharCode(...bytes.subarray(0, 5)) !== '%PDF-') {
      setError('附件不是有效的 PDF 文件');
      return;
    }
    const objectUrl = URL.createObjectURL(new Blob([bytes], { type: contentType }));
    setAttachment({ url: objectUrl, bytes });
    return () => URL.revokeObjectURL(objectUrl);
  }, [content, contentType]);
  if (error) return <p role="alert">{error}</p>;
  if (!attachment) return <p role="status">正在准备预览…</p>;
  const { url, bytes } = attachment;
  return contentType === 'application/pdf'
    ? <div className="space-y-3">
      <Suspense fallback={<p role="status">正在加载 PDF 预览…</p>}>
        <LicensePdfPreview key={url} bytes={bytes} title={title} />
      </Suspense>
      <Button asChild variant="outline">
        <a href={url} download={/\.pdf$/i.test(title) ? title : `${title}.pdf`}>下载 PDF</a>
      </Button>
    </div>
    : <img src={url} alt={title} onError={() => setError('图片无法预览')} className="mx-auto max-h-[65vh] max-w-full object-contain" />;
}
