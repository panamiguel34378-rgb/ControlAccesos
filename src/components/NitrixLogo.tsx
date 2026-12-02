import React, { useEffect, useState } from 'react';
import { resolveGymLogoUrl } from '../services/gymRepository';
import { getSessionGymLogo } from '../services/localCache';

interface NitrixLogoProps {
  logoUrl?: string | null;
  gymName?: string;
  sizeClass?: string;
  className?: string;
}

export const NitrixLogo: React.FC<NitrixLogoProps> = ({
  logoUrl,
  gymName = 'Nitrix',
  sizeClass = 'h-9 w-9',
  className = '',
}) => {
  const sessionLogo = getSessionGymLogo();
  const [resolvedUrl, setResolvedUrl] = useState<string>('/logo-nitrix.png');
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setImgFailed(false);

    if (logoUrl === 'session-memory') {
      setResolvedUrl(sessionLogo || '/logo-nitrix.png');
      return;
    }

    if (!logoUrl) {
      setResolvedUrl(sessionLogo || '/logo-nitrix.png');
      return;
    }

    if (
      logoUrl.startsWith('/') ||
      logoUrl.startsWith('http://') ||
      logoUrl.startsWith('https://') ||
      logoUrl.startsWith('data:')
    ) {
      setResolvedUrl(logoUrl);
      return;
    }

    // Storage reference -> generate short-lived signed URL
    resolveGymLogoUrl(logoUrl)
      .then((signed) => {
        if (!active) return;
        setResolvedUrl(signed || sessionLogo || '/logo-nitrix.png');
      })
      .catch(() => {
        if (active) setResolvedUrl(sessionLogo || '/logo-nitrix.png');
      });

    return () => {
      active = false;
    };
  }, [logoUrl, sessionLogo]);

  if (!imgFailed) {
    return (
      <div
        className={`flex ${sizeClass} shrink-0 items-center justify-center overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900 ${className}`}
      >
        <img
          src={resolvedUrl}
          alt={`Logo ${gymName}`}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="h-full w-full object-contain"
        />
      </div>
    );
  }

  const initial = (gymName || 'N').trim().charAt(0).toUpperCase();

  return (
    <div
      aria-label={gymName}
      className={`flex ${sizeClass} shrink-0 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/15 text-emerald-400 ${className}`}
    >
      {initial === 'N' ? (
        <svg
          viewBox="0 0 32 32"
          className="h-5 w-5"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <path
            d="M7 25V7H11.2L20.8 20.1V7H25V25H20.8L11.2 11.9V25H7Z"
            fill="currentColor"
          />
        </svg>
      ) : (
        <span className="font-display text-lg font-bold">{initial}</span>
      )}
    </div>
  );
};
