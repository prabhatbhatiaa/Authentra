const API_BASE = (
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL || ''
).replace(/\/$/, '');

export function apiUrl(path: string): string {
  return path.startsWith('/') ? `${API_BASE}${path}` : path;
}

export async function apiFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers || {});
  const isFormOrBlob = options.body instanceof FormData || options.body instanceof Blob;
  if (options.body && !isFormOrBlob && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  return fetch(apiUrl(path), {
    ...options,
    headers,
    credentials: 'include',
  });
}

export async function apiJson<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await apiFetch(path, options);
  const rawText = await response.text();
  let data: any = null;

  if (rawText) {
    try {
      data = JSON.parse(rawText);
    } catch {
      data = null;
    }
  }

  if (!response.ok || !data?.success) {
    // 401 aaye toh local cached user hata ke listeners ko notify kar do
    if (response.status === 401) {
      localStorage.removeItem('authentra_user');
      window.dispatchEvent(new Event('authentra_auth_change'));
    }

    let errorMsg = data?.error?.message || `HTTP error ${response.status}`;
    const details = data?.error?.details;
    if (Array.isArray(details) && details.length > 0) {
      errorMsg = details.map((d: { message: string }) => d.message).join('. ');
    }
    throw new Error(errorMsg);
  }

  return data as T;
}
