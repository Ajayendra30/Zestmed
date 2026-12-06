// src/pages/WellnessPackagesPage.jsx
// Pixel-accurate recreation of the exact reference design for ZESTMED Wellness Packages
import React, { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import {
  ShieldCheck, Calendar, ArrowRight, Info, CheckCircle2,
  Heart, FlaskConical, Users, Headphones, Check,
  ClipboardList, Stethoscope, IndianRupee, Laptop, FileText,
  User, Activity, Eye, ChevronRight
} from 'lucide-react';
import { useCart } from '../context/CartContext';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { enforceAuth } from '../utils/authGuard';
import { getWellnessPackages } from '../services/databaseService';
import { isCatalogRecordAvailable } from '../services/catalogManagementService';
import PackageDetailModal from '../components/PackageDetailModal';

// 6 Health Categories matching reference Section 4
const CATEGORIES_DATA = [
  {
    id: 'cat-general',
    name: 'General Wellness',
    subtitle: 'Basic health check for overall well-being',
    image: '/wellness-cat-general.png',
    filterKey: 'general'
  },
  {
    id: 'cat-women',
    name: "Women's Health",
    subtitle: 'Specially designed for women of all ages',
    image: '/wellness-cat-women.png',
    filterKey: 'women'
  },
  {
    id: 'cat-men',
    name: "Men's Health",
    subtitle: 'Focused health check for men',
    image: '/wellness-cat-men.png',
    filterKey: 'men'
  },
  {
    id: 'cat-senior',
    name: 'Senior Wellness',
    subtitle: 'Comprehensive care for 60+ years',
    image: '/wellness-cat-senior.png',
    filterKey: 'senior'
  },
  {
    id: 'cat-lifestyle',
    name: 'Lifestyle Packages',
    subtitle: 'Checkups for active and healthy living',
    image: '/wellness-cat-lifestyle.png',
    filterKey: 'lifestyle'
  },
  {
    id: 'cat-family',
    name: 'Family Packages',
    subtitle: 'Health checkup packages for your entire family',
    image: '/wellness-cat-family.png',
    filterKey: 'family'
  }
];

export default function WellnessPackagesPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, openAuth } = useAuth();
  const { addItem, openCart } = useCart();
  const { addToast } = useToast();

  const [selectedPackage, setSelectedPackage] = useState(null);
  const [packages, setPackages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showAllPackages, setShowAllPackages] = useState(
    location.pathname === '/packages' ||
    Boolean(new URLSearchParams(location.search).get('all'))
  );
  const [selectedCategory, setSelectedCategory] = useState(null);

  // Fetch actual wellness packages from backend API / SQLite database
  useEffect(() => {
    let isMounted = true;
    const fetchPackages = async () => {
      try {
        const data = await getWellnessPackages();
        if (isMounted && data && Array.isArray(data)) {
          setPackages(data.filter(isCatalogRecordAvailable));
        }
      } catch (err) {
        console.warn('Failed to load wellness packages from backend:', err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };
    fetchPackages();
    window.addEventListener('zestmed:catalog-change', fetchPackages);
    return () => {
      isMounted = false;
      window.removeEventListener('zestmed:catalog-change', fetchPackages);
    };
  }, []);

  // Sync route and query params
  useEffect(() => {
    if (location.pathname === '/packages' || location.search.includes('all')) {
      setShowAllPackages(true);
    }
  }, [location.pathname, location.search]);

  const handleToggleViewAll = () => {
    setShowAllPackages((prev) => !prev);
    setSelectedCategory(null);
    scrollToSection('wellness-packages-grid');
  };

  const displayedPackages = useMemo(() => {
    let list = packages;
    if (selectedCategory) {
      const catLower = selectedCategory.toLowerCase();
      const filtered = list.filter(
        (p) =>
          String(p.category || '').toLowerCase() === catLower ||
          String(p.categoryName || '').toLowerCase().includes(catLower)
      );
      return filtered;
    }
    return showAllPackages ? list : list.slice(0, 4);
  }, [packages, selectedCategory, showAllPackages]);

  const handleBookNow = (pkg) => {
    if (!user) {
      enforceAuth({
        user,
        navigate,
        location,
        openAuth,
        toastMessage: 'Please login to book a wellness package',
        pendingAction: { type: 'add_to_cart', item: pkg, itemType: 'package' },
        addToast
      });
      return;
    }
    if (addItem(pkg, 'package')) {
      openCart();
    }
  };

  const scrollToSection = (id) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] font-sans select-none">

      {/* ========================================================================= */}
      {/* 1. HERO SECTION matching exact Reference Image 2                          */}
      {/* ========================================================================= */}
      <section className="relative overflow-hidden w-full border-b border-slate-200/80 bg-[#EBF9F5] min-h-[380px] sm:min-h-[420px] lg:min-h-[460px] xl:min-h-[490px] flex items-stretch">

        {/* Hero Background Image */}
        <div className="absolute inset-0 w-full h-full overflow-hidden pointer-events-none select-none">
          <img
            src="/wellness-hero-bg.jpg"
            alt=""
            className="w-full h-full object-cover object-bottom"
          />
        </div>

        {/* Bottom Curved Wave Accent matching Reference Image 2 */}
        <div className="absolute inset-x-0 bottom-0 pointer-events-none select-none z-10 overflow-hidden leading-none">
          <svg viewBox="0 0 1440 48" fill="none" className="w-full h-6 sm:h-8 lg:h-10" preserveAspectRatio="none">
            <path d="M0 48H1440V30C1260 10 1100 0 940 12C760 26 600 40 420 24C260 10 120 32 0 44V48Z" fill="url(#hero-bottom-grad)" />
            <defs>
              <linearGradient id="hero-bottom-grad" x1="0" y1="0" x2="1440" y2="0" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#007A64" />
                <stop offset="45%" stopColor="#00A67E" />
                <stop offset="100%" stopColor="#006852" />
              </linearGradient>
            </defs>
          </svg>
        </div>

        <div className="relative z-10 w-full px-4 sm:px-6 lg:px-8 xl:px-12 2xl:px-16 pt-5 sm:pt-6 lg:pt-7 pb-4 sm:pb-5 lg:pb-0 min-h-[320px] sm:min-h-[360px] lg:min-h-[400px] xl:min-h-[440px] 2xl:min-h-[470px] flex items-center lg:items-end">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 xl:gap-10 items-center lg:items-end w-full">

            {/* Left Column: Heading, Subtitle & Action CTAs */}
            <div className="lg:col-span-6 xl:col-span-6 z-20 space-y-3.5 sm:space-y-4 text-left self-center py-2 sm:py-3 lg:py-4 max-w-xl">

              {/* Wellness Packages Pill Badge */}
              <div className="inline-flex items-center gap-2 px-3.5 sm:px-4 py-1.5 rounded-full bg-[#E0F5EE] text-[#007A64] border border-[#BCE8DD] text-xs sm:text-sm font-extrabold shadow-2xs">
                <ShieldCheck className="w-4 h-4 text-[#007A64]" />
                <span>Wellness Packages</span>
              </div>

              {/* Headline */}
              <h1 className="text-3xl sm:text-4xl lg:text-[40px] xl:text-[45px] font-black text-[#0B1B2B] leading-[1.15] tracking-tight">
                Preventive Health<br />
                Checkup{' '}
                <span className="text-[#007A64] relative inline-block">
                  Packages
                  <svg
                    className="absolute -bottom-1.5 left-0 w-full h-2.5 text-[#00A67E] pointer-events-none"
                    viewBox="0 0 120 12"
                    fill="none"
                    preserveAspectRatio="none"
                  >
                    <path
                      d="M2 9C30 3 90 2 118 8"
                      stroke="currentColor"
                      strokeWidth="3.2"
                      strokeLinecap="round"
                    />
                  </svg>
                </span>
              </h1>

              {/* Subtitle */}
              <p className="text-sm sm:text-base text-slate-600 font-medium leading-relaxed max-w-md">
                Stay ahead of health problems with our comprehensive wellness packages.
              </p>

              {/* Buttons - Horizontally Aligned in a Single Row */}
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => scrollToSection('wellness-packages-grid')}
                  className="bg-[#007A64] hover:bg-[#006852] text-white font-extrabold text-sm sm:text-base px-6 sm:px-7 py-3 sm:py-3.5 rounded-2xl shadow-xs hover:shadow-md transition flex items-center justify-center gap-2.5 cursor-pointer active:scale-95 whitespace-nowrap shrink-0 min-h-[48px]"
                >
                  <Calendar className="w-5 h-5 shrink-0" />
                  <span>Book a Package</span>
                  <ArrowRight className="w-5 h-5 shrink-0" />
                </button>

                <button
                  type="button"
                  onClick={() => scrollToSection('why-choose-section')}
                  className="bg-white hover:bg-slate-50 text-[#007A64] border-2 border-[#007A64] font-extrabold text-sm sm:text-base px-6 sm:px-7 py-3 sm:py-3.5 rounded-2xl shadow-2xs hover:shadow-sm transition flex items-center justify-center gap-2.5 cursor-pointer active:scale-95 whitespace-nowrap shrink-0 min-h-[48px]"
                >
                  <Info className="w-5 h-5 shrink-0 text-[#007A64]" />
                  <span>Compare Packages</span>
                </button>
              </div>
            </div>

            {/* Right Column: Family Image - Positioned on the RIGHT side, matching Doctor Appointment section */}
            <div className="lg:col-span-6 xl:col-span-6 w-full flex items-end justify-center lg:justify-end relative select-none pointer-events-none self-end z-10 min-w-0">
              <img
                src="/wellness-hero-family.png"
                alt="Preventive Health Checkup Packages Family Protection"
                className="h-auto max-h-[300px] xs:max-h-[340px] sm:max-h-[390px] md:max-h-[430px] lg:max-h-[460px] xl:max-h-[490px] 2xl:max-h-[530px] lg:h-[460px] xl:h-[490px] 2xl:h-[530px] w-auto max-w-full object-contain object-bottom drop-shadow-md transition-all duration-300"
              />
            </div>

          </div>
        </div>
      </section>

      {/* Main Page Container matching Zestmed Standard */}
      <div className="w-full px-4 sm:px-6 lg:px-8 xl:px-12 2xl:px-16 pt-6 sm:pt-8 pb-4 sm:pb-6 space-y-7 sm:space-y-9">

        {/* ========================================================================= */}
        {/* 2. VALUE PROPOSITION STRIP (5 items) matching Reference                   */}
        {/* ========================================================================= */}
        <section className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs py-5 sm:py-6 px-4 sm:px-6 lg:px-8">
          <div className="w-full grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-4 lg:gap-6 divide-y sm:divide-y-0 sm:divide-x divide-slate-100">

            {/* 1. Preventive Care */}
            <div className="flex items-center gap-3.5 pt-2 sm:pt-0 first:pt-0 sm:first:pl-0 pl-1 sm:pl-3 lg:pl-4">
              <div className="shrink-0 flex items-center justify-center text-[#007A64]">
                <Heart className="w-8 sm:w-9 h-8 sm:h-9 text-[#007A64] stroke-[2.2]" />
              </div>
              <div>
                <p className="text-sm sm:text-base font-black text-[#0B1B2B] leading-tight">Preventive Care</p>
                <p className="text-xs sm:text-[13px] text-slate-500 font-medium mt-0.5">Detect health issues early</p>
              </div>
            </div>

            {/* 2. Complete Health Check */}
            <div className="flex items-center gap-3.5 pt-2 sm:pt-0 pl-1 sm:pl-3 lg:pl-4">
              <div className="shrink-0 flex items-center justify-center text-[#007A64]">
                <FlaskConical className="w-8 sm:w-9 h-8 sm:h-9 text-[#007A64] stroke-[2.2]" />
              </div>
              <div>
                <p className="text-sm sm:text-base font-black text-[#0B1B2B] leading-tight">Complete Health Check</p>
                <p className="text-xs sm:text-[13px] text-slate-500 font-medium mt-0.5">All essential tests in one package</p>
              </div>
            </div>

            {/* 3. For All Age Groups */}
            <div className="flex items-center gap-3.5 pt-2 sm:pt-0 pl-1 sm:pl-3 lg:pl-4">
              <div className="shrink-0 flex items-center justify-center text-[#007A64]">
                <Users className="w-8 sm:w-9 h-8 sm:h-9 text-[#007A64] stroke-[2.2]" />
              </div>
              <div>
                <p className="text-sm sm:text-base font-black text-[#0B1B2B] leading-tight">For All Age Groups</p>
                <p className="text-xs sm:text-[13px] text-slate-500 font-medium mt-0.5">Packages for men, women &amp; seniors</p>
              </div>
            </div>

            {/* 4. Expert Consultation */}
            <div className="flex items-center gap-3.5 pt-2 sm:pt-0 pl-1 sm:pl-3 lg:pl-4">
              <div className="shrink-0 flex items-center justify-center text-[#007A64]">
                <ShieldCheck className="w-8 sm:w-9 h-8 sm:h-9 text-[#007A64] stroke-[2.2]" />
              </div>
              <div>
                <p className="text-sm sm:text-base font-black text-[#0B1B2B] leading-tight">Expert Consultation</p>
                <p className="text-xs sm:text-[13px] text-slate-500 font-medium mt-0.5">Guidance from qualified doctors</p>
              </div>
            </div>

            {/* 5. Easy & Quick Booking */}
            <div className="flex items-center gap-3.5 pt-2 sm:pt-0 pl-1 sm:pl-3 lg:pl-4">
              <div className="shrink-0 flex items-center justify-center text-[#007A64]">
                <Headphones className="w-8 sm:w-9 h-8 sm:h-9 text-[#007A64] stroke-[2.2]" />
              </div>
              <div>
                <p className="text-sm sm:text-base font-black text-[#0B1B2B] leading-tight">Easy &amp; Quick Booking</p>
                <p className="text-xs sm:text-[13px] text-slate-500 font-medium mt-0.5">Book online in just a few clicks</p>
              </div>
            </div>

          </div>
        </section>

        {/* ========================================================================= */}
        {/* 3. "Our Wellness Packages" (4 Cards Grid) matching Reference             */}
        {/* ========================================================================= */}
        <section id="wellness-packages-grid" className="space-y-4 sm:space-y-4.5">

          {/* Header Row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <h2 className="text-xl sm:text-2xl font-black text-[#0B1B2B] tracking-tight">
                Our Wellness Packages
              </h2>
              {selectedCategory && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-[#E0F5EE] text-[#007A64] border border-[#BCE8DD]">
                  <span>{CATEGORIES_DATA.find((c) => c.filterKey === selectedCategory)?.name || selectedCategory}</span>
                  <button
                    type="button"
                    onClick={() => setSelectedCategory(null)}
                    className="hover:text-red-500 font-black cursor-pointer text-sm leading-none ml-0.5"
                    title="Clear category filter"
                  >
                    ×
                  </button>
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={handleToggleViewAll}
              className="text-[#007A64] hover:text-[#005c4b] font-extrabold text-xs sm:text-sm flex items-center gap-1.5 hover:underline cursor-pointer bg-transparent border-0 p-0"
            >
              <span>{showAllPackages ? 'Show Featured Packages' : `View All Packages (${packages.length})`}</span>
              <ArrowRight className={`w-4 h-4 transition-transform duration-200 ${showAllPackages ? 'rotate-90' : ''}`} />
            </button>
          </div>

          {/* Packages Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 sm:gap-6 xl:gap-7">
            {displayedPackages.map((pkg) => {
              const IconComp =
                pkg.icon ||
                (pkg.category === 'senior'
                  ? Users
                  : pkg.category === 'family'
                  ? Users
                  : pkg.category === 'lifestyle'
                  ? Activity
                  : pkg.category === 'women'
                  ? User
                  : pkg.category === 'men'
                  ? User
                  : Heart);

              return (
                <div
                  key={pkg.id}
                  className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs hover:shadow-lg transition-all duration-200 p-4 sm:p-5 flex flex-col justify-between group overflow-hidden relative"
                >
                  <div className="space-y-3 min-w-0">

                    {/* Top Header: Icon + Package Name & Subtitle */}
                    <div className="flex items-start gap-3 min-w-0">
                      <div className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl ${pkg.iconColor} flex items-center justify-center shrink-0`}>
                        <IconComp className="w-5 h-5 stroke-[2.2]" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <h3 className="text-sm sm:text-base font-black text-[#0B1B2B] leading-tight group-hover:text-[#007A64] transition-colors truncate">
                          {pkg.name}
                        </h3>
                        <p className="text-[11px] sm:text-xs text-slate-500 font-medium leading-tight mt-0.5 truncate">
                          {pkg.subtitle}
                        </p>
                      </div>
                    </div>

                    {/* Middle: Checklist & Right Illustration Graphic */}
                    <div className="flex items-center justify-between gap-2.5 pt-1 min-h-[85px] sm:min-h-[92px] w-full min-w-0">

                      {/* Left Checklist */}
                      <ul className="space-y-1.5 text-xs text-slate-700 font-semibold flex-1 min-w-0 pr-1">
                        {pkg.tests.map((test, idx) => (
                          <li key={idx} className="flex items-center gap-1.5 leading-snug min-w-0">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 fill-emerald-50" />
                            <span className="truncate block flex-1 min-w-0">{test}</span>
                          </li>
                        ))}
                      </ul>

                      {/* Right Illustration Asset */}
                      <div className="w-14 h-14 sm:w-16 sm:h-16 shrink-0 flex items-center justify-center select-none pointer-events-none relative overflow-hidden">
                        <img
                          src={pkg.image}
                          alt={pkg.name}
                          className="w-full h-full max-w-full max-h-full object-contain drop-shadow-xs"
                        />
                      </div>
                    </div>

                  </div>

                  {/* Bottom: Pricing & Action Button */}
                  <div className="pt-3 mt-3 border-t border-slate-100 space-y-2.5">

                    {/* Pricing Row */}
                    <div className="flex items-center justify-between">
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-[11px] sm:text-xs text-slate-400 line-through font-semibold">
                          ₹{pkg.mrp.toLocaleString('en-IN')}
                        </span>
                        <span className="text-base sm:text-lg font-black text-[#007A64]">
                          ₹{pkg.price.toLocaleString('en-IN')}
                        </span>
                      </div>
                      <span className="text-[10px] sm:text-[11px] font-bold text-rose-600 bg-rose-50 px-2 py-0.5 rounded-full border border-rose-100">
                        {pkg.discount}
                      </span>
                    </div>

                    {/* Book Now Button */}
                    <button
                      type="button"
                      onClick={() => handleBookNow(pkg)}
                      className="w-full bg-[#007A64] hover:bg-[#006852] text-white font-black text-xs sm:text-sm py-2 sm:py-2.5 rounded-xl shadow-xs hover:shadow-md transition flex items-center justify-center gap-1.5 cursor-pointer active:scale-98"
                    >
                      <span>Book Now</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>

                  </div>

                </div>
              );
            })}
            {!loading && displayedPackages.length === 0 && <div className="col-span-full rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm font-semibold text-slate-500">No wellness packages are currently available.</div>}
          </div>

        </section>

        {/* ========================================================================= */}
        {/* 4. "Why Choose ZESTMED for Wellness Packages?" matching Reference        */}
        {/* ========================================================================= */}
        <section id="why-choose-section" className="space-y-5">
          <h2 className="text-2xl sm:text-3xl font-black text-[#0B1B2B] tracking-tight text-center sm:text-left">
            Why Choose ZESTMED for Wellness Packages?
          </h2>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 sm:gap-5">

            {/* 1. Accurate & Reliable */}
            <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs hover:shadow-md transition p-5 sm:p-6 flex flex-col items-center text-center space-y-3">
              <div className="w-12 h-12 flex items-center justify-center text-[#007A64]">
                <Heart className="w-8 sm:w-9 h-8 sm:h-9 text-[#007A64] stroke-[2.2]" />
              </div>
              <h3 className="text-sm sm:text-base font-black text-[#0B1B2B] leading-tight">
                Accurate &amp; Reliable
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 font-medium leading-relaxed">
                NABL-accredited labs
              </p>
            </div>

            {/* 2. Comprehensive Test Coverage */}
            <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs hover:shadow-md transition p-5 sm:p-6 flex flex-col items-center text-center space-y-3">
              <div className="w-12 h-12 flex items-center justify-center text-[#007A64]">
                <ClipboardList className="w-8 sm:w-9 h-8 sm:h-9 text-[#007A64] stroke-[2.2]" />
              </div>
              <h3 className="text-sm sm:text-base font-black text-[#0B1B2B] leading-tight">
                Comprehensive Test Coverage
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 font-medium leading-relaxed">
                Wide range of essential tests
              </p>
            </div>

            {/* 3. Expert Medical Guidance */}
            <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs hover:shadow-md transition p-5 sm:p-6 flex flex-col items-center text-center space-y-3">
              <div className="w-12 h-12 flex items-center justify-center text-[#007A64]">
                <Stethoscope className="w-8 sm:w-9 h-8 sm:h-9 text-[#007A64] stroke-[2.2]" />
              </div>
              <h3 className="text-sm sm:text-base font-black text-[#0B1B2B] leading-tight">
                Expert Medical Guidance
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 font-medium leading-relaxed">
                Reports reviewed by specialists
              </p>
            </div>

            {/* 4. Safe & Hygienic */}
            <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs hover:shadow-md transition p-5 sm:p-6 flex flex-col items-center text-center space-y-3">
              <div className="w-12 h-12 flex items-center justify-center text-[#007A64]">
                <ShieldCheck className="w-8 sm:w-9 h-8 sm:h-9 text-[#007A64] stroke-[2.2]" />
              </div>
              <h3 className="text-sm sm:text-base font-black text-[#0B1B2B] leading-tight">
                Safe &amp; Hygienic
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 font-medium leading-relaxed">
                Highest safety standards
              </p>
            </div>

            {/* 5. Value for Money */}
            <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs hover:shadow-md transition p-5 sm:p-6 flex flex-col items-center text-center space-y-3 col-span-2 sm:col-span-1">
              <div className="w-12 h-12 flex items-center justify-center font-bold text-[#007A64]">
                <IndianRupee className="w-8 sm:w-9 h-8 sm:h-9 text-[#007A64] stroke-[2.2]" />
              </div>
              <h3 className="text-sm sm:text-base font-black text-[#0B1B2B] leading-tight">
                Value for Money
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 font-medium leading-relaxed">
                Affordable & cost-effective
              </p>
            </div>

          </div>
        </section>

        {/* ========================================================================= */}
        {/* 5. "How It Works?" (4 Step Cards) matching Reference                      */}
        {/* ========================================================================= */}
        <section className="space-y-5">
          <h2 className="text-2xl sm:text-3xl font-black text-[#0B1B2B] tracking-tight text-center sm:text-left">
            How It Works?
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-4.5 items-center">

            {/* Step 1: Choose a Package */}
            <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs hover:shadow-md transition p-5 sm:p-6 flex items-start gap-3.5 relative min-h-[110px] sm:min-h-[120px]">
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-[#007A64] text-white flex items-center justify-center font-black text-xs sm:text-sm shrink-0 shadow-2xs">
                1
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 mb-1.5">
                  <Laptop className="w-5 h-5 text-[#007A64] stroke-[2.2]" />
                  <h3 className="text-sm sm:text-base font-black text-[#0B1B2B] leading-tight">
                    Choose a Package
                  </h3>
                </div>
                <p className="text-xs sm:text-sm text-slate-500 font-medium leading-relaxed">
                  Select a wellness package that suits you
                </p>
              </div>
              <ChevronRight className="hidden lg:block w-5 h-5 text-slate-300 absolute -right-2.5 top-1/2 -translate-y-1/2 z-10" />
            </div>

            {/* Step 2: Book & Schedule */}
            <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs hover:shadow-md transition p-5 sm:p-6 flex items-start gap-3.5 relative min-h-[110px] sm:min-h-[120px]">
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-[#007A64] text-white flex items-center justify-center font-black text-xs sm:text-sm shrink-0 shadow-2xs">
                2
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 mb-1.5">
                  <Calendar className="w-5 h-5 text-[#007A64] stroke-[2.2]" />
                  <h3 className="text-sm sm:text-base font-black text-[#0B1B2B] leading-tight">
                    Book &amp; Schedule
                  </h3>
                </div>
                <p className="text-xs sm:text-sm text-slate-500 font-medium leading-relaxed">
                  Pick a date, time, and collection option
                </p>
              </div>
              <ChevronRight className="hidden lg:block w-5 h-5 text-slate-300 absolute -right-2.5 top-1/2 -translate-y-1/2 z-10" />
            </div>

            {/* Step 3: Give Your Sample */}
            <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs hover:shadow-md transition p-5 sm:p-6 flex items-start gap-3.5 relative min-h-[110px] sm:min-h-[120px]">
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-[#007A64] text-white flex items-center justify-center font-black text-xs sm:text-sm shrink-0 shadow-2xs">
                3
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 mb-1.5">
                  <FlaskConical className="w-5 h-5 text-[#007A64] stroke-[2.2]" />
                  <h3 className="text-sm sm:text-base font-black text-[#0B1B2B] leading-tight">
                    Give Your Sample
                  </h3>
                </div>
                <p className="text-xs sm:text-sm text-slate-500 font-medium leading-relaxed">
                  Visit our center or opt for home collection
                </p>
              </div>
              <ChevronRight className="hidden lg:block w-5 h-5 text-slate-300 absolute -right-2.5 top-1/2 -translate-y-1/2 z-10" />
            </div>

            {/* Step 4: Get Your Reports */}
            <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs hover:shadow-md transition p-5 sm:p-6 flex items-start gap-3.5 min-h-[110px] sm:min-h-[120px]">
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-[#007A64] text-white flex items-center justify-center font-black text-xs sm:text-sm shrink-0 shadow-2xs">
                4
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 mb-1.5">
                  <FileText className="w-5 h-5 text-[#007A64] stroke-[2.2]" />
                  <h3 className="text-sm sm:text-base font-black text-[#0B1B2B] leading-tight">
                    Get Your Reports
                  </h3>
                </div>
                <p className="text-xs sm:text-sm text-slate-500 font-medium leading-relaxed">
                  Receive accurate reports online with expert insights
                </p>
              </div>
            </div>

          </div>
        </section>

        {/* ========================================================================= */}
        {/* 6. "Health Packages by Category" matching Reference                       */}
        {/* ========================================================================= */}
        <section className="space-y-5">
          <h2 className="text-2xl sm:text-3xl font-black text-[#0B1B2B] tracking-tight text-center sm:text-left">
            Health Packages by Category
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4.5 sm:gap-5.5">
            {CATEGORIES_DATA.map((cat) => (
              <div
                key={cat.id}
                className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs hover:shadow-md transition-all duration-200 p-4 sm:p-6 flex items-center justify-between gap-3.5 sm:gap-4 group relative overflow-hidden"
              >
                {/* Left Content */}
                <div className="space-y-2.5 sm:space-y-3 min-w-0 flex-1">
                  <div>
                    <h3 className="text-base sm:text-lg font-black text-[#0B1B2B] group-hover:text-[#007A64] transition-colors leading-tight">
                      {cat.name}
                    </h3>
                    <p className="text-xs sm:text-sm text-slate-500 font-medium leading-snug mt-1">
                      {cat.subtitle}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCategory(cat.filterKey);
                      setShowAllPackages(true);
                      scrollToSection('wellness-packages-grid');
                      addToast(`Showing packages for ${cat.name}`, 'info');
                    }}
                    className="inline-flex items-center gap-1.5 sm:gap-2 px-3.5 py-1.5 sm:px-4 sm:py-2 bg-[#007A64] hover:bg-[#006852] text-white text-xs sm:text-sm font-black rounded-xl shadow-2xs transition cursor-pointer active:scale-95"
                  >
                    <span>Explore</span>
                    <ArrowRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  </button>
                </div>

                {/* Right Image Asset - Fully visible without cropping, cutting off, or stretching on mobile */}
                <div className="w-20 h-20 min-[380px]:w-24 min-[380px]:h-24 sm:w-24 sm:h-24 lg:w-28 lg:h-28 shrink-0 select-none pointer-events-none flex items-center justify-center sm:justify-end">
                  <img
                    src={cat.image}
                    alt={cat.name}
                    className="w-full h-full max-h-full max-w-full object-contain object-center sm:object-right drop-shadow-xs group-hover:scale-105 transition-transform duration-300"
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* ========================================================================= */}
        {/* 7. BOTTOM CALL TO ACTION BANNER matching Reference                        */}
        {/* ========================================================================= */}
        <section className="rounded-3xl bg-gradient-to-r from-[#006853] via-[#007A64] to-[#005B48] p-6 sm:p-8 lg:p-10 text-white relative overflow-hidden shadow-lg border border-teal-600/30">

          {/* Subtle Ambient Glow */}
          <div className="absolute top-0 right-1/4 w-60 h-60 bg-teal-300/10 rounded-full blur-3xl pointer-events-none" />

          <div className="relative z-10 flex flex-col md:flex-row items-center justify-between gap-6">

            {/* Left Headline & Subhead */}
            <div className="space-y-2 text-center md:text-left">
              <h2 className="text-2xl sm:text-3xl lg:text-[32px] font-black text-white tracking-tight leading-snug">
                Take a Proactive Step Towards Better Health!
              </h2>
              <p className="text-sm sm:text-base text-teal-100 font-medium leading-relaxed max-w-xl">
                Book a wellness package today and keep your health in check.
              </p>
            </div>

            {/* Right Action Button & Illustration */}
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3.5 sm:gap-5 w-full md:w-auto shrink-0">
              <button
                type="button"
                onClick={() => scrollToSection('wellness-packages-grid')}
                className="w-full sm:w-auto justify-center text-center bg-white hover:bg-slate-50 text-[#007A64] font-black text-sm sm:text-base px-4 sm:px-6 py-3 sm:py-3.5 rounded-2xl shadow-md hover:shadow-lg transition flex items-center gap-2 cursor-pointer active:scale-95"
              >
                <Calendar className="w-5 h-5 text-[#007A64] shrink-0" />
                <span>Book a Wellness Package</span>
                <ArrowRight className="w-5 h-5 text-[#007A64] shrink-0" />
              </button>

              {/* 3D Clipboard & Heart Graphic */}
              <div className="w-14 h-14 sm:w-20 sm:h-20 lg:w-24 lg:h-24 shrink-0 flex items-center justify-center select-none pointer-events-none">
                <img
                  src="/wellness-cta-clipboard.png"
                  alt="Wellness Health Protection"
                  className="max-h-full max-w-full object-contain drop-shadow-md"
                />
              </div>
            </div>

          </div>
        </section>

      </div>

      {/* Interactive Detail Modal */}
      {selectedPackage && (
        <PackageDetailModal
          pkg={selectedPackage}
          onClose={() => setSelectedPackage(null)}
          onScheduleCollection={() => {
            handleBookNow(selectedPackage);
            setSelectedPackage(null);
            openCart();
          }}
        />
      )}

    </div>
  );
}
