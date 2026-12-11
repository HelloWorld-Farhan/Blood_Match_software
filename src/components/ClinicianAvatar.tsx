import React, { useState, useEffect } from 'react';
import { getInitials } from '../utils/countryCodes';
import { apiClient } from '../services/api';

interface ClinicianAvatarProps {
  src?: string | null;
  name?: string | null;
  className?: string;
  imgClassName?: string;
  fallbackClassName?: string;
  alt?: string;
}

/**
 * ClinicianAvatar: Bulletproof profile picture component.
 * - Displays user photo with zero latency when available.
 * - If the primary R2 URL fails, automatically fetches the authenticated
 *   /api/v1/auth/avatar/data fallback once before falling back to initials.
 */
export function ClinicianAvatar({
  src,
  name,
  className = '',
  imgClassName = 'w-full h-full object-cover',
  fallbackClassName = 'font-black select-none leading-none',
  alt = 'Clinician Avatar',
}: ClinicianAvatarProps) {
  const [hasError, setHasError] = useState(false);
  const [fallbackSrc, setFallbackSrc] = useState<string | null>(null);
  const [triedBackendFallback, setTriedBackendFallback] = useState(false);

  useEffect(() => {
    setHasError(false);
    setFallbackSrc(null);
    setTriedBackendFallback(false);
  }, [src]);

  const initials = getInitials(name);
  const cleanSrc = (fallbackSrc || src || '').trim();

  const handleImgError = () => {
    if (!triedBackendFallback && typeof window !== 'undefined') {
      const token = sessionStorage.getItem('bloodmatch_auth_token') || localStorage.getItem('bloodmatch_auth_token');
      if (token) {
        setTriedBackendFallback(true);
        apiClient.get<{ data_url?: string; dataUrl?: string }>('/api/v1/auth/avatar/data').then((res) => {
          const url = res.data?.data_url || res.data?.dataUrl;
          if (res.ok && url) {
            setFallbackSrc(url);
            localStorage.setItem('bloodmatch_user_avatar', url);
            sessionStorage.setItem('bloodmatch_user_avatar', url);
            setHasError(false);
          } else {
            setHasError(true);
          }
        }).catch(() => setHasError(true));
        return;
      }
    }
    setHasError(true);
  };

  if (!cleanSrc || hasError) {
    return (
      <span className={fallbackClassName}>
        {initials}
      </span>
    );
  }

  return (
    <img
      src={cleanSrc}
      alt={alt}
      className={imgClassName}
      onError={handleImgError}
      loading="eager"
      decoding="async"
    />
  );
}

export default ClinicianAvatar;
