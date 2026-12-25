const API_BASE = (
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL || ''
).replace(/\/$/, '');

export function apiUrl(path: string): string {
  return path.startsWith('/') ? `${API_BASE}${path}` : path;
}

export async function apiFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers || {});
  if (options.body && !headers.has('Content-Type')) {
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
  const data = await response.json();

  if (!response.ok || !data.success) {
    if (response.status === 401 && !window.location.pathname.includes('/login')) {
      localStorage.removeItem('authentra_user');
      window.dispatchEvent(new Event('authentra_auth_change'));
    }
    let errorMsg = data.error?.message || `HTTP error ${response.status}`;
    if (data.error?.details && Array.isArray(data.error.details) && data.error.details.length > 0) {
      errorMsg = data.error.details.map((d: { message: string }) => d.message).join('. ');
    }
    throw new Error(errorMsg);
  }

  return data as T;
}
