import React, { useEffect, useState } from 'react';

interface NitrixLogoProps {
  logoUrl?: string | null;
  sizeClass?: string;
  className?: string;
}

export const NitrixLogo: React.FC<NitrixLogoProps> = ({
  logoUrl,
  sizeClass = 'h-9 w-9',
  className = '',
}) => {
  const primarySrc = logoUrl || '/logo-nitrix.png';
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [primarySrc]);

  if (!imgFailed) {
    return (
      <div
        className={`flex ${sizeClass} shrink-0 items-center justify-center overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900 ${className}`}
      >
        <img
          src={primarySrc}
          alt="Logo Nitrix"
          onError={() => setImgFailed(true)}
          className="h-full w-full object-contain"
        />
      </div>
    );
  }

  return (
    <div
      aria-label="Nitrix"
      className={`flex ${sizeClass} shrink-0 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/15 text-emerald-400 ${className}`}
    >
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
    </div>
  );
};
