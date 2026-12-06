// src/components/AddAddressModal.jsx
import React, { useEffect, useState } from 'react';
import { X, MapPin, Building, ShieldCheck } from 'lucide-react';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { ASSAM_DISTRICTS } from '../context/LocationContext';
import { ASSAM_DELIVERY_CITIES, resolveAssamCitySelection } from '../utils/assamDeliveryCities';

const DEFAULT_ADDRESS_FORM = {
  label: 'Home',
  recipientName: '',
  phone: '',
  street: '',
  city: 'Guwahati',
  district: 'Kamrup Metropolitan (Guwahati)',
  pincode: '781001',
  isDefault: false,
};

export default function AddAddressModal({ isOpen = true, onClose, onAddAddress, initialAddress = null }) {
  const { addToast } = useToast();
  const { user } = useAuth();
  const [formData, setFormData] = useState(DEFAULT_ADDRESS_FORM);

  useEffect(() => {
    if (!isOpen) return;
    if (!initialAddress) {
      const rawName = String(user?.full_name || user?.name || '').trim();
      const defaultName = rawName && !['Verified Patient', 'Patient'].includes(rawName) ? rawName : '';
      const defaultPhone = String(user?.phone || user?.contact || '').replace(/\D/g, '').slice(-10);
      setFormData({
        ...DEFAULT_ADDRESS_FORM,
        recipientName: defaultName,
        phone: defaultPhone,
      });
      return;
    }
    const resolvedCity = resolveAssamCitySelection(initialAddress.city || 'Guwahati', ASSAM_DISTRICTS, initialAddress.pincode || '781001');
    setFormData({
      label: initialAddress.label || 'Home',
      recipientName: initialAddress.recipientName || initialAddress.recipient_name || '',
      phone: initialAddress.phone || '',
      street: initialAddress.street || initialAddress.addressLine || initialAddress.address || '',
      city: resolvedCity.city,
      district: initialAddress.district || resolvedCity.district,
      pincode: initialAddress.pincode || resolvedCity.pincode,
      isDefault: Boolean(initialAddress.isDefault || initialAddress.is_default)
    });
  }, [isOpen, initialAddress]);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.recipientName.trim() || !formData.phone.trim() || !formData.street.trim()) {
      addToast('Please fill in recipient name, phone, and street address.', 'error');
      return;
    }

    const phoneDigits = formData.phone.replace(/\D/g, '');
    if (phoneDigits.length < 10) {
      addToast('Please enter a valid 10-digit mobile number.', 'error');
      return;
    }

    // Assam PIN Code Validation: Must start with 78
    const cleanPin = formData.pincode.replace(/\D/g, '');
    if (cleanPin.length !== 6 || !cleanPin.startsWith('78')) {
      addToast('ZESTMED currently operates only within Assam. Please provide a valid 6-digit Assam PIN code (e.g., 781001, 785001).', 'error');
      return;
    }

    const newAddress = {
      id: initialAddress?.id || `addr-${Date.now()}`,
      label: formData.label,
      recipientName: formData.recipientName.trim(),
      phone: formData.phone.trim(),
      street: formData.street.trim(),
      city: formData.city,
      district: formData.district,
      state: 'Assam',
      pincode: cleanPin,
      isDefault: formData.isDefault
    };

    const saved = await onAddAddress(newAddress);
    if (saved === false) return;
    addToast(`Address "${newAddress.label}" ${initialAddress ? 'updated' : 'saved'} successfully.`, 'success');
    onClose();

    // Reset
    setFormData(DEFAULT_ADDRESS_FORM);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      {/* Backdrop */}
      <div 
        className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm transition-opacity"
        onClick={onClose}
      />

      {/* Modal Dialog */}
      <div className="relative w-full max-w-lg bg-white rounded-3xl shadow-modal border border-slate-200 overflow-hidden z-10 max-h-[90dvh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-5 sm:px-6 py-4 bg-primary text-white shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-white/20 text-white flex items-center justify-center">
              <MapPin className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">{initialAddress ? 'Edit Delivery Address' : 'Add Delivery Address'}</h3>
              <p className="text-[11px] text-primary-100">Assam Express Medicine & Phlebotomy Collection</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/10 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-4 text-xs overflow-y-auto flex-1 overscroll-contain">
          <div className="flex gap-2">
            {['Home', 'Office', 'Parents / Other'].map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => setFormData({ ...formData, label: type })}
                className={`flex-1 py-2 rounded-xl font-bold border transition text-center ${
                  formData.label === type
                    ? 'bg-primary-50 border-primary text-primary shadow-xs'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {type}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-700 font-bold mb-1">Contact Person Name *</label>
              <input
                type="text"
                required
                value={formData.recipientName}
                onChange={(e) => setFormData({ ...formData, recipientName: e.target.value })}
                placeholder="Enter full name"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-primary text-slate-800"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-bold mb-1">Mobile Number *</label>
              <input
                type="tel"
                required
                value={formData.phone}
                onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                placeholder="+91 92791 25091"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-primary text-slate-800"
              />
            </div>
          </div>

          <div>
            <label className="block text-slate-700 font-bold mb-1">
              Flat / House No., Building, Street & Landmark *
            </label>
            <textarea
              required
              rows={2}
              value={formData.street}
              onChange={(e) => setFormData({ ...formData, street: e.target.value })}
              placeholder="e.g. Flat 3A, Riverview Heights, GS Road, Near Dispur Supermarket"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-primary text-slate-800 resize-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-700 font-bold mb-1">Assam District / City *</label>
              <select
                value={formData.city}
                onChange={(e) => {
                  const nextCity = resolveAssamCitySelection(e.target.value, ASSAM_DISTRICTS, formData.pincode);
                  setFormData((prev) => ({
                    ...prev,
                    city: nextCity.city,
                    district: nextCity.district,
                    pincode: nextCity.pincode,
                  }));
                }}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-primary text-slate-800 bg-white"
              >
                {ASSAM_DELIVERY_CITIES.map((entry) => (
                  <option key={entry.value} value={entry.value}>{entry.label}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-slate-700 font-bold mb-1">Assam PIN Code (78xxxx) *</label>
              <input
                type="text"
                maxLength={6}
                required
                value={formData.pincode}
                onChange={(e) => setFormData({ ...formData, pincode: e.target.value.replace(/\D/g, '') })}
                placeholder="781001"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-primary text-slate-800 font-mono"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <input
              type="checkbox"
              id="isDefault"
              checked={formData.isDefault}
              onChange={(e) => setFormData({ ...formData, isDefault: e.target.checked })}
              className="w-4 h-4 text-primary rounded border-slate-300 focus:ring-primary"
            />
            <label htmlFor="isDefault" className="text-slate-700 font-semibold cursor-pointer">
              Set as default address for medicine deliveries and lab collections
            </label>
          </div>

          <div className="pt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="btn-secondary text-xs py-2 px-4"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary text-xs py-2 px-5 font-bold shadow-sm"
            >
              {initialAddress ? 'Save Changes' : 'Save Address'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
