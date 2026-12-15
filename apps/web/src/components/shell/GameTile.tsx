'use client';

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
  size = 'sm',
  overlap = false,
}: {
  gameKey: string;
  displayName: string;
  size?: 'sm' | 'hero';
  overlap?: boolean;
}) {
  const index = hashKey(gameKey) % TILE_CLASSES.length;
  const colorClass = TILE_CLASSES[index]!;
  const glyph = TILE_GLYPHS[index]!;
  const label = displayName.trim().charAt(0).toUpperCase() || glyph;

  if (size === 'hero') {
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

  return (
    <div className={`ess-tile ${colorClass} h-[42px] w-[42px] rounded-[13px] text-[18px]`}>
      {label}
    </div>
  );
}
