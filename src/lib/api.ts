export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T = any>(path: string, options: RequestInit & { json?: any } = {}): Promise<T> {
  const { json, ...rest } = options;
  const headers = new Headers(rest.headers || {});
  let body = rest.body;
  if (json !== undefined) {
    body = JSON.stringify(json);
    headers.set('Content-Type', 'application/json');
  }
  let res: Response;
  try {
    res = await fetch(path, { credentials: 'include', ...rest, headers, body });
  } catch {
    throw new HttpError(0, 'Não foi possível conectar ao servidor. Verifique sua internet e tente novamente.');
  }
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    const msg = data?.error || (res.status === 413 ? 'Arquivo ou requisição muito grande.' : `Erro ${res.status} ao processar a solicitação.`);
    throw new HttpError(res.status, msg);
  }
  return data as T;
}

export async function uploadFile(file: File): Promise<{ url: string; type: 'image' | 'video' | 'audio' | 'document' | 'sticker'; mime: string; name: string; size: number }> {
  const fd = new FormData();
  fd.append('file', file);
  return api('/api/uploads', { method: 'POST', body: fd });
}

export function qs(params: Record<string, string | number | undefined | null>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

export function errorMessage(e: any): string {
  return e?.message || 'Ocorreu um erro inesperado.';
}
