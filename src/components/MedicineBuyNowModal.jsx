import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { X, Pill, ShoppingBag, ArrowRight, ShieldCheck, CheckCircle2, Lock, MapPin, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useLocation, DEFAULT_LOCATIONS } from '../context/LocationContext';
import { useToast } from '../context/ToastContext';
import { placeMedicineOrder } from '../services/databaseService';
import { recordAndPlayNotification } from '../utils/notificationSound';
import { calculateBuyNowPricing } from '../utils/cartPricing';
import { getPatientAddresses, getPreferredPatientAddress } from '../utils/patientAddresses';
import RazorpayCheckoutModal from './RazorpayCheckoutModal';

const getInitialPatientName = (user) => {
  const raw = (user?.full_name || user?.name || '').trim();
  return raw && raw !== 'Rahul Verma' && raw !== 'Patient' ? raw : '';
};

const extractMobile10 = (raw) => String(raw || '').replace(/\D/g, '').slice(-10);

export default function MedicineBuyNowModal({ item, onClose }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { currentLocation } = useLocation();
  const { addToast } = useToast();

  const savedAddresses = getPatientAddresses(user);
  const preferredSavedAddress = getPreferredPatientAddress(user);

  const resolveCityOption = (cityName) => {
    const target = String(cityName || '').trim().toLowerCase();
    const match = DEFAULT_LOCATIONS.find((loc) =>
      loc.city.toLowerCase() === target || loc.city.toLowerCase().includes(target) || target.includes(loc.city.toLowerCase().split(' ')[0])
    );
    return match?.city || currentLocation?.city || DEFAULT_LOCATIONS[0].city;
  };

  const [qty, setQty] = useState(() => Math.max(1, Number(item?.quantity) || 1));
  const [selectedAddressId, setSelectedAddressId] = useState(() => preferredSavedAddress?.id || '');
  const [patientName, setPatientName] = useState(() =>
    preferredSavedAddress?.recipientName || preferredSavedAddress?.recipient_name || getInitialPatientName(user)
  );
  const [contactNumber, setContactNumber] = useState(() =>
    extractMobile10(preferredSavedAddress?.phone) || extractMobile10(user?.phone || user?.contact)
  );
  const [district, setDistrict] = useState(() =>
    preferredSavedAddress?.city ? resolveCityOption(preferredSavedAddress.city) : (currentLocation?.city || DEFAULT_LOCATIONS[0].city)
  );
  const [pincode, setPincode] = useState(() =>
    preferredSavedAddress?.pincode || currentLocation?.pincode || DEFAULT_LOCATIONS[0].pincode
  );
  const [address, setAddress] = useState(() =>
    preferredSavedAddress?.street || preferredSavedAddress?.addressLine || preferredSavedAddress?.address || user?.address || ''
  );
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [isOrderConfirmed, setIsOrderConfirmed] = useState(false);
  const [confirmedOrderId, setConfirmedOrderId] = useState('');
  const orderRef = useRef('');
  const paymentHandledRef = useRef(false);

  const applySavedAddress = (savedAddr) => {
    if (!savedAddr) return;
    setSelectedAddressId(savedAddr.id || '');
    const savedName = savedAddr.recipientName || savedAddr.recipient_name;
    if (savedName) setPatientName(savedName);
    const savedPhone = extractMobile10(savedAddr.phone);
    if (savedPhone) setContactNumber(savedPhone);
    if (savedAddr.city || savedAddr.district) setDistrict(resolveCityOption(savedAddr.city || savedAddr.district));
    if (savedAddr.pincode) setPincode(String(savedAddr.pincode).replace(/\D/g, '').slice(0, 6));
    setAddress(savedAddr.street || savedAddr.addressLine || savedAddr.address || '');
  };

  useEffect(() => {
    const preferred = getPreferredPatientAddress(user);
    setQty(Math.max(1, Number(item?.quantity) || 1));
    setSelectedAddressId(preferred?.id || '');
    setPatientName(preferred?.recipientName || preferred?.recipient_name || getInitialPatientName(user));
    setContactNumber(extractMobile10(preferred?.phone) || extractMobile10(user?.phone || user?.contact));
    setDistrict(preferred?.city ? resolveCityOption(preferred.city) : (currentLocation?.city || DEFAULT_LOCATIONS[0].city));
    setPincode(preferred?.pincode || currentLocation?.pincode || DEFAULT_LOCATIONS[0].pincode);
    setAddress(preferred?.street || preferred?.addressLine || preferred?.address || user?.address || '');
    setIsCheckoutOpen(false);
    setIsOrderConfirmed(false);
    setConfirmedOrderId('');
    orderRef.current = '';
    paymentHandledRef.current = false;
  }, [item?.id, item?.quantity, user, currentLocation]);

  if (!item) return null;

  const pricing = calculateBuyNowPricing(item, qty);
  const resolvedPatientName = patientName.trim() || 'Patient';
  const resolvedPhone = contactNumber.trim();
  const formattedDeliveryAddress = `${address.trim()}, ${district}, Assam - ${pincode.trim()}`;

  const handleDistrictChange = (e) => {
    const selectedCity = e.target.value;
    setDistrict(selectedCity);
    const matched = DEFAULT_LOCATIONS.find((loc) => loc.city === selectedCity);
    if (matched?.pincode) {
      setPincode(matched.pincode);
    }
  };

  const handleProceedToCheckout = (e) => {
    if (e) e.preventDefault();
    if (isCheckoutOpen) return;

    if (!patientName.trim()) {
      addToast('Please enter recipient full name.', 'warning');
      return;
    }
    if (!/^\d{10}$/.test(contactNumber.trim())) {
      addToast('Please enter a valid 10-digit mobile number.', 'warning');
      return;
    }
    if (!/^\d{6}$/.test(pincode.trim())) {
      addToast('Please enter a valid 6-digit Assam PIN code.', 'warning');
      return;
    }
    if (!address.trim()) {
      addToast('Please enter your delivery address.', 'warning');
      return;
    }

    paymentHandledRef.current = false;
    orderRef.current = `ZM-ORD-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
    setIsCheckoutOpen(true);
  };

  const handlePaymentSuccess = async (paymentData) => {
    if (paymentHandledRef.current) {
      return { success: false, message: 'This payment has already been processed.' };
    }
    paymentHandledRef.current = true;

    const currentOrderId = orderRef.current || `ZM-ORD-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const recipientName = resolvedPatientName;
    const phone = resolvedPhone;

    const newOrder = {
      id: currentOrderId,
      bookingId: currentOrderId,
      order_number: currentOrderId,
      patientName: recipientName,
      phone,
      patientPhone: phone,
      userId: user?.id || null,
      userEmail: user?.email || '',
      date: new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
      time: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
      status: 'Confirmed',
      hub: district,
      deliveryAddress: formattedDeliveryAddress,
      paymentMethod: paymentData?.method || 'Razorpay',
      paymentStatus: paymentData?.paymentId === 'PAY_ON_DELIVERY'
        ? 'Pending Collection'
        : 'Paid (Online / Razorpay Verified)',
      paymentId: paymentData?.paymentId,
      orderId: paymentData?.orderId,
      subtotal: pricing.finalSellingPrice,
      totalAmount: pricing.payableTotal,
      mrpTotal: pricing.totalMRP,
      savings: pricing.discountAmount,
      deliveryFee: pricing.deliveryCharge,
      items: [
        {
          id: item.id,
          name: item.name,
          manufacturer: item.manufacturer || 'Zestmed Certified Pharma',
          dosage: item.dosage || item.pack || 'Standard Pack',
          quantity: pricing.quantity,
          price: pricing.unitSellingPrice,
          mrp: pricing.unitMrp,
          category: item.category || 'Medicine',
          type: 'medicine',
        },
      ],
    };

    try {
      await placeMedicineOrder(newOrder);
      try {
        recordAndPlayNotification({
          type: 'buy',
          title: 'Medicine Order Confirmed',
          actionText: `Order #${newOrder.id} Confirmed`,
          desc: `Your order for ${item.name} (Qty: ${pricing.quantity}) is confirmed.`,
          sender: 'ZESTMED Express Pharmacy',
          category: 'Medicine Order',
          refId: newOrder.id,
          linkType: 'order',
          phone,
          patientPhone: phone,
          patientName: recipientName,
        });
      } catch (_) {}

      setConfirmedOrderId(newOrder.id);
      setIsCheckoutOpen(false);
      setIsOrderConfirmed(true);
      window.dispatchEvent(new CustomEvent('zestmed_booking_updated'));
      return { success: true };
    } catch (err) {
      paymentHandledRef.current = false;
      const message = err?.message || 'Order could not be saved.';
      addToast(`Payment completed, but order could not be saved. ${message}`, 'error');
      return { success: false, message };
    }
  };

  return (
    <>
      {!isCheckoutOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-fade-in"
          onClick={onClose}
        >
          <div
            className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-md max-h-[92vh] flex flex-col overflow-hidden animate-scale-up"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-6 py-4 border-b border-slate-100 bg-[#F8FAFC] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-teal-50 text-[#007A64] flex items-center justify-center">
                  <ShoppingBag className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-[#0B1E3F]">Instant Buy Now</h3>
                  <p className="text-[11px] text-slate-500 font-medium">Direct checkout without adding to cart</p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-8 h-8 rounded-full border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-100 flex items-center justify-center transition cursor-pointer"
                aria-label="Close Buy Now popup"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isOrderConfirmed ? (
              <div className="p-6 text-center space-y-4">
                <div className="w-14 h-14 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <div>
                  <h4 className="text-lg font-extrabold text-[#0B1E3F]">Order Confirmed!</h4>
                  <p className="text-xs text-slate-500 mt-1">
                    Order <span className="font-mono font-bold text-slate-700">{confirmedOrderId}</span> placed for {item.name}.
                  </p>
                </div>
                <div className="flex flex-col gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      navigate('/patient-dashboard');
                    }}
                    className="w-full py-2.5 bg-[#007A64] hover:bg-[#006852] text-white font-bold text-xs sm:text-sm rounded-xl transition cursor-pointer"
                  >
                    View in Patient Dashboard
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="w-full py-2.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 font-bold text-xs sm:text-sm rounded-xl transition cursor-pointer"
                  >
                    Continue Browsing
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleProceedToCheckout} className="p-6 space-y-4 overflow-y-auto flex-1">
                {/* Selected Medicine Card */}
                <div className="flex items-center gap-4 p-3.5 rounded-2xl bg-[#F8FAFC] border border-slate-200/80">
                  <div className="w-16 h-16 rounded-xl bg-white border border-slate-200/80 flex items-center justify-center overflow-hidden shrink-0">
                    {item.image ? (
                      <img
                        src={item.image}
                        alt={item.name}
                        className="w-full h-full object-contain p-1"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                    ) : (
                      <Pill className="w-7 h-7 text-[#007A64]" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <h4 className="text-sm font-bold text-[#0B1E3F] leading-snug line-clamp-2">
                      {item.name}
                    </h4>
                    {(item.pack || item.packSize) && (
                      <p className="text-[11px] text-slate-500 font-medium mt-0.5 truncate">
                        {item.pack || item.packSize}
                      </p>
                    )}
                    <div className="flex items-center gap-2 mt-2">
                      <span className="text-[11px] font-bold text-slate-600">Quantity:</span>
                      <div className="inline-flex items-center border border-slate-200 rounded-lg bg-white px-1.5 py-0.5">
                        <button
                          type="button"
                          onClick={() => setQty((q) => Math.max(1, q - 1))}
                          className="w-5 h-5 flex items-center justify-center text-slate-600 hover:text-slate-900 font-bold cursor-pointer"
                          aria-label="Decrease quantity"
                        >
                          −
                        </button>
                        <span className="w-6 text-center text-xs font-bold text-slate-900">{pricing.quantity}</span>
                        <button
                          type="button"
                          onClick={() => setQty((q) => q + 1)}
                          className="w-5 h-5 flex items-center justify-center text-slate-600 hover:text-slate-900 font-bold cursor-pointer"
                          aria-label="Increase quantity"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Price Breakdown */}
                <div className="rounded-2xl border border-slate-200/90 p-4 space-y-2.5 text-xs">
                  <div className="flex justify-between text-slate-600">
                    <span>MRP ({pricing.quantity} {pricing.quantity === 1 ? 'item' : 'items'})</span>
                    <span className="font-semibold text-slate-800">₹{pricing.totalMRP.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-emerald-700 font-semibold">
                    <span>Discount ({pricing.discountPercent}% OFF)</span>
                    <span>-₹{pricing.discountAmount.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-slate-700 font-semibold">
                    <span>Selling Price</span>
                    <span>₹{pricing.finalSellingPrice.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Delivery & Handling Charges</span>
                    <span className="font-semibold text-slate-800">₹{pricing.deliveryCharge.toFixed(2)}</span>
                  </div>
                  <div className="border-t border-slate-200 pt-2.5 flex justify-between items-baseline">
                    <span className="text-sm font-extrabold text-[#0B1E3F]">Final Payable Amount</span>
                    <span className="text-lg font-black text-[#007A64]">₹{pricing.payableTotal.toFixed(2)}</span>
                  </div>
                </div>

                {/* Delivery Details & Assam Address */}
                <div className="rounded-2xl border border-slate-200/90 p-3.5 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 font-extrabold text-[#0B1E3F]">
                      <MapPin className="w-3.5 h-3.5 text-[#007A64]" />
                      <span>Delivery Details & Address</span>
                    </div>
                    {savedAddresses.length > 0 && (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {savedAddresses.map((savedAddr) => (
                          <button
                            key={savedAddr.id || savedAddr.label}
                            type="button"
                            onClick={() => applySavedAddress(savedAddr)}
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border transition cursor-pointer ${
                              selectedAddressId === savedAddr.id
                                ? 'bg-teal-50 border-[#007A64] text-[#007A64]'
                                : 'bg-slate-50 border-slate-200 text-slate-600 hover:border-[#007A64]/50'
                            }`}
                          >
                            {savedAddr.label || 'Saved'}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Full Name *</label>
                      <div className="relative">
                        <User className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          required
                          value={patientName}
                          onChange={(e) => setPatientName(e.target.value)}
                          placeholder="Enter recipient name"
                          className="w-full pl-8 pr-2.5 py-2 rounded-xl border border-slate-200 focus:border-[#007A64] outline-none bg-white text-slate-800 font-medium"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Mobile Number *</label>
                      <div className="relative flex items-center">
                        <span className="absolute left-2.5 text-[11px] font-bold text-slate-400">+91</span>
                        <input
                          type="tel"
                          required
                          inputMode="numeric"
                          maxLength={10}
                          value={contactNumber}
                          onChange={(e) => setContactNumber(e.target.value.replace(/\D/g, '').slice(0, 10))}
                          placeholder="10-digit mobile"
                          className="w-full pl-9 pr-2.5 py-2 rounded-xl border border-slate-200 focus:border-[#007A64] outline-none bg-white text-slate-800 font-medium"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Assam Hub / District *</label>
                      <select
                        value={district}
                        onChange={handleDistrictChange}
                        className="w-full pl-2.5 pr-7 py-2 rounded-xl border border-slate-200 focus:border-[#007A64] outline-none bg-white text-slate-800 font-medium truncate"
                      >
                        {DEFAULT_LOCATIONS.map((loc) => (
                          <option key={loc.city} value={loc.city}>
                            {loc.city}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">PIN Code *</label>
                      <input
                        type="text"
                        required
                        inputMode="numeric"
                        maxLength={6}
                        value={pincode}
                        onChange={(e) => setPincode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="781005"
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-200 focus:border-[#007A64] outline-none bg-white text-slate-800 font-medium"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">Delivery Address *</label>
                    <textarea
                      rows={2}
                      required
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="House / Flat No., Building, Street, Landmark in Assam"
                      className="w-full px-2.5 py-2 rounded-xl border border-slate-200 focus:border-[#007A64] outline-none bg-white text-slate-800 font-medium resize-none"
                    />
                  </div>
                </div>

                {/* Proceed to Checkout CTA */}
                <button
                  type="submit"
                  className="w-full py-3 px-5 bg-[#007A64] hover:bg-[#006852] text-white font-extrabold text-sm rounded-xl transition flex items-center justify-center gap-2 shadow-sm cursor-pointer active:scale-95"
                >
                  <Lock className="w-4 h-4" />
                  <span>Proceed to Checkout • ₹{pricing.payableTotal.toFixed(2)}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                  <span>100% Genuine Medicines • Direct Instant Checkout</span>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      <RazorpayCheckoutModal
        isOpen={isCheckoutOpen}
        onClose={() => setIsCheckoutOpen(false)}
        amount={pricing.payableTotal}
        bookingId={orderRef.current}
        bookingType="medicine_order"
        serviceTitle={`${item.name} (Qty: ${pricing.quantity})`}
        bookingData={{
          order_number: orderRef.current,
          patientName: resolvedPatientName,
          phone: resolvedPhone,
          deliveryAddress: formattedDeliveryAddress,
          hub: district,
          subtotal: pricing.finalSellingPrice,
          delivery_fee: pricing.deliveryCharge,
          total_amount: pricing.payableTotal,
          items: [
            {
              id: item.id,
              name: item.name,
              quantity: pricing.quantity,
              price: pricing.unitSellingPrice,
              mrp: pricing.unitMrp,
              category: item.category || 'Medicine',
              type: 'medicine',
            },
          ],
          status: 'Processing',
          order_status: 'Processing',
          paymentStatus: 'Pending',
          paymentMethod: 'Razorpay',
          userId: user?.id || null,
        }}
        orderDetails={{
          itemsCount: pricing.quantity,
          subtotal: pricing.finalSellingPrice,
          deliveryCharge: pricing.deliveryCharge,
          totalAmount: pricing.payableTotal,
          deliveryAddress: formattedDeliveryAddress,
        }}
        onPaymentSuccess={handlePaymentSuccess}
      />
    </>
  );
}
