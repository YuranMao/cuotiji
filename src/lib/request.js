const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function withTimeout(promise, ms, label = '请求') {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      const timer = setTimeout(() => reject(new Error(`${label}超时（${ms / 1000}秒）`)), ms);
      // 避免定时器在 promise 已完成后仍持有引用
      promise.then(() => clearTimeout(timer), () => clearTimeout(timer));
    }),
  ]);
}

export async function withRetry(fn, { retries = 2, timeout = 15000, delay = 700, label = '请求' } = {}) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await withTimeout(fn(), timeout, label);
    } catch (err) {
      lastError = err;
      if (attempt < retries) await sleep(delay * (attempt + 1));
    }
  }
  throw lastError;
}

// 判断是否是网络/超时类错误（可降级到缓存）
export function isNetworkError(err) {
  const msg = String(err?.message || err || '');
  return /超时|timed?out|timeout|network|网络|fetch|Failed to fetch|ECONN|aborted|中止/i.test(msg);
}
