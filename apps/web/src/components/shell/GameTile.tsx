'use client';

import { useState } from 'react';

const TILE_CLASSES = ['ess-tile-1', 'ess-tile-2', 'ess-tile-3', 'ess-tile-4'] as const;
const TILE_GLYPHS = ['♠', '●', '▦', '◆'] as const;

function hashKey(key: string): number {
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return hash;
}

export function GameTile({
  gameKey,
  displayName,
  iconUrl,
  size = 'sm',
  overlap = false,
}: {
  gameKey: string;
  displayName: string;
  iconUrl?: string | null;
  size?: 'sm' | 'hero';
  overlap?: boolean;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const index = hashKey(gameKey) % TILE_CLASSES.length;
  const colorClass = TILE_CLASSES[index]!;
  const glyph = TILE_GLYPHS[index]!;
  const label = displayName.trim().charAt(0).toUpperCase() || glyph;
  const showImage = Boolean(iconUrl && iconUrl !== failedUrl);

  if (size === 'hero') {
    if (showImage) {
      return (
        <div
          className={`ess-tile overflow-hidden bg-[var(--surface)] h-16 w-16 rounded-[20px] border-4 border-[var(--blue)] sm:h-[84px] sm:w-[84px] sm:rounded-[26px] ${
            overlap ? '-ml-3.5 first:ml-0' : ''
          }`}
        >
          <img
            src={iconUrl!}
            alt={`${displayName} app icon`}
            referrerPolicy="no-referrer"
            onError={() => setFailedUrl(iconUrl!)}
            className="h-full w-full object-cover"
          />
        </div>
      );
    }

    return (
      <div
        className={`ess-tile ${colorClass} h-16 w-16 rounded-[20px] border-4 border-[var(--blue)] text-[28px] sm:h-[84px] sm:w-[84px] sm:rounded-[26px] sm:text-[36px] ${
          overlap ? '-ml-3.5 first:ml-0' : ''
        }`}
      >
        {label}
      </div>
    );
  }

  if (showImage) {
    return (
      <div className="ess-tile overflow-hidden bg-[var(--soft)] h-[42px] w-[42px] shrink-0 rounded-[13px] ring-1 ring-[var(--line)]">
        <img
          src={iconUrl!}
          alt={`${displayName} app icon`}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setFailedUrl(iconUrl!)}
          className="h-full w-full object-cover"
        />
      </div>
    );
  }

  return (
    <div className={`ess-tile ${colorClass} h-[42px] w-[42px] shrink-0 rounded-[13px] text-[18px]`}>
      {label}
    </div>
  );
}
