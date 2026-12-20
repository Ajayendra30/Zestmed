// src/pages/Home.jsx
// Complete combined ZESTMED homepage following the 11 major healthcare specifications
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import Hero from '../components/Hero';
import SearchSection from '../components/SearchSection';
import PopularMedicinesAndTests from '../components/PopularMedicinesAndTests';
import HomeFeaturesOverview from '../components/HomeFeaturesOverview';
import Testimonials from '../components/Testimonials';
import FAQ from '../components/FAQ';
import ProductDetailModal from '../components/ProductDetailModal';
import MedicineBuyNowModal from '../components/MedicineBuyNowModal';
import TestDetailModal from '../components/TestDetailModal';
import PopularTestBookModal from '../components/PopularTestBookModal';
import PackageDetailModal from '../components/PackageDetailModal';
import BookDoctorModal from '../components/BookDoctorModal';
import BookPhysioModal from '../components/BookPhysioModal';
import SeniorCitizenPickUpModal from '../components/SeniorCitizenPickUpModal';

export default function Home({ 
  searchInputRef,
  isDoctorModalOpen: externalDoctorOpen,
  setIsDoctorModalOpen: externalSetDoctorOpen,
  isPhysioModalOpen: externalPhysioOpen,
  setIsPhysioModalOpen: externalSetPhysioOpen,
  isSurgeryModalOpen: externalSurgeryOpen,
  setIsSurgeryModalOpen: externalSetSurgeryOpen,
  isSeniorPickupOpen: externalSeniorOpen,
  setIsSeniorPickupOpen: externalSetSeniorOpen
}) {
  const navigate = useNavigate();
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [buyNowProduct, setBuyNowProduct] = useState(null);
  const [selectedTest, setSelectedTest] = useState(null);
  const [bookNowTest, setBookNowTest] = useState(null);
  const [selectedPackage, setSelectedPackage] = useState(null);

  useEffect(() => {
    const handleResumeBookTest = (event) => {
      if (event?.detail?.type === 'popular_book_test' && event?.detail?.test) {
        setBookNowTest(event.detail.test);
      } else if (event?.detail?.type === 'buy_now' && event?.detail?.item) {
        setBuyNowProduct(event.detail.item);
      }
    };
    window.addEventListener('zestmed:resume-action', handleResumeBookTest);
    return () => window.removeEventListener('zestmed:resume-action', handleResumeBookTest);
  }, []);

  // Local modal states fallback if not controlled externally
  const [localDoctorOpen, setLocalDoctorOpen] = useState(false);
  const [localPhysioOpen, setLocalPhysioOpen] = useState(false);
  const [localSeniorOpen, setLocalSeniorOpen] = useState(false);

  const { user } = useAuth();
  const { addToast } = useToast();

  const isDoctorOpen = externalDoctorOpen !== undefined ? externalDoctorOpen : localDoctorOpen;
  const setDoctorOpen = externalSetDoctorOpen || setLocalDoctorOpen;

  const isPhysioOpen = externalPhysioOpen !== undefined ? externalPhysioOpen : localPhysioOpen;
  const setPhysioOpen = externalSetPhysioOpen || setLocalPhysioOpen;

  const isSeniorOpen = externalSeniorOpen !== undefined ? externalSeniorOpen : localSeniorOpen;
  const setSeniorOpen = externalSetSeniorOpen || setLocalSeniorOpen;

  const handleOpenDoctor = () => {
    navigate('/doctor-appointment');
  };

  const handleOpenPhysio = () => {
    navigate('/physiotherapy');
  };

  const handleOpenSurgery = () => {
    navigate('/surgery-packages');
  };

  return (
    <main className="min-h-screen bg-white">
      {/* 1. Hero Section with Lab Tests in #1 Order & Single-Day Reports */}
      <Hero
        onOpenDoctorModal={handleOpenDoctor}
        onOpenPhysioModal={handleOpenPhysio}
        onOpenSurgeryModal={handleOpenSurgery}
        onOpenSeniorPickup={() => setSeniorOpen(true)}
      />

      {/* 2. Medicine / Lab Test / Doctor / Physio Search Panel */}
      <SearchSection
        searchInputRef={searchInputRef}
        onSelectProduct={(product) => setSelectedProduct(product)}
        onSelectTest={(test) => setSelectedTest(test)}
        onSelectPackage={(pkg) => setSelectedPackage(pkg)}
        onOpenDoctorModal={handleOpenDoctor}
        onOpenPhysioModal={handleOpenPhysio}
        onOpenSurgeryModal={handleOpenSurgery}
        onOpenSeniorPickup={() => setSeniorOpen(true)}
      />

      {/* 3. Popular Medicines & Diagnostic Tests */}
      <PopularMedicinesAndTests
        onSelectProduct={(product) => setSelectedProduct(product)}
        onSelectTest={(test) => setSelectedTest(test)}
        onBookTest={(test) => setBookNowTest(test)}
        onSelectPackage={(pkg) => setSelectedPackage(pkg)}
      />

      {/* 5. How It Works, Why Choose ZESTMED & Home Sample Collection */}
      <HomeFeaturesOverview />

      {/* 6. What Our Customers Say? – Testimonials (3 cards) */}
      <Testimonials />

      {/* 7. Frequently Asked Questions (FAQs) (6 accordion cards) */}
      <FAQ />

      {/* CONNECTED INTERACTIVE MODALS                             */}
      <ProductDetailModal
        product={selectedProduct}
        onClose={() => setSelectedProduct(null)}
        onBuyNow={(item) => setBuyNowProduct(item)}
      />

      <MedicineBuyNowModal
        item={buyNowProduct}
        onClose={() => setBuyNowProduct(null)}
      />

      <TestDetailModal
        test={selectedTest}
        onClose={() => setSelectedTest(null)}
        onBookNow={(test) => {
          setSelectedTest(null);
          setBookNowTest(test);
        }}
      />

      <PopularTestBookModal
        test={bookNowTest}
        onClose={() => setBookNowTest(null)}
      />

      <PackageDetailModal
        pkg={selectedPackage}
        onClose={() => setSelectedPackage(null)}
      />

      {/* 2. Book Doctor Modal */}
      <BookDoctorModal
        isOpen={isDoctorOpen}
        onClose={() => setDoctorOpen(false)}
        onOpenSeniorPickup={() => setSeniorOpen(true)}
      />

      {/* 3. Book Physiotherapist Modal */}
      <BookPhysioModal
        isOpen={isPhysioOpen}
        onClose={() => setPhysioOpen(false)}
        onOpenSeniorPickup={() => setSeniorOpen(true)}
      />

      {/* 8. Senior Citizen 10km Free Pick-up & Drop Modal */}
      <SeniorCitizenPickUpModal
        isOpen={isSeniorOpen}
        onClose={() => setSeniorOpen(false)}
      />
    </main>
  );
}
