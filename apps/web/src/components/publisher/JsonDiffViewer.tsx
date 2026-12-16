'use client';

import { useMemo, useState } from 'react';

interface DiffEntry {
  path: string;
  kind: 'ADDED' | 'CHANGED' | 'REMOVED';
  beforeText: string | null;
  afterText: string | null;
}

function flattenJsonLeafPaths(value: unknown, prefix = ''): Map<string, unknown> {
  const result = new Map<string, unknown>();
  if (value === null || typeof value !== 'object') {
    result.set(prefix || '(root)', value);
    return result;
  }
  if (Array.isArray(value)) {
    result.set(prefix || '(root)', value);
    return result;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  if (entries.length === 0 && prefix) {
    result.set(prefix, {});
    return result;
  }
  for (const [k, v] of entries) {
    const nextKey = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      for (const [childKey, childVal] of flattenJsonLeafPaths(v, nextKey)) {
        result.set(childKey, childVal);
      }
    } else {
      result.set(nextKey, v);
    }
  }
  return result;
}

function stringifyCompact(v: unknown): string {
  if (v === undefined) return 'undefined';
  return JSON.stringify(v);
}

export function computeJsonDiff(
  baseline: Record<string, unknown> | null | undefined,
  target: Record<string, unknown> | null | undefined,
): DiffEntry[] {
  const baseMap = baseline ? flattenJsonLeafPaths(baseline) : new Map<string, unknown>();
  const targetMap = target ? flattenJsonLeafPaths(target) : new Map<string, unknown>();
  const keys = Array.from(new Set([...baseMap.keys(), ...targetMap.keys()])).sort();

  const diffs: DiffEntry[] = [];
  for (const key of keys) {
    const inBase = baseMap.has(key);
    const inTarget = targetMap.has(key);
    const beforeVal = baseMap.get(key);
    const afterVal = targetMap.get(key);

    if (!inBase && inTarget) {
      diffs.push({
        path: key,
        kind: 'ADDED',
        beforeText: null,
        afterText: stringifyCompact(afterVal),
      });
    } else if (inBase && !inTarget) {
      diffs.push({
        path: key,
        kind: 'REMOVED',
        beforeText: stringifyCompact(beforeVal),
        afterText: null,
      });
    } else {
      const aStr = stringifyCompact(beforeVal);
      const bStr = stringifyCompact(afterVal);
      if (aStr !== bStr) {
        diffs.push({
          path: key,
          kind: 'CHANGED',
          beforeText: aStr,
          afterText: bStr,
        });
      }
    }
  }
  return diffs;
}

export function JsonDiffViewer({
  targetLabel,
  targetPayload,
  publishedBaseline,
  previousBaseline,
}: {
  targetLabel: string;
  targetPayload: Record<string, unknown>;
  publishedBaseline?: { label: string; payload: Record<string, unknown> } | null;
  previousBaseline?: { label: string; payload: Record<string, unknown> } | null;
}) {
  const defaultMode = publishedBaseline ? 'published' : previousBaseline ? 'previous' : 'raw';
  const [mode, setMode] = useState<'published' | 'previous' | 'raw'>(defaultMode);

  const activeBaseline =
    mode === 'published'
      ? publishedBaseline ?? null
      : mode === 'previous'
        ? previousBaseline ?? null
        : null;

  const diffs = useMemo(
    () => (activeBaseline ? computeJsonDiff(activeBaseline.payload, targetPayload) : []),
    [activeBaseline, targetPayload],
  );

  return (
    <div className="mt-3 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {publishedBaseline && (
            <button
              type="button"
              onClick={() => setMode('published')}
              className={`ess-btn py-1 px-3 text-xs ${mode === 'published' ? 'pri' : ''}`}
            >
              Diff vs {publishedBaseline.label}
            </button>
          )}
          {previousBaseline && (
            <button
              type="button"
              onClick={() => setMode('previous')}
              className={`ess-btn py-1 px-3 text-xs ${mode === 'previous' ? 'pri' : ''}`}
            >
              Diff vs {previousBaseline.label}
            </button>
          )}
          <button
            type="button"
            onClick={() => setMode('raw')}
            className={`ess-btn py-1 px-3 text-xs ${mode === 'raw' ? 'pri' : ''}`}
          >
            Raw JSON ({targetLabel})
          </button>
        </div>

        {activeBaseline && (
          <span className="text-xs font-bold text-[var(--muted)]">
            {diffs.length} difference{diffs.length === 1 ? '' : 's'} found
          </span>
        )}
      </div>

      {mode === 'raw' || !activeBaseline ? (
        <pre className="mono max-h-[420px] overflow-auto rounded-2xl bg-[var(--soft)] p-4 text-xs">
          {JSON.stringify(targetPayload, null, 2)}
        </pre>
      ) : diffs.length === 0 ? (
        <div className="rounded-2xl bg-[var(--mint-s)] p-4 text-xs font-bold text-[var(--mint)]">
          No payload differences between {targetLabel} and {activeBaseline.label}.
        </div>
      ) : (
        <div className="max-h-[420px] space-y-2 overflow-auto rounded-2xl bg-[var(--soft)] p-3 text-xs">
          {diffs.map((d) => (
            <div
              key={d.path}
              className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="mono font-bold text-[var(--ink)]">{d.path}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    d.kind === 'ADDED'
                      ? 'bg-[var(--mint-s)] text-[var(--mint)]'
                      : d.kind === 'REMOVED'
                        ? 'bg-[var(--coral-s)] text-[var(--coral)]'
                        : 'bg-[var(--sun-s)] text-[#7b4900]'
                  }`}
                >
                  {d.kind}
                </span>
              </div>
              {d.beforeText !== null && (
                <div className="mono mt-1.5 break-all rounded-lg bg-[var(--coral-s)] px-2.5 py-1 text-[11px] text-[var(--coral)]">
                  − {d.beforeText}
                </div>
              )}
              {d.afterText !== null && (
                <div className="mono mt-1 break-all rounded-lg bg-[var(--mint-s)] px-2.5 py-1 text-[11px] text-[var(--mint)]">
                  + {d.afterText}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
