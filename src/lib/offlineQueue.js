import { isNetworkError } from './request';

// 离线写队列：更新类操作在断网时先落本地，恢复网络后按顺序补写。
const DB_NAME = 'CuotijiOffline';
const STORE = 'queue';
const DB_VERSION = 1;

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore(mode, fn) {
  const db = await openDb();
  try {
    const transaction = db.transaction(STORE, mode);
    const result = await fn(transaction.objectStore(STORE));
    await new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    return result;
  } finally { db.close(); }
}

const keyOf = task => JSON.stringify(task.key || null);

export async function listQueue() {
  try {
    return await withStore('readonly', store => new Promise((resolve, reject) => {
      const request = store.getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    }));
  } catch { return []; }
}

export async function countQueue() {
  return (await listQueue()).length;
}

// 同一行同一字段的多次修改合并为一条，避免队列膨胀。
export async function enqueue({ table, key, payload }) {
  const entry = { table, key, payload, queued_at: new Date().toISOString() };
  return withStore('readwrite', store => new Promise((resolve, reject) => {
    const request = store.getAll();
    request.onsuccess = () => {
      const rows = request.result || [];
      const existing = rows.find(row => row.table === table && keyOf(row) === keyOf(entry));
      if (existing) store.put({ ...existing, payload: { ...existing.payload, ...payload } });
      else store.add(entry);
      resolve();
    };
    request.onerror = () => reject(request.error);
  }));
}

async function removeTasks(ids) {
  if (!ids.length) return;
  try {
    await withStore('readwrite', store => { ids.forEach(id => store.delete(id)); });
  } catch { /* 删除失败时下次会重复补写，更新操作可重复执行 */ }
}

// 依次补写；遇到网络错误立即停止（保留剩余任务），非网络错误则跳过，避免阻塞队列。
export async function flushQueue(send) {
  const rows = await listQueue();
  if (!rows.length) return { sent: 0, remaining: 0, skipped: 0 };
  const done = [];
  let skipped = 0;
  for (const row of rows) {
    try {
      await send(row);
      done.push(row.id);
    } catch (err) {
      if (isNetworkError(err)) break;
      skipped += 1;
      done.push(row.id);
    }
  }
  await removeTasks(done);
  return { sent: done.length - skipped, remaining: rows.length - done.length, skipped };
}

// 把尚未同步的本地修改叠加到服务端/缓存数据上，避免刷新后改动“回退”。
export function applyQueuedUpdates(data, tasks) {
  if (!tasks?.length || !data) return data;
  const next = { ...data };
  for (const task of tasks) {
    if (!task.table || task.key?.column !== 'id') continue;
    next[task.table] = (next[task.table] || []).map(row => row.id === task.key.value ? { ...row, ...task.payload } : row);
  }
  return next;
}
