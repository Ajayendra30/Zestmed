import { DatabaseQueryBuilder } from './queryBuilder.js';
import { resolveApiUrl } from './apiUrl.js';

const storageTokens = new Map();
const channels = new Set();

const extractRequestPath = (input) => {
  if (!input) return '';
  if (typeof input === 'string') return input;
  if (typeof input?.url === 'string') return input.url;
  return '';
};

const isStaffPortalPath = () => {
  try {
    if (typeof window === 'undefined') return false;
    const pathname = String(window.location?.pathname || '');
    const hostname = String(window.location?.hostname || '').toLowerCase();
    if (/^\/(?:admin|admin-dashboard|lab|lab-dashboard)(?:\/|$)/i.test(pathname)) {
      return true;
    }
    if (
      hostname === 'admin.zestmed.com' ||
      hostname === 'admin.localhost' ||
      hostname === 'lab.zestmed.com' ||
      hostname === 'lab.localhost'
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
};

const isStaffEndpointPath = (path = '') => {
  return (
    /\/api\/v1\/(?:admin|lab|staff-auth|lab-executives|inventory)(?:\/|$)/i.test(path) ||
    /\/api\/v1\/users(?:\/(?!me(?:\/|$|\?))|$)/i.test(path) ||
    /\/api\/bookings\/[^/]+\/[^/]+\/review(?:\/|$|\?)/i.test(path) ||
    /\/api\/prescriptions\/status(?:\/|$|\?)/i.test(path) ||
    /\/api\/reviews\/(?:status|moderate|reply)(?:\/|$|\?)/i.test(path) ||
    /\/api\/support\/(?:status|reply)(?:\/|$|\?)/i.test(path) ||
    /\/api\/audit-logs(?:\/|$|\?)/i.test(path)
  );
};

const encodeLegacyUserClaim = () => {
  const user = JSON.parse(sessionStorage.getItem('zestmed_user') || 'null');
  if (!user || typeof user !== 'object') return '';
  const claims = {
    id: user.id || user.phone || user.contact,
    phone: user.phone || user.contact || user.cleanPhone || '',
    name: user.name || 'Patient',
    email: user.email || null,
    address: user.address || null,
    role: user.role || 'Patient',
  };
  const bytes = new TextEncoder().encode(JSON.stringify(claims));
  let binary = '';
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary);
};

export const buildSessionToken = (targetUrl = '') => {
  try {
    const path = extractRequestPath(targetUrl);
    const staffToken = sessionStorage.getItem('zestmed_staff_token');
    const patientToken = sessionStorage.getItem('zestmed_patient_token');

    if (/\/api\/v1\/patient(?:\/|$)/i.test(path)) {
      return patientToken || encodeLegacyUserClaim();
    }
    if (isStaffEndpointPath(path)) {
      return staffToken || '';
    }
    if (isStaffPortalPath()) {
      return staffToken || '';
    }
    if (patientToken) return patientToken;
    const legacyUser = (() => {
      try { return JSON.parse(sessionStorage.getItem('zestmed_user') || 'null'); } catch { return null; }
    })();
    if (staffToken && (!legacyUser || /admin|lab/i.test(String(legacyUser.role || '')))) {
      return staffToken;
    }
    return encodeLegacyUserClaim() || staffToken || '';
  } catch {
    return '';
  }
};

export const getDatabaseAuthHeaders = (targetUrl = '') => {
  const token = buildSessionToken(targetUrl);
  return token ? { Authorization: `Bearer ${token}` } : {};
};

let pendingPortalSessionPromise = null;

const getActiveStaffPortal = () => {
  try {
    if (typeof window === 'undefined') return null;
    const pathname = String(window.location?.pathname || '');
    const hostname = String(window.location?.hostname || '').toLowerCase();
    if (/^\/(?:admin|admin-dashboard)(?:\/|$)/i.test(pathname) || hostname === 'admin.zestmed.com' || hostname === 'admin.localhost') {
      return 'admin';
    }
    if (/^\/(?:lab|lab-dashboard)(?:\/|$)/i.test(pathname) || hostname === 'lab.zestmed.com' || hostname === 'lab.localhost') {
      return 'lab';
    }
    return null;
  } catch {
    return null;
  }
};

const refreshStaffPortalToken = async (portal) => {
  if (!portal) return '';
  if (pendingPortalSessionPromise) return pendingPortalSessionPromise;
  pendingPortalSessionPromise = (async () => {
    try {
      const response = await fetch(resolveApiUrl(`/api/v1/staff-auth/${portal}/portal-session`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!response.ok) return '';
      const data = await response.json();
      if (data?.token) {
        try {
          sessionStorage.setItem('zestmed_staff_token', data.token);
          if (data.user) sessionStorage.setItem('zestmed_staff_user', JSON.stringify(data.user));
        } catch {}
        return data.token;
      }
      return '';
    } catch {
      return '';
    } finally {
      pendingPortalSessionPromise = null;
    }
  })();
  return pendingPortalSessionPromise;
};

export const apiFetch = async (input, init = {}) => {
  const path = extractRequestPath(input);
  const portal = getActiveStaffPortal();
  if (portal && !/\/api\/v1\/staff-auth\//i.test(path)) {
    try {
      if (!sessionStorage.getItem('zestmed_staff_token')) {
        await refreshStaffPortalToken(portal);
      }
    } catch {}
  }

  const headers = new Headers({ ...getDatabaseAuthHeaders(input), ...(init.headers || {}) });
  const resolvedInput = typeof input === 'string' ? resolveApiUrl(input) : input;
  const response = await fetch(resolvedInput, { ...init, headers });

  if (response.status === 401 && portal && !/\/api\/v1\/staff-auth\//i.test(path)) {
    const freshToken = await refreshStaffPortalToken(portal);
    if (freshToken) {
      const retryHeaders = new Headers({ ...(init.headers || {}), Authorization: `Bearer ${freshToken}` });
      return fetch(resolvedInput, { ...init, headers: retryHeaders });
    }
  }
  return response;
};

const parseResponse = async (response) => {
  try {
    const result = await response.json();
    if (!response.ok || result?.success === false) {
      return { data: null, error: result?.error || { code: result?.code, message: result?.message || `Request failed (${response.status}).` } };
    }
    return { data: result?.data ?? result, error: null };
  } catch {
    return { data: null, error: { message: 'The local database API returned an invalid response.' } };
  }
};

const emitDatabaseChange = (detail) => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('zestmed:database-change', { detail }));
  }
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const broadcast = new BroadcastChannel('zestmed-database');
      broadcast.postMessage(detail);
      broadcast.close();
    } catch (_) {}
  }
};

const executeDatabaseQuery = async (payload) => {
  let response;
  try {
    const token = buildSessionToken('/api/database/query');
    response = await fetch(resolveApiUrl('/api/database/query'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(payload),
    });
  } catch {
    return { data: null, error: { message: 'The SQLite database service could not be reached.' } };
  }

  const result = await parseResponse(response);
  if (!result.error && payload.operation !== 'select') {
    const records = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];
    const eventType = payload.operation === 'insert' || payload.operation === 'upsert'
      ? 'INSERT'
      : payload.operation === 'update' ? 'UPDATE' : 'DELETE';
    records.forEach((row) => emitDatabaseChange({
      schema: 'main',
      table: payload.table,
      eventType,
      new: eventType === 'DELETE' ? null : row,
      old: eventType === 'DELETE' ? row : null,
    }));
  }
  return result;
};

const encodeStorageFile = async (file) => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const chunkSize = 0x8000;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
};

const storageRequest = async (path, body, method = 'POST') => {
  const token = buildSessionToken(path);
  try {
    const response = await fetch(resolveApiUrl(path), {
      method,
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const result = await parseResponse(response);
    return { data: result.data, error: result.error };
  } catch {
    return { data: null, error: { message: 'The local file service could not be reached.' } };
  }
};

const storage = {
  from(bucket) {
    return {
      async upload(path, file, options = {}) {
        if (!file) return { data: null, error: { message: 'A file is required.' } };
        const result = await storageRequest('/api/storage/upload', {
          bucket,
          path,
          contentType: options.contentType || file.type || 'application/octet-stream',
          upsert: options.upsert === true,
          data: await encodeStorageFile(file),
        });
        if (!result.error && result.data?.token) storageTokens.set(`${bucket}/${result.data.path || path}`, result.data.token);
        return result;
      },

      getPublicUrl(path) {
        const cleanPath = String(path || '').split('?')[0];
        const token = storageTokens.get(`${bucket}/${cleanPath}`) || '';
        const params = new URLSearchParams({ bucket, path: cleanPath });
        if (token) params.set('token', token);
        return { data: { publicUrl: resolveApiUrl(`/api/storage/file?${params.toString()}`) } };
      },

      async createSignedUrl(path, expiresIn = 3600) {
        return storageRequest('/api/storage/sign', { bucket, path, expiresIn });
      },

      async remove(paths = []) {
        return storageRequest('/api/storage/delete', { bucket, paths });
      },
    };
  },
};

const databaseClient = {
  from(table) {
    return new DatabaseQueryBuilder(table, executeDatabaseQuery);
  },
  storage,
  channel(name) {
    const listeners = [];
    const channel = {
      name,
      on(_type, filter, callback) {
        listeners.push({ filter: filter || {}, callback });
        return channel;
      },
      subscribe() {
        const listener = (event) => {
          const detail = event?.detail || event?.data;
          if (!detail) return;
          listeners.forEach(({ filter, callback }) => {
            if (filter.table && filter.table !== detail.table) return;
            if (filter.event && filter.event !== '*' && filter.event !== detail.eventType) return;
            callback({
              schema: 'main',
              table: detail.table,
              eventType: detail.eventType,
              new: detail.new,
              old: detail.old,
            });
          });
        };
        if (typeof window !== 'undefined') window.addEventListener('zestmed:database-change', listener);
        let broadcast;
        if (typeof BroadcastChannel !== 'undefined') {
          try {
            broadcast = new BroadcastChannel('zestmed-database');
            broadcast.addEventListener('message', listener);
          } catch (_) {}
        }
        channel.unsubscribe = () => {
          if (typeof window !== 'undefined') window.removeEventListener('zestmed:database-change', listener);
          broadcast?.close();
          channels.delete(channel);
        };
        channels.add(channel);
        return channel;
      },
      unsubscribe() {
        channel.unsubscribe?.();
      },
    };
    return channel;
  },
  removeChannel(channel) {
    channel?.unsubscribe?.();
    channels.delete(channel);
  },
};

export const isDatabaseConfigured = () => true;
export { databaseClient };
export default databaseClient;
