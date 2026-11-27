import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-20 left-4 z-40 flex items-center gap-2 rounded-lg border border-amber-500/40 bg-zinc-900 px-3 py-2 text-xs font-medium text-amber-300 shadow-lg md:bottom-4"
    >
      <WifiOff className="h-4 w-4 shrink-0 text-amber-400" />
      <span>Sin conexión · Usando datos en caché</span>
    </div>
  );
};
