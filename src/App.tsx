import React, { useState, useEffect, Suspense, lazy } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { BloodPreloader } from './components/BloodPreloader';

import Login from './pages/Login';
import Signup from './pages/Signup';

const Layout = lazy(() => import('./components/Layout'));
const Dashboard = lazy(() => import('./components/Dashboard').then(m => ({ default: m.Dashboard })));
const CompatibilityMatrix = lazy(() => import('./components/CompatibilityMatrix'));
const EmergencyRequests = lazy(() => import('./components/EmergencyRequests'));
const DonorRegistry = lazy(() => import('./components/DonorRegistry'));
const InventoryManager = lazy(() => import('./components/InventoryManager'));
const Settings = lazy(() => import('./components/Settings'));

/**
 * Universal ScrollToTop: Automatically scrolls viewport and main content containers
 * to the very top whenever the route or search parameter changes.
 */
function ScrollToTop() {
  const { pathname, search } = useLocation();

  useEffect(() => {
    // If arriving with a target record highlight parameter, do not force scroll to top
    if (search.includes('highlight=') || (typeof window !== 'undefined' && window.location.hash)) {
      return;
    }
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
    const mainEl = document.querySelector('main');
    if (mainEl) {
      mainEl.scrollTop = 0;
    }
  }, [pathname, search]);

  return null;
}

function AppRoutes() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F5F1EF]" />}>
      <Routes>
      {/* Authentication Routes */}
      <Route path="/" element={<Login />} />
      <Route path="/login" element={<Login />} />
      <Route path="/signup" element={<Signup />} />

      {/* Clinical Suite Protected/Dashboard Routes (Layout stays permanently mounted) */}
      <Route path="/dashboard" element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="matrix" element={<CompatibilityMatrix />} />
        <Route path="emergency" element={<EmergencyRequests />} />
        <Route path="donors" element={<DonorRegistry />} />
        <Route path="matcher" element={<Navigate to="/dashboard/emergency?action=broadcast" replace />} />
        <Route path="search" element={<Navigate to="/dashboard/emergency?action=broadcast" replace />} />
        <Route path="inventory" element={<InventoryManager />} />
        <Route path="settings" element={<Settings />} />
      </Route>

      {/* Fallback */}
      <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}

export default function App() {
  const [showPreloader, setShowPreloader] = useState(() => {
    // Work 2: The preloader will not work when user is in the dashboard (disabled on dashboard refresh).
    // It only shows when first visiting the site (/ or /login) or when refreshing /login and /signup.
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/dashboard')) {
      return false;
    }
    if (typeof document !== 'undefined') {
      document.documentElement.classList.add('is-loading');
      document.body.classList.add('is-loading');
      window.scrollTo(0, 0);
    }
    return true;
  });
  const [isApertureOpening, setIsApertureOpening] = useState(false);

  const resetScrollToTop = () => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    }
  };

  const handleOpeningChange = (opening: boolean) => {
    setIsApertureOpening(opening);
    if (opening) {
      resetScrollToTop();
      document.documentElement.classList.remove('is-loading');
      document.body.classList.remove('is-loading');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('bloodmatch_preloader_opening'));
      }
    }
  };

  const handlePreloaderComplete = () => {
    setShowPreloader(false);
    resetScrollToTop();
    if (typeof window !== 'undefined') {
      sessionStorage.setItem('bloodmatch_preloader_done', 'true');
      window.dispatchEvent(new CustomEvent('bloodmatch_preloader_complete'));
    }
    document.documentElement.classList.remove('is-loading');
    document.body.classList.remove('is-loading');
  };

  return (
    <Router>
      <ScrollToTop />
      {showPreloader && (
        <BloodPreloader 
          onOpeningChange={handleOpeningChange}
          onComplete={handlePreloaderComplete} 
        />
      )}
      <div
        id="site-root"
        className={`w-full min-h-screen ${!showPreloader || isApertureOpening ? 'ready' : ''}`}
      >
        <AppRoutes />
      </div>
    </Router>
  );
}
