import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || 'https://owuckenvwmdsithqvsod.supabase.co';
const supabaseKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_2Ccd-_BuUgE2RJ35YKyhBA_XhysffVW';

// 给所有请求加超时中止，避免网络异常时无限挂起（控制台出现 ERR_CONNECTION_TIMED_OUT）。
function fetchWithTimeout(input, init = {}) {
  const controller = new AbortController();
  // 存储/上传给更长时间，普通 REST 查询给较短时间。
  const url = typeof input === 'string' ? input : input?.url || '';
  const isUpload = /\/storage\/v1\/object\//i.test(url);
  const ms = isUpload ? 60000 : 25000;
  const timer = setTimeout(() => controller.abort(), ms);
  return fetch(input, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
}

export const sb = createClient(supabaseUrl, supabaseKey, {
  global: { fetch: fetchWithTimeout },
});

export async function uploadImage(input, folder = 'questions') {
  let file = input;
  if (typeof input === 'string') {
    if (!input.startsWith('data:')) return input;
    file = await (await fetch(input)).blob();
  }
  const extension = (file.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
  const path = `${folder}/${Date.now()}-${crypto.randomUUID()}.${extension}`;
  const { error } = await sb.storage.from('cuotiji').upload(path, file, { contentType: file.type });
  if (error) throw error;
  return sb.storage.from('cuotiji').getPublicUrl(path).data.publicUrl;
}
