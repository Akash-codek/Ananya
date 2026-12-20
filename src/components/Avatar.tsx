import { useState } from 'react';

interface AvatarProps {
  src: string;
  alt: string;
  sizeClass?: string;
  className?: string;
  showOnlineRing?: boolean;
}

export function Avatar({
  src,
  alt,
  sizeClass = 'w-10 h-10',
  className = '',
}: AvatarProps) {
  const [failed, setFailed] = useState(false);

  if (failed || !src) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`${sizeClass} rounded-full shrink-0 flex items-center justify-center bg-gradient-to-br from-[#00A884] to-[#006B54] text-white font-semibold select-none ${className}`}
      >
        <span className="text-[42%] leading-none font-display">A</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${sizeClass} rounded-full object-cover shrink-0 bg-[#dfe5e7] dark:bg-[#2a3942] ${className}`}
    />
  );
}
