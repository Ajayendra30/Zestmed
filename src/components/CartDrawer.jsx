import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCart } from '../context/CartContext';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { placeMedicineOrder, bookLabTest, bookWellness } from '../services/databaseService';
import { isLabTestOrPackage, isWellnessPackage } from '../utils/itemClassification';
import { enforceAuth } from '../utils/authGuard';
import { recordAndPlayNotification } from '../utils/notificationSound';
import { FIXED_DELIVERY_CHARGE, roundCurrency } from '../utils/cartPricing';
import { formatSavedAddress, getPreferredPatientAddress } from '../utils/patientAddresses';
import {
  X, Trash2, Plus, Minus, ShoppingBag, ShieldCheck,
  FileText, ArrowRight, CheckCircle2, AlertTriangle, Truck, Lock
} from 'lucide-react';
import RazorpayCheckoutModal from './RazorpayCheckoutModal';

export default function CartDrawer() {
  const {
    isDrawerOpen, closeCart, cartItems,
    removeItem, updateQuantity, clearCart,
    subtotal, totalMRP, totalSavings, totalItemsCount
  } = useCart();
  const { addToast } = useToast();
  const { user, openAuth } = useAuth();
  const navigate = useNavigate();
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const [checkoutComplete, setCheckoutComplete] = useState(false);
  const [hasPendingLabApproval, setHasPendingLabApproval] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const [isRazorpayOpen, setIsRazorpayOpen] = useState(false);
  const [lastPayment, setLastPayment] = useState(null);
  const checkoutStartedRef = useRef(false);
  const paymentHandledRef = useRef(false);
  const checkoutAttemptRef = useRef('');
  const checkoutOrderRef = useRef('');

  if (!isDrawerOpen) return null;

  const deliveryCharge = cartItems.length > 0 ? FIXED_DELIVERY_CHARGE : 0;
  const grandTotal = roundCurrency(subtotal + deliveryCharge);

  const handleOpenRazorpayCheckout = () => {
    if (checkoutStartedRef.current || paymentHandledRef.current || checkoutComplete) return;
    if (!user) {
      closeCart();
      enforceAuth({
        user,
        navigate,
        openAuth,
        toastMessage: 'Please login to checkout and place your order',
        addToast
      });
      return;
    }
    checkoutStartedRef.current = true;
    checkoutAttemptRef.current = `${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
    checkoutOrderRef.current = `ZM-ORD-${checkoutAttemptRef.current}-CART`;
    setIsCheckingOut(true);
    setIsRazorpayOpen(true);
  };

  const handlePaymentSuccess = async (paymentData) => {
    if (paymentHandledRef.current) return { success: false, message: 'This payment has already been processed.' };
    paymentHandledRef.current = true;
    setLastPayment(paymentData);
    setCheckoutError('');
    const checkoutRef = checkoutAttemptRef.current || `${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const isOfflinePayment = !paymentData?.verified && (
      paymentData?.paymentId === 'PAY_ON_DELIVERY' || paymentData?.status === 'Pending Collection'
    );

    try {

    // 1. Process Medicine Orders (pure medicines only)
    const medicineItems = cartItems.filter(i => !isLabTestOrPackage(i));
    if (medicineItems.length > 0) {
      const orderMedTotal = medicineItems.reduce((acc, curr) => acc + (curr.price * (curr.quantity || 1)), 0);
      const orderRef = checkoutOrderRef.current || `ZM-ORD-${checkoutRef}-CART`;
      const newOrder = {
        id: orderRef,
        bookingId: orderRef,
        order_number: orderRef,
        patientName: (user?.full_name || user?.name) && (user.full_name || user.name) !== 'Rahul Verma' ? (user.full_name || user.name) : '',
        phone: user?.phone || user?.contact || '',
        patientPhone: user?.phone || user?.contact || '',
        userId: user?.id || null,
        userEmail: user?.email || '',
        date: new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
        time: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
        status: 'Confirmed',
        hub: 'Dispur Express Delivery Hub, Guwahati',
        deliveryAddress: user?.address || formatSavedAddress(getPreferredPatientAddress(user)) || 'Guwahati Central Delivery Hub, Assam',
        paymentMethod: isOfflinePayment ? 'Cash on Delivery' : `Razorpay (${paymentData?.method || 'UPI'} - Verified)`,
        paymentStatus: isOfflinePayment ? 'Pending (Pay on Delivery)' : 'Paid (Online / Razorpay Verified)',
        paymentId: paymentData?.paymentId,
        orderId: paymentData?.orderId,
        totalAmount: roundCurrency(orderMedTotal + (medicineItems.length > 0 ? FIXED_DELIVERY_CHARGE : 0)),
        mrpTotal: roundCurrency(medicineItems.reduce((acc, curr) => acc + ((curr.mrp || curr.price * 1.25) * (curr.quantity || 1)), 0)),
        savings: roundCurrency(medicineItems.reduce((acc, curr) => acc + (((curr.mrp || curr.price * 1.25) - curr.price) * (curr.quantity || 1)), 0)),
        deliveryFee: medicineItems.length > 0 ? FIXED_DELIVERY_CHARGE : 0,
        trackingSteps: [
          { title: 'Order Placed & Confirmed', time: 'Just now', completed: true, current: true },
          { title: 'Verified by Registered Pharmacist (Guwahati)', time: 'Expected in 15 mins', completed: false },
          { title: 'Cold-pack Packaging & Dispatched', time: 'Expected in 45 mins', completed: false },
          { title: 'Out for Delivery (Assam Hub)', time: 'Expected in 2 hours', completed: false },
          { title: 'Delivered at Doorstep', time: 'Guaranteed Express Delivery', completed: false }
        ],
        items: medicineItems.map(item => ({
          id: item.id,
          name: item.name,
          manufacturer: item.manufacturer || 'Zestmed Certified Pharma',
          dosage: item.dosage || 'Standard Pack',
          quantity: item.quantity || 1,
          price: item.price,
          mrp: item.mrp || Math.round(item.price * 1.25)
        }))
      };

      try {
        await placeMedicineOrder(newOrder);

        // Play audible notification chime & record Buy notification
        recordAndPlayNotification({
          type: 'buy',
          title: 'Medicine Order Confirmed',
          actionText: `Order #${newOrder.id} Confirmed`,
          desc: `Your order for ${newOrder.items.length} items (${newOrder.items.map((i) => i.name).slice(0, 2).join(', ')}${newOrder.items.length > 2 ? '...' : ''}) is confirmed.`,
          sender: 'ZESTMED Express Pharmacy',
          category: 'Medicine Order',
          refId: newOrder.id,
          linkType: 'order',
          phone: newOrder.phone,
          patientPhone: newOrder.phone,
          patientName: newOrder.patientName
        });

      } catch (err) {
        throw err;
      }
    }

    // 2. Process Diagnostic Tests or Wellness Packages (strictly isolated into Lab / Wellness Bookings)
    const diagnosticOrPackageItems = cartItems.filter(i => isLabTestOrPackage(i));
    if (diagnosticOrPackageItems.length > 0) {
      try {
        const newBookings = diagnosticOrPackageItems.map((item, index) => {
          const isPkg = isWellnessPackage(item);
          const bookingRef = `ZM-${isPkg ? 'WEL' : 'LAB'}-${checkoutRef}-${index}`;
          return {
            id: bookingRef,
            bookingId: bookingRef,
            booking_number: bookingRef,
            package_id: isPkg ? item.id : null,
            type: isPkg ? 'Wellness Package' : 'Diagnostic Lab Test',
            itemType: isPkg ? 'wellness' : 'lab',
            serviceType: isPkg ? 'Wellness Package' : 'Diagnostic Lab Test',
            displayType: isPkg ? 'Wellness Health Package' : 'Diagnostic Lab Test',
            testName: item.name,
            testCode: isPkg ? 'WEL-PKG' : (item.testCode || 'DX-781'),
            category: isPkg ? 'Wellness Package' : (item.category || 'Diagnostic Test'),
            bookedDate: new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
            collectionDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
            date: new Date(Date.now() + 86400000).toLocaleDateString('en-IN', { month: 'short', day: 'numeric', year: 'numeric' }),
            time: '07:30 AM - Home Collection',
            patientName: (user?.full_name || user?.name) && (user.full_name || user.name) !== 'Rahul Verma' ? (user.full_name || user.name) : '',
            phone: user?.phone || user?.contact || '',
            patientPhone: user?.phone || user?.contact || '',
            userId: user?.id || null,
            userEmail: user?.email || '',
            status: 'Pending Approval',
            paymentStatus: isOfflinePayment ? 'Pending (Pay on Visit)' : 'Paid (UPI / Razorpay Verified)',
            paymentMethod: isOfflinePayment ? 'Pay on Visit' : `Razorpay (${paymentData?.method || 'UPI'} - Verified)`,
            paymentId: paymentData?.paymentId || '',
            orderId: paymentData?.orderId || '',
            price: item.price || 0,
            totalAmount: (item.price || 0) * (item.quantity || 1),
            specimen: isPkg ? 'Blood & Serum Sample (Fasting)' : (item.specimen || 'Blood / Serum Sample (NABL Barcoded)'),
            collectionAddress: user?.address || formatSavedAddress(getPreferredPatientAddress(user)) || '',
            parametersSummary: item.includes || `${item.name} - Sample Collection Booked`,
            createdAt: new Date().toISOString()
          };
        });

        for (const booking of newBookings) {
          if (booking.itemType === 'wellness') await bookWellness(booking);
          else await bookLabTest(booking);
        }

        // Play audible notification chime & record Book notifications for each lab/wellness booking
        newBookings.forEach((b) => {
          recordAndPlayNotification({
            type: 'book',
            title: `${b.type} Awaiting Approval`,
            actionText: `Booking #${b.bookingId} Pending Approval`,
            desc: `Your booking for ${b.testName} was received and is awaiting laboratory review.`,
            sender: b.labName || 'Dispur Central Pathology Lab',
            category: b.itemType === 'wellness' ? 'Wellness Package' : 'Diagnostic Lab Test',
            status: 'Pending Approval',
            statusBadge: 'bg-amber-50 text-amber-700 border border-amber-200',
            refId: b.bookingId,
            linkType: b.itemType === 'wellness' ? 'wellness' : 'lab',
            phone: b.phone,
            patientPhone: b.phone,
            patientName: b.patientName
          });
        });
        setHasPendingLabApproval(true);

      } catch (err) {
        throw err;
      }
    }

      clearCart();
      setCheckoutComplete(true);
      setIsCheckingOut(false);
      setIsRazorpayOpen(false);
      window.dispatchEvent(new CustomEvent('zestmed_booking_updated'));
      return { success: true };
    } catch (err) {
      paymentHandledRef.current = false;
      const message = err?.message || 'Bookings could not be saved to the database.';
      console.error('Checkout could not be saved to SQLite:', err);
      setCheckoutError(message);
      setIsCheckingOut(false);
      addToast(
        isOfflinePayment
          ? `Order or booking could not be saved. ${message}`
          : `Payment completed, but booking data could not be saved. ${message}`,
        'error'
      );
      return { success: false, message };
    }
  };

  const retrySavingPaidCheckout = async () => {
    if (!lastPayment) return;
    paymentHandledRef.current = false;
    setCheckoutError('');
    setIsCheckingOut(true);
    await handlePaymentSuccess(lastPayment);
  };

  const resetCheckout = () => {
    checkoutStartedRef.current = false;
    paymentHandledRef.current = false;
    checkoutAttemptRef.current = '';
    checkoutOrderRef.current = '';
    setIsCheckingOut(false);
    setCheckoutComplete(false);
    setHasPendingLabApproval(false);
    setCheckoutError('');
    setLastPayment(null);
    closeCart();
  };

  const handleCheckoutModalClose = () => {
    setIsRazorpayOpen(false);
    if (!paymentHandledRef.current) {
      checkoutStartedRef.current = false;
      setIsCheckingOut(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-slate-900/50 backdrop-blur-sm transition-opacity">
      <div className="absolute inset-0" onClick={closeCart} />

      <div className="fixed inset-y-0 right-0 max-w-full flex pl-0 sm:pl-10">
        <div className="w-screen max-w-full sm:max-w-md bg-white shadow-2xl flex flex-col">
          {/* Header */}
          <div className="px-4 sm:px-6 py-4 sm:py-5 border-b border-border bg-surface flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#01333A]/10 text-[#01333A] flex items-center justify-center">
                <ShoppingBag className="w-5 h-5 text-[#01333A]" />
              </div>
              <div>
                <h2 className="text-base font-bold text-dark">Your Healthcare Cart</h2>
                <p className="text-xs text-muted">
                  {totalItemsCount} {totalItemsCount === 1 ? 'item' : 'items'} selected
                </p>
              </div>
            </div>
            <button
              onClick={closeCart}
              className="p-2 rounded-xl text-muted hover:text-dark hover:bg-slate-200 transition"
              aria-label="Close cart"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Checkout Completed State */}
          {checkoutError ? (() => {
            const wasOffline = !lastPayment?.verified && (
              lastPayment?.paymentId === 'PAY_ON_DELIVERY' || lastPayment?.status === 'Pending Collection'
            );
            return (
            <div className="flex-1 p-6 flex flex-col items-center justify-center text-center">
              <AlertTriangle className="w-12 h-12 text-amber-500 mb-4" />
              <h3 className="text-lg font-bold text-dark">
                {wasOffline ? 'Order save needs a retry' : 'Payment received, booking save needs a retry'}
              </h3>
              <p className="text-xs text-muted mt-2 max-w-xs leading-relaxed">
                {wasOffline
                  ? 'Your order or booking has not been confirmed yet, so please retry saving it before leaving this screen.'
                  : 'Your payment was verified. The booking has not been confirmed yet, so please retry saving it before leaving this screen.'}
              </p>
              <p className="text-xs text-rose-700 mt-3 max-w-xs">{checkoutError}</p>
              <button
                type="button"
                disabled={isCheckingOut}
                onClick={retrySavingPaidCheckout}
                className="bg-[#008F83] hover:bg-[#007a70] disabled:opacity-60 text-white font-bold w-full py-3 text-xs sm:text-sm rounded-xl mt-6 transition shadow-sm"
              >
                {isCheckingOut ? 'Saving…' : wasOffline ? 'Retry saving order' : 'Retry saving bookings'}
              </button>
            </div>
            );
          })() : checkoutComplete ? (
            <div className="flex-1 p-6 flex flex-col items-center justify-center text-center">
              <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mb-4">
                <CheckCircle2 className="w-9 h-9" />
              </div>
              <h3 className="text-xl font-bold text-dark">{hasPendingLabApproval ? 'Bookings Awaiting Approval' : 'Order Confirmed!'}</h3>
              <p className="text-xs text-muted mt-2 max-w-xs leading-relaxed">
                {hasPendingLabApproval
                  ? `Thank you, ${user?.name || 'Valued Patient'}! Your lab test or wellness booking is saved and will be confirmed after Lab Executive approval.`
                  : `Thank you, ${user?.name || 'Valued Patient'}! Your order has been registered with Zestmed Central Hub, Guwahati.`}
              </p>
              <div className="flex flex-col gap-2.5 w-full mt-6">
                <button
                  type="button"
                  onClick={() => {
                    resetCheckout();
                    navigate('/patient-dashboard');
                  }}
                  className="bg-[#008F83] hover:bg-[#007a70] text-white font-bold w-full py-3 text-xs sm:text-sm rounded-xl transition shadow-sm active:scale-[0.98] cursor-pointer"
                >
                  View in Patient Dashboard
                </button>
                <button
                  type="button"
                  onClick={resetCheckout}
                  className="bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 font-bold w-full py-2.5 text-xs sm:text-sm rounded-xl transition shadow-2xs active:scale-[0.98] cursor-pointer"
                >
                  Continue Browsing
                </button>
              </div>
            </div>
          ) : cartItems.length === 0 ? (
            /* Empty Cart */
            <div className="flex-1 p-6 flex flex-col items-center justify-center text-center">
              <div className="w-20 h-20 rounded-full bg-[#01333A]/10 text-[#01333A] flex items-center justify-center mb-4">
                <ShoppingBag className="w-10 h-10 stroke-[1.5] text-[#01333A]" />
              </div>
              <h3 className="text-lg font-bold text-dark">Your Cart is Empty</h3>
              <p className="text-xs text-muted mt-1.5 max-w-xs">
                Explore genuine medicines, diagnostic tests, and complete health checkup packages.
              </p>
              <button
                onClick={closeCart}
                className="mt-6 bg-[#01333A] hover:bg-[#002227] text-white font-bold py-3 px-7 rounded-xl text-sm transition shadow-sm active:scale-[0.98]"
              >
                Browse Healthcare Catalog
              </button>
            </div>
          ) : (
            /* Cart with items */
            <>
              {/* Items List */}
              <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 divide-y divide-border/60">
                {cartItems.map((item) => (
                  <div key={item.id} className="pt-4 first:pt-0 flex gap-3.5">
                    {/* Thumbnail or Icon */}
                    {item.image ? (
                      <img
                        src={item.image}
                        alt={item.name}
                        className="w-16 h-16 rounded-xl object-cover border border-border shrink-0 bg-slate-50"
                      />
                    ) : (
                      <div className="w-16 h-16 rounded-xl bg-[#01333A]/10 text-[#01333A] border border-[#01333A]/20 flex flex-col items-center justify-center shrink-0">
                        <FileText className="w-6 h-6 text-[#01333A]" />
                        <span className="text-[9px] font-bold uppercase mt-0.5">Lab Test</span>
                      </div>
                    )}

                    {/* Details */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <h4 className="text-xs font-semibold text-dark truncate leading-snug">
                          {item.name}
                        </h4>
                        <button
                          onClick={() => removeItem(item.id)}
                          className="text-muted hover:text-rose-500 p-1 transition"
                          title="Remove item"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>

                      {item.manufacturer && (
                        <p className="text-[11px] text-muted truncate">{item.manufacturer}</p>
                      )}
                      {item.sampleType && (
                        <p className="text-[11px] text-teal-dark font-medium truncate">
                          Sample: {item.sampleType} • {item.turnaroundTime}
                        </p>
                      )}

                      <div className="flex items-center justify-between mt-2.5">
                        <div className="flex items-baseline gap-1.5">
                          <span className="text-sm font-bold text-dark">₹{item.price.toFixed(2)}</span>
                          {item.mrp && item.mrp > item.price && (
                            <span className="text-xs text-muted line-through">₹{item.mrp.toFixed(2)}</span>
                          )}
                        </div>

                        {/* Quantity Counter */}
                        <div className="flex items-center border border-border rounded-lg bg-surface">
                          <button
                            type="button"
                            onClick={() => updateQuantity(item.id, item.quantity - 1)}
                            className="p-1 hover:bg-slate-200 rounded-l-lg text-dark transition"
                            aria-label="Decrease quantity"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="px-2.5 text-xs font-semibold text-dark">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateQuantity(item.id, item.quantity + 1)}
                            className="p-1 hover:bg-slate-200 rounded-r-lg text-dark transition"
                            aria-label="Increase quantity"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Bill Details */}
              <div className="border-t border-border p-4 sm:p-6 bg-surface space-y-2.5 sm:space-y-3">
                <div className="space-y-1.5 text-xs text-slate-600">
                  <div className="flex justify-between">
                    <span>Items Total (MRP)</span>
                    <span>₹{totalMRP.toFixed(2)}</span>
                  </div>
                  {totalSavings > 0 && (
                    <div className="flex justify-between text-emerald-600 font-medium">
                      <span>Platform Discount Savings</span>
                      <span>-₹{totalSavings.toFixed(2)}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="flex items-center gap-1">
                      <Truck className="w-3.5 h-3.5 text-muted" />
                      Delivery & Handling
                    </span>
                    <span>₹{deliveryCharge.toFixed(2)}</span>
                  </div>
                </div>

                <div className="border-t border-border pt-2 flex justify-between items-baseline">
                  <div>
                    <div className="text-xs text-muted">To Pay</div>
                    <div className="text-lg font-bold text-dark">₹{grandTotal.toFixed(2)}</div>
                  </div>
                  {totalSavings > 0 && (
                    <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">
                      You save ₹{totalSavings.toFixed(2)}
                    </span>
                  )}
                </div>

                {/* Razorpay Checkout Button */}
                <button
                  type="button"
                  disabled={isCheckingOut}
                  onClick={handleOpenRazorpayCheckout}
                  className="w-full bg-[#0284C7] hover:bg-[#0369a1] text-white font-bold py-3 text-sm rounded-xl flex items-center justify-center gap-2 mt-2 transition shadow-md active:scale-[0.98]"
                >
                  <Lock className="w-4 h-4" />
                  <span>Pay via Razorpay • ₹{grandTotal.toFixed(2)}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <div className="flex items-center justify-center gap-2 text-[11px] text-muted pt-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Secured by Razorpay • UPI, Card & NetBanking</span>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Razorpay Checkout Modal */}
      <RazorpayCheckoutModal
        isOpen={isRazorpayOpen}
        onClose={handleCheckoutModalClose}
        amount={grandTotal}
        bookingId={checkoutOrderRef.current}
        bookingType="medicine_order"
        serviceTitle={`ZestMed Pharmacy & Tests Order (${totalItemsCount} items)`}
        bookingData={{
          order_number: checkoutOrderRef.current,
          patientName: user?.name || 'Patient',
          phone: user?.phone || user?.contact || '',
          deliveryAddress: user?.address || formatSavedAddress(getPreferredPatientAddress(user)) || '',
          subtotal,
          delivery_fee: deliveryCharge,
          total_amount: grandTotal,
          items: cartItems.map((item) => ({
            id: item.id,
            name: item.name,
            quantity: item.quantity || 1,
            price: item.price,
            mrp: item.mrp || null,
            category: item.category || null,
            type: item.type || null,
          })),
          status: 'Processing',
          order_status: 'Processing',
          paymentStatus: 'Pending',
          paymentMethod: 'Razorpay',
          userId: user?.id || null,
        }}
        orderDetails={{
          itemsCount: totalItemsCount,
          subtotal,
          deliveryCharge
        }}
        onPaymentSuccess={handlePaymentSuccess}
      />
    </div>
  );
}
