import { normalizePhone } from './patientRegistry';

export const getPatientAddressStorageKey = (patient) => {
  if (!patient) return null;
  const phone = normalizePhone(patient.phone || patient.contact || '');
  const ownerKey = phone || (patient.id ? String(patient.id).trim() : '');
  return ownerKey ? `zestmed_saved_addresses:${ownerKey}` : null;
};

export const formatSavedAddress = (addr) => {
  if (!addr) return '';
  if (typeof addr === 'string') return addr.trim();
  const street = String(addr.street || addr.addressLine || addr.address || '').trim();
  const city = String(addr.city || addr.district || '').trim();
  const state = String(addr.state || 'Assam').trim();
  const pincode = String(addr.pincode || '').trim();
  const parts = [street, city, state && pincode ? `${state} - ${pincode}` : (state || pincode)].filter(Boolean);
  return parts.join(', ');
};

export const getPatientAddresses = (patient) => {
  if (!patient) return [];
  const scopedKey = getPatientAddressStorageKey(patient);
  if (scopedKey && typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(scopedKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (_) {}
  }

  if (Array.isArray(patient.saved_addresses) && patient.saved_addresses.length > 0) {
    return patient.saved_addresses;
  }

  if (typeof localStorage === 'undefined') return [];
  const patientPhone = normalizePhone(patient.phone || patient.contact || '');
  try {
    const legacy = JSON.parse(localStorage.getItem('zestmed_saved_addresses') || '[]');
    if (!Array.isArray(legacy)) return [];
    return legacy.filter((address) => {
      const addressPhone = normalizePhone(address.phone || address.contact || '');
      const addressUserId = address.userId || address.user_id;
      return Boolean(
        (patientPhone && addressPhone && patientPhone === addressPhone) ||
        (patient.id && addressUserId && String(patient.id) === String(addressUserId))
      );
    });
  } catch (_) {
    return [];
  }
};

export const getPreferredPatientAddress = (patient) => {
  const list = getPatientAddresses(patient);
  if (!list.length) return null;
  return list.find((addr) => Boolean(addr?.isDefault || addr?.is_default)) || list[0];
};

export const savePatientAddressesLocal = (patient, nextAddresses) => {
  const list = Array.isArray(nextAddresses) ? nextAddresses : [];
  const addressesWithOwner = list.map((address) => ({
    ...address,
    phone: address.phone || patient?.phone || patient?.contact || '',
    userId: address.userId || patient?.id || '',
  }));
  const scopedKey = getPatientAddressStorageKey(patient);
  if (scopedKey && typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(scopedKey, JSON.stringify(addressesWithOwner));
    } catch (_) {
      return { ok: false, addresses: addressesWithOwner };
    }
  }
  return { ok: true, addresses: addressesWithOwner };
};
