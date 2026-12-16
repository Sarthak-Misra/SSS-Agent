/**
 * Centralized API Client for Frontend
 * Reads base URL from Vite environment variable VITE_API_BASE_URL.
 * Connects frontend (http://localhost:5173) to backend (http://localhost:3001).
 */

export const API_BASE_URL =
  (import.meta.env.VITE_API_BASE_URL as string) || 'http://localhost:3001';

/**
 * Normalizes an API path and prepends the API base URL.
 *
 * @param path - Relative API route (e.g. '/api/scenarios')
 * @returns Fully qualified backend API URL
 */
export function apiUrl(path: string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const base = API_BASE_URL.replace(/\/+$/, '');
  return `${base}${cleanPath}`;
}

let lastAuthExpiredAt = 0;

/**
 * Standard fetch wrapper that resolves endpoints using VITE_API_BASE_URL.
 */
export async function apiFetch(path: string, options?: RequestInit): Promise<Response> {
  const url = apiUrl(path);
  const token = localStorage.getItem('sss_auth_token');
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options?.headers as Record<string, string> || {}),
  };
  
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const response = await fetch(url, {
    ...options,
    headers,
  });

  // Handle global session expiration on 401 (excluding public auth endpoints)
  if (response.status === 401 && !path.includes('/api/auth/login') && !path.includes('/api/auth/register')) {
    try {
      const clone = response.clone();
      const body = await clone.json();
      if (body.isSessionError || body.error === 'SESSION_EXPIRED' || body.error === 'UNAUTHORIZED_SESSION' || body.message === 'Invalid token') {
        localStorage.removeItem('sss_auth_token');
        localStorage.removeItem('sss_auth_user');
        const now = Date.now();
        if (now - lastAuthExpiredAt > 2000) {
          lastAuthExpiredAt = now;
          console.warn('[apiFetch] Application session expired or invalid. Resetting authentication state.');
          window.dispatchEvent(new CustomEvent('sss_auth_expired', { detail: { message: body.message || 'Session expired' } }));
        }
      }
    } catch {
      // Body not JSON, ignore
    }
  }

  return response;
}

export default {
  API_BASE_URL,
  apiUrl,
  apiFetch,
};
