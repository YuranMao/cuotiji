import { useEffect, useState } from 'react';

// 题目/答案图片本地缓存：Cache Storage 优先，断网时仍可查看已看过的图片。
const CACHE_NAME = 'cuotiji-images';

const canCache = () => typeof caches !== 'undefined' && typeof caches.open === 'function';

export function useCachedImage(url) {
  const [src, setSrc] = useState(url || '');
  useEffect(() => {
    if (!url || url.startsWith('data:') || url.startsWith('blob:') || !canCache()) { setSrc(url || ''); return; }
    let active = true;
    let objectUrl = '';
    const showBlob = blob => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = URL.createObjectURL(blob);
      if (active) setSrc(objectUrl);
    };
    (async () => {
      let cached = null;
      try {
        const cache = await caches.open(CACHE_NAME);
        cached = await cache.match(url);
        if (cached) showBlob(await cached.blob());
        const response = await fetch(url, { mode: 'cors', cache: 'no-store' });
        if (!response.ok) throw new Error(`图片获取失败（${response.status}）`);
        await cache.put(url, response.clone());
        if (!cached) showBlob(await response.blob());
      } catch {
        if (!cached && active) setSrc(url);
      }
    })();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);
  return src || url || '';
}
