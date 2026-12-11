/**
 * BloodMatch Enterprise API Client with Cold-Start Resilience
 * Automatically recovers from network blocks and free-tier container sleep (15-20s cold starts)
 */

export const API_BASE_URL = (
  (import.meta as any).env?.VITE_BACKEND_URL ||
  (import.meta as any).env?.VITE_API_URL ||
  ''
).replace(/\/+$/, '');

export interface ApiRequestOptions extends RequestInit {
  timeoutMs?: number;
  retries?: number;
  baseDelayMs?: number;
  skipAuth?: boolean;
}

export interface ApiResponse<T = any> {
  data: T | null;
  error: string | null;
  status: number;
  ok: boolean;
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

let prewarmAttempted = false;

/**
 * Non-blocking backend wake-up ping for Render free-tier cold starts.
 * Safe to call on Login/Signup mount; executes at most once per page load.
 */
export function prewarmBackend(): void {
  if (prewarmAttempted || typeof window === 'undefined') return;
  prewarmAttempted = true;
  const url = `${API_BASE_URL}/health`;
  fetch(url, { method: 'GET', cache: 'no-store' }).catch(() => {});
}

function formatNetworkError(err: any, fallback: string): string {
  const msg = typeof err?.message === 'string' ? err.message : '';
  if (!msg || /signal is aborted|aborted without reason|aborterror|the operation was aborted/i.test(msg)) {
    return 'Server is waking up or taking too long to respond. Please try again in a moment.';
  }
  return msg || fallback;
}

/**
 * Executes fetch with exponential backoff retry to seamlessly absorb cloud container spin-up cold starts.
 * Intercepts TypeError ("Failed to fetch"), timeouts, and gateway errors (502, 503, 504).
 */
export async function fetchWithRetry(
  endpoint: string,
  options: ApiRequestOptions = {}
): Promise<Response> {
  const {
    timeoutMs = 20000,
    retries = 2,
    baseDelayMs = 1000,
    skipAuth = false,
    headers: customHeaders = {},
    ...fetchOptions
  } = options;

  const url = endpoint.startsWith('http://') || endpoint.startsWith('https://')
    ? endpoint
    : `${API_BASE_URL}${endpoint.startsWith('/') ? '' : '/'}${endpoint}`;

  // Attach session authorization token if present
  const headers = new Headers(customHeaders);
  if (!skipAuth && typeof window !== 'undefined') {
    const token = sessionStorage.getItem('bloodmatch_auth_token') || localStorage.getItem('bloodmatch_auth_token');
    if (token && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  // Attach persistent client device ID for hardware session integrity
  if (typeof window !== 'undefined' && !headers.has('X-Device-Id')) {
    try {
      const devId = getPersistentDeviceId();
      if (devId) {
        headers.set('X-Device-Id', devId);
      }
    } catch {
      // Safe fallback
    }
  }

  const method = (fetchOptions.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && !headers.has('Content-Type') && !(fetchOptions.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  let lastError: any = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort('Request timeout');
    }, timeoutMs);

    try {
      const response = await fetch(url, {
        ...fetchOptions,
        headers,
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      // Check if server is in free-tier wake up mode (502 Bad Gateway / 503 Service Unavailable / 504 Gateway Timeout)
      if ([502, 503, 504].includes(response.status) && attempt < retries) {
        const backoff = baseDelayMs * Math.pow(2, attempt) + Math.random() * 200;
        await sleep(backoff);
        continue;
      }

      return response;
    } catch (err: any) {
      clearTimeout(timeoutId);
      lastError = err;

      // Never retry on external caller aborts; DO retry when our own timeout fired (cold-start absorption)
      if (!timedOut && (err?.name === 'AbortError' || controller.signal.aborted)) {
        throw err;
      }

      const isNetworkError =
        timedOut ||
        err instanceof TypeError ||
        err?.message?.includes('Failed to fetch') ||
        err?.message?.includes('NetworkError');

      if (isNetworkError && attempt < retries) {
        const backoff = baseDelayMs * Math.pow(2, attempt) + Math.random() * 200;
        await sleep(backoff);
        continue;
      }

      if (timedOut) {
        throw new Error('Server is waking up or taking too long to respond. Please try again in a moment.');
      }

      throw err;
    }
  }

  throw lastError || new Error(`Failed to connect to BloodMatch API after ${retries} retries.`);
}

function parseErrorMessage(data: any): string | null {
  if (!data) return null;
  if (typeof data.detail === 'string') return data.detail;
  if (Array.isArray(data.detail)) {
    return data.detail.map((d: any) => d.msg || JSON.stringify(d)).join(', ');
  }
  if (typeof data.detail === 'object' && data.detail !== null) {
    return JSON.stringify(data.detail);
  }
  if (typeof data.message === 'string') return data.message;
  if (typeof data.error === 'string') return data.error;
  return null;
}

/**
 * High-level typed API service helper
 */
export const apiClient = {
  async get<T = any>(endpoint: string, options?: ApiRequestOptions): Promise<ApiResponse<T>> {
    try {
      const res = await fetchWithRetry(endpoint, { ...options, method: 'GET' });
      const data = await res.json().catch(() => null);
      return {
        data,
        error: res.ok ? null : (parseErrorMessage(data) || 'Request failed'),
        status: res.status,
        ok: res.ok
      };
    } catch (err: any) {
      return {
        data: null,
        error: formatNetworkError(err, 'Connection failure. Please check your network.'),
        status: 0,
        ok: false
      };
    }
  },

  async post<T = any>(endpoint: string, body?: any, options?: ApiRequestOptions): Promise<ApiResponse<T>> {
    try {
      const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
      const res = await fetchWithRetry(endpoint, {
        ...options,
        method: 'POST',
        body: isFormData ? body : (body !== undefined ? JSON.stringify(body) : undefined)
      });
      const data = await res.json().catch(() => null);
      return {
        data,
        error: res.ok ? null : (parseErrorMessage(data) || 'Request failed'),
        status: res.status,
        ok: res.ok
      };
    } catch (err: any) {
      return {
        data: null,
        error: formatNetworkError(err, 'Connection failure. Please check your network.'),
        status: 0,
        ok: false
      };
    }
  },

  async put<T = any>(endpoint: string, body?: any, options?: ApiRequestOptions): Promise<ApiResponse<T>> {
    try {
      const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
      const res = await fetchWithRetry(endpoint, {
        ...options,
        method: 'PUT',
        body: isFormData ? body : (body !== undefined ? JSON.stringify(body) : undefined)
      });
      const data = await res.json().catch(() => null);
      return {
        data,
        error: res.ok ? null : (parseErrorMessage(data) || 'Request failed'),
        status: res.status,
        ok: res.ok
      };
    } catch (err: any) {
      return {
        data: null,
        error: formatNetworkError(err, 'Connection failure. Please check your network.'),
        status: 0,
        ok: false
      };
    }
  },

  async patch<T = any>(endpoint: string, body?: any, options?: ApiRequestOptions): Promise<ApiResponse<T>> {
    try {
      const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
      const res = await fetchWithRetry(endpoint, {
        ...options,
        method: 'PATCH',
        body: isFormData ? body : (body !== undefined ? JSON.stringify(body) : undefined)
      });
      const data = await res.json().catch(() => null);
      return {
        data,
        error: res.ok ? null : (parseErrorMessage(data) || 'Request failed'),
        status: res.status,
        ok: res.ok
      };
    } catch (err: any) {
      return {
        data: null,
        error: formatNetworkError(err, 'Connection failure. Please check your network.'),
        status: 0,
        ok: false
      };
    }
  },

  async delete<T = any>(endpoint: string, options?: ApiRequestOptions): Promise<ApiResponse<T>> {
    try {
      const res = await fetchWithRetry(endpoint, { ...options, method: 'DELETE' });
      const data = await res.json().catch(() => null);
      return {
        data,
        error: res.ok ? null : (parseErrorMessage(data) || 'Request failed'),
        status: res.status,
        ok: res.ok
      };
    } catch (err: any) {
      return {
        data: null,
        error: formatNetworkError(err, 'Connection failure. Please check your network.'),
        status: 0,
        ok: false
      };
    }
  }
};

/**
 * Donor API Helpers for Cross-Device Global Synchronization
 */
export async function fetchDonorsApi(bloodType?: string, userEmail?: string) {
  const params = new URLSearchParams();
  if (bloodType && bloodType !== 'ALL') params.append('blood_type', bloodType);
  if (userEmail) params.append('user_email', userEmail);
  const endpoint = `/api/donors${params.toString() ? `?${params.toString()}` : ''}`;
  return apiClient.get<any[]>(endpoint);
}

export async function sendDonorOtpApi(email: string, name: string) {
  return apiClient.post<{ message: string; success: boolean; cooldown_seconds: number; dev_otp?: string }>(
    '/api/donors/send-otp',
    { email, name }
  );
}

export async function registerDonorApi(payload: {
  name: string;
  blood_type: string;
  phone: string;
  email: string;
  city: string;
  location?: string;
  hospital?: string;
  age?: number;
  gender?: string;
  user_email?: string;
  otp_code?: string;
}) {
  return apiClient.post<any>('/api/donors', payload);
}

export async function fetchInventoryApi() {
  return apiClient.get<any[]>('/api/inventory');
}

export async function fetchAlertsApi(userEmail?: string) {
  const endpoint = userEmail 
    ? `/api/alerts?user_email=${encodeURIComponent(userEmail)}` 
    : '/api/alerts';
  return apiClient.get<any[]>(endpoint);
}

export async function fetchReadAlertIdsApi(userEmail: string) {
  return apiClient.get<{ ok: boolean; read_alert_ids: string[] }>(`/api/alerts/read-ids?user_email=${encodeURIComponent(userEmail)}`);
}

export async function markAlertsReadApi(payload: { user_email: string; alert_ids?: string[]; mark_all?: boolean }) {
  return apiClient.post<{ ok: boolean; read_alert_ids: string[]; count: number }>('/api/alerts/mark-read', payload);
}

export async function deleteDonorApi(donorId: string, userEmail?: string) {
  const query = userEmail ? `?user_email=${encodeURIComponent(userEmail)}` : '';
  const endpoint = `/api/donors/${encodeURIComponent(donorId)}${query}`;
  return apiClient.delete<{ message: string; deleted_id: string; inventory?: any[] }>(endpoint);
}

export async function fetchEmergencyRequestsApi(userEmail?: string) {
  const params = new URLSearchParams();
  if (userEmail) params.append('user_email', userEmail);
  return apiClient.get<any[]>(`/api/emergency${params.toString() ? `?${params.toString()}` : ''}`);
}

export async function createEmergencyRequestApi(payload: {
  id?: string;
  user_email?: string;
  patient_name: string;
  patient_age?: number;
  hospital?: string;
  hospital_city?: string;
  ward?: string;
  blood_type: string;
  units_needed: number;
  urgency?: string;
  status?: string;
  contact_person: string;
  contact_phone: string;
}) {
  return apiClient.post<any>('/api/emergency', payload);
}

export async function fulfillEmergencyRequestApi(requestId: string, payload: {
  requester_email?: string;
  requester_name?: string;
  donor_id?: string;
  donor_name?: string;
  donor_email?: string;
  selected_donors?: Array<{ id: string; name: string; email: string; blood_type?: string }>;
  fulfilled_via_reserve?: boolean;
  notes?: string;
}) {
  return apiClient.post<{ ok: boolean; message: string; request: any }>(`/api/emergency/${encodeURIComponent(requestId)}/fulfill`, payload);
}

export async function deleteEmergencyRequestApi(requestId: string, userEmail?: string) {
  const params = userEmail ? `?user_email=${encodeURIComponent(userEmail)}` : '';
  return apiClient.delete<{ message: string; deleted_id: string }>(`/api/emergency/${encodeURIComponent(requestId)}${params}`);
}

export async function fetchDeletedEmergencyIdsApi(userEmail?: string) {
  const params = userEmail ? `?user_email=${encodeURIComponent(userEmail)}` : '';
  return apiClient.get<{ deleted_ids: string[] }>(`/api/emergency/deleted-ids${params}`);
}

export async function dispatchEmergencyDonorApi(payload: {
  donor_id?: string;
  donor_name: string;
  donor_email: string;
  donor_phone?: string;
  blood_type?: string;
  patient_name?: string;
  recipient_blood_type?: string;
  units_needed?: number;
  hospital?: string;
  hospital_city?: string;
  locality?: string;
  urgency?: string;
  contact_number?: string;
  emergency_contact?: string;
  clinician_name?: string;
  distance_km?: number;
  custom_message?: string;
  message?: string;
  requester_name?: string;
  requester_email?: string;
  requester_phone?: string;
}) {
  return apiClient.post<{ message: string; success: boolean; ok?: boolean }>('/api/emergency/dispatch-donor', payload);
}

export async function emailEmergencyRosterApi(payload: {
  clinician_email: string;
  clinician_name?: string;
  patient_name: string;
  recipient_blood_type: string;
  units_needed?: number;
  hospital: string;
  locality?: string;
  urgency?: string;
  emergency_phone?: string;
  roster_items: any[];
  pdf_base64?: string;
  pdf_filename?: string;
  dispatch_id?: string;
}) {
  return apiClient.post<{ message: string; success: boolean; has_attachment?: boolean }>('/api/emergency/email-roster', payload);
}

export async function saveEmergencyDocketApi(payload: {
  user_email: string;
  filename: string;
  pdf_base64: string;
}) {
  return apiClient.post<{ message: string; ok: boolean }>('/api/emergency/save-docket', payload);
}

export async function updateEmergencyLiveTrackingApi(requestId: string, liveTracking: boolean, userEmail?: string, updatedAt?: number) {
  return apiClient.patch<{ ok: boolean; request_id: string; live_tracking: boolean; live_tracking_updated_at?: number; message: string }>(
    `/api/emergency/${encodeURIComponent(requestId)}/live-tracking`,
    {
      live_tracking: liveTracking,
      user_email: userEmail,
      updated_at: updatedAt || Date.now()
    }
  );
}

export function getWebSocketUrl(): string {
  const backend = (
    (import.meta as any).env?.VITE_BACKEND_URL ||
    (import.meta as any).env?.VITE_API_URL ||
    ''
  ).replace(/\/+$/, '');

  if (backend.startsWith('https://')) {
    return backend.replace('https://', 'wss://') + '/ws';
  } else if (backend.startsWith('http://')) {
    return backend.replace('http://', 'ws://') + '/ws';
  }

  if (typeof window !== 'undefined') {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws`;
  }
  return 'ws://localhost:8000/ws';
}

export async function fetchSessionsApi() {
  return apiClient.get<any[]>('/api/sessions', {
    timeoutMs: 8000,
    retries: 0
  });
}

export async function revokeSessionApi(sessionId: string) {
  return apiClient.delete<{ message: string; session_id: string; status: string }>(`/api/sessions/${encodeURIComponent(sessionId)}`);
}

export async function revokeOtherSessionsApi() {
  return apiClient.delete<{ message: string; terminated_count: number }>('/api/sessions/others');
}

export const getPersistentDeviceId = (): string => {
  if (typeof window === 'undefined') return 'terminal-default';
  let devId = localStorage.getItem('bloodmatch_client_device_id');
  if (!devId) {
    devId = 'dev-' + Math.random().toString(36).substring(2, 12);
    localStorage.setItem('bloodmatch_client_device_id', devId);
  }
  return devId;
};

export async function toggleSessionPrimaryApi(sessionId: string, isPrimary: boolean) {
  return apiClient.patch<{ status: string; session_id: string; is_primary: boolean; primary_device_ids: string[] }>(
    `/api/sessions/${encodeURIComponent(sessionId)}/primary`,
    { is_primary: isPrimary }
  );
}

export async function fetchSavedPhonesApi(email?: string) {
  const query = email ? `?user_email=${encodeURIComponent(email)}` : '';
  return apiClient.get<{ user_email: string; phone: string | null; saved_phones: string[] }>(`/api/v1/user/saved-phones${query}`);
}

export async function saveUserPhoneApi(phone: string, email?: string) {
  return apiClient.post<{ status: string; saved_phones: string[] }>('/api/v1/user/saved-phones', {
    phone,
    email: email || undefined,
  });
}

export async function fetchVerifiedEmailsApi(email?: string) {
  const query = email ? `?user_email=${encodeURIComponent(email)}` : '';
  return apiClient.get<{ user_email: string; verified_emails: string[] }>(`/api/v1/user/verified-emails${query}`);
}

export async function saveUserVerifiedEmailApi(verifiedEmail: string, email?: string) {
  return apiClient.post<{ status: string; verified_emails: string[] }>('/api/v1/user/verified-emails', {
    verified_email: verifiedEmail,
    email: email || undefined,
  });
}

export async function fetchGpsPermissionApi(email?: string) {
  const query = email ? `?email=${encodeURIComponent(email)}` : '';
  return apiClient.get<{ user_email: string | null; gps_permission_enabled: boolean }>(`/api/user/gps-permission${query}`);
}

export async function updateGpsPermissionApi(enabled: boolean, email?: string) {
  return apiClient.put<{ status: string; user_email: string; gps_permission_enabled: boolean }>('/api/user/gps-permission', {
    enabled,
    user_email: email || undefined,
  });
}

