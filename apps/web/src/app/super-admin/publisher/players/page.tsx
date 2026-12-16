'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ArrowDownUp, Coins, Gem, Key, RefreshCw, Search, UserCheck, X } from 'lucide-react';
import {
  CURRENCY_TYPES,
  LEDGER_TX_TYPES,
  PERMISSIONS,
  SOCIAL_LOGIN_PROVIDERS,
  type CurrencyType,
  type LedgerTxType,
} from '@ess/shared';
import { useAuth } from '@/components/auth/AuthContext';
import { GameTile } from '@/components/shell/GameTile';
import {
  EmptyState,
  ErrorBlock,
  LoadingCards,
  PermissionDeniedBlock,
} from '@/components/shell/StateBlocks';
import { StatusBadge } from '@/components/shell/StatusBadge';
import { apiRequest } from '@/lib/api-client';
import { formatInteger, formatRelativeDate } from '@/lib/formatters';
import type { GameSummaryDto, PaginatedResponse } from '@/lib/publisher-types';

const PLAYER_TABS = [
  { id: 'players', label: 'Players 360°' },
  { id: 'ledger', label: 'Wallet & Ledger' },
] as const;

type PlayerTab = (typeof PLAYER_TABS)[number]['id'];

interface PlayerRow {
  id: string;
  gameId: string;
  gameKey: string;
  gameName: string;
  gameIconUrl?: string | null;
  externalPlayerId: string;
  displayName: string;
  loginProvider: string;
  countryCode: string | null;
  level: number;
  trophies: number;
  ranking: number | null;
  appVersion: string | null;
  isMutedUntil: string | null;
  isShadowMuted: boolean;
  activeBansCount: number;
  wallet: {
    coinsBalance: string;
    gemsBalance: string;
    goldenKeysBalance: string;
  };
  lastSeenAt: string;
}

interface Player360Detail {
  player: {
    id: string;
    gameId: string;
    gameKey: string;
    gameName: string;
    externalPlayerId: string;
    displayName: string;
    loginProvider: string;
    countryCode: string | null;
    level: number;
    trophies: number;
    ranking: number | null;
    appVersion: string | null;
    hasDeviceHash: boolean;
    isMutedUntil: string | null;
    isShadowMuted: boolean;
    lastSeenAt: string;
    createdAt: string;
  };
  wallet: {
    coinsBalance: string;
    gemsBalance: string;
    goldenKeysBalance: string;
  };
  ledger: Array<{
    id: string;
    currencyType: string;
    txType: string;
    amountDelta: string;
    balanceAfter: string;
    reason: string;
    actorEmail: string;
    createdAt: string;
  }>;
  bans: Array<{
    id: string;
    scope: string;
    status: string;
    targetDisplayMasked: string;
    reason: string;
    createdAt: string;
  }>;
}

interface GamePlayerCoverageRow {
  gameId: string;
  gameKey: string;
  displayName: string;
  iconUrl: string | null;
  platform: string;
  playerCount: number;
  lastSeenAt: string | null;
  totalCoins: string;
  totalGems: string;
  totalKeys: string;
}

interface PlayersListResponse extends PaginatedResponse<PlayerRow> {
  portfolioPlayersTotal?: number;
  gamesCoverage?: GamePlayerCoverageRow[];
}

interface LedgerRow {
  id: string;
  gameId: string;
  gameName: string;
  playerId: string;
  externalPlayerId: string;
  playerDisplayName: string;
  currencyType: string;
  txType: string;
  amountDelta: string;
  balanceAfter: string;
  reason: string;
  idempotencyKey: string;
  actorEmail: string;
  createdAt: string;
}

function PlayersAndLedgerContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { hasPermission } = useAuth();
  const canRead = hasPermission(PERMISSIONS.PUBLISHER_PLAYERS_READ);
  const canAdjustWallet = hasPermission(PERMISSIONS.PUBLISHER_PLAYERS_WALLET_ADJUST);

  const initialTab = searchParams.get('tab') === 'ledger' ? 'ledger' : 'players';
  const [tab, setTab] = useState<PlayerTab>(initialTab);
  const [games, setGames] = useState<GameSummaryDto[]>([]);
  const [gamesCoverage, setGamesCoverage] = useState<GamePlayerCoverageRow[]>([]);
  const [portfolioPlayersTotal, setPortfolioPlayersTotal] = useState<number>(0);

  // Players filters (URL-synced initial values)
  const [gameFilter, setGameFilter] = useState(searchParams.get('gameId') ?? '');
  const [loginProviderFilter, setLoginProviderFilter] = useState(
    searchParams.get('loginProvider') ?? '',
  );
  const [standingFilter, setStandingFilter] = useState(searchParams.get('standing') ?? '');
  const [countryFilter, setCountryFilter] = useState(
    (searchParams.get('country') ?? '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2),
  );
  const [playerSearch, setPlayerSearch] = useState(searchParams.get('search') ?? '');
  const [sortBy, setSortBy] = useState<'lastSeenAt' | 'level' | 'trophies' | 'coins'>(
    (['lastSeenAt', 'level', 'trophies', 'coins'].includes(searchParams.get('sortBy') ?? '')
      ? (searchParams.get('sortBy') as 'lastSeenAt' | 'level' | 'trophies' | 'coins')
      : 'lastSeenAt'),
  );
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>(
    searchParams.get('sortOrder') === 'asc' ? 'asc' : 'desc',
  );
  const [playersPage, setPlayersPage] = useState(1);
  const [playersData, setPlayersData] = useState<PlayersListResponse | null>(null);

  // Ledger filters
  const [currencyFilter, setCurrencyFilter] = useState<string>(
    searchParams.get('currencyType') ?? '',
  );
  const [txTypeFilter, setTxTypeFilter] = useState<string>(searchParams.get('txType') ?? '');
  const [ledgerSearch, setLedgerSearch] = useState(searchParams.get('ledgerSearch') ?? '');
  const [ledgerPage, setLedgerPage] = useState(1);
  const [ledgerData, setLedgerData] = useState<PaginatedResponse<LedgerRow> | null>(null);

  // Sync active filters cleanly to URL query string
  useEffect(() => {
    const qs = new URLSearchParams();
    if (tab !== 'players') qs.set('tab', tab);
    if (gameFilter) qs.set('gameId', gameFilter);
    if (tab === 'players') {
      if (loginProviderFilter) qs.set('loginProvider', loginProviderFilter);
      if (standingFilter) qs.set('standing', standingFilter);
      if (countryFilter.length === 2) qs.set('country', countryFilter);
      if (playerSearch.trim()) qs.set('search', playerSearch.trim());
      if (sortBy !== 'lastSeenAt') qs.set('sortBy', sortBy);
      if (sortOrder !== 'desc') qs.set('sortOrder', sortOrder);
    } else {
      if (currencyFilter) qs.set('currencyType', currencyFilter);
      if (txTypeFilter) qs.set('txType', txTypeFilter);
      if (ledgerSearch.trim()) qs.set('ledgerSearch', ledgerSearch.trim());
    }
    const serialized = qs.toString();
    router.replace(serialized ? `${pathname}?${serialized}` : pathname, { scroll: false });
  }, [
    countryFilter,
    currencyFilter,
    gameFilter,
    ledgerSearch,
    loginProviderFilter,
    pathname,
    playerSearch,
    router,
    sortBy,
    sortOrder,
    standingFilter,
    tab,
    txTypeFilter,
  ]);

  // Drawer Player 360 + Wallet adjustment form
  const [detail, setDetail] = useState<Player360Detail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [adjCurrency, setAdjCurrency] = useState<CurrencyType>('COINS');
  const [adjType, setAdjType] = useState<'ADMIN_GRANT' | 'ADMIN_DEDUCT'>('ADMIN_GRANT');
  const [adjAmount, setAdjAmount] = useState('100');
  const [adjReason, setAdjReason] = useState('');
  const [adjusting, setAdjusting] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const gmResPromise = apiRequest<PaginatedResponse<GameSummaryDto>>(
        '/api/v1/publisher/games?page=1&pageSize=100',
      );
      if (tab === 'players') {
        const qs = new URLSearchParams({
          page: String(playersPage),
          pageSize: '20',
          sortBy,
          sortOrder,
        });
        if (gameFilter) qs.set('gameId', gameFilter);
        if (loginProviderFilter) qs.set('loginProvider', loginProviderFilter);
        if (standingFilter) qs.set('standing', standingFilter);
        if (countryFilter.length === 2) qs.set('countryCode', countryFilter);
        if (playerSearch.trim()) qs.set('search', playerSearch.trim());

        const [gmRes, pRes] = await Promise.all([
          gmResPromise,
          apiRequest<PlayersListResponse>(`/api/v1/publisher/players?${qs.toString()}`),
        ]);
        setGames(gmRes.items);
        setPlayersData(pRes);
        if (pRes.gamesCoverage) setGamesCoverage(pRes.gamesCoverage);
        if (typeof pRes.portfolioPlayersTotal === 'number') {
          setPortfolioPlayersTotal(pRes.portfolioPlayersTotal);
        }
      } else {
        const qs = new URLSearchParams({
          page: String(ledgerPage),
          pageSize: '25',
        });
        if (gameFilter) qs.set('gameId', gameFilter);
        if (currencyFilter) qs.set('currencyType', currencyFilter);
        if (txTypeFilter) qs.set('txType', txTypeFilter);
        if (ledgerSearch.trim()) qs.set('search', ledgerSearch.trim());

        const [gmRes, lRes] = await Promise.all([
          gmResPromise,
          apiRequest<PaginatedResponse<LedgerRow>>(
            `/api/v1/publisher/players/ledger?${qs.toString()}`,
          ),
        ]);
        setGames(gmRes.items);
        setLedgerData(lRes);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load player operations');
    } finally {
      setLoading(false);
    }
  }, [
    canRead,
    countryFilter,
    currencyFilter,
    gameFilter,
    ledgerPage,
    ledgerSearch,
    loginProviderFilter,
    playerSearch,
    playersPage,
    sortBy,
    sortOrder,
    standingFilter,
    tab,
    txTypeFilter,
  ]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDetail(null);
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, []);

  if (!canRead) {
    return <PermissionDeniedBlock permission={PERMISSIONS.PUBLISHER_PLAYERS_READ} />;
  }

  const openPlayer360 = async (playerId: string) => {
    setLoadingDetail(true);
    setActionError(null);
    try {
      const res = await apiRequest<Player360Detail>(`/api/v1/publisher/players/${playerId}`);
      setDetail(res);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to load player 360 profile');
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleWalletAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setAdjusting(true);
    setActionError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/v1/publisher/players/${detail.player.id}/wallet/adjust`, {
        method: 'POST',
        body: JSON.stringify({
          gameId: detail.player.gameId,
          currencyType: adjCurrency,
          txType: adjType,
          amount: Number(adjAmount),
          reason: adjReason.trim(),
        }),
      });
      setAdjReason('');
      await Promise.all([openPlayer360(detail.player.id), loadData()]);
      setNotice(
        `${adjType === 'ADMIN_GRANT' ? 'Granted' : 'Deducted'} ${adjAmount} ${adjCurrency} for ${detail.player.displayName}.`,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to adjust player wallet');
    } finally {
      setAdjusting(false);
    }
  };

  const hasActiveFilters = Boolean(
    gameFilter ||
      (tab === 'players'
        ? loginProviderFilter || standingFilter || countryFilter || playerSearch.trim()
        : currencyFilter || txTypeFilter || ledgerSearch.trim()),
  );

  const resetFilters = () => {
    setGameFilter('');
    setLoginProviderFilter('');
    setStandingFilter('');
    setCountryFilter('');
    setPlayerSearch('');
    setCurrencyFilter('');
    setTxTypeFilter('');
    setLedgerSearch('');
    setPlayersPage(1);
    setLedgerPage(1);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3 px-1 pt-1">
        <div>
          <h1 className="m-0 text-[34px] font-extrabold leading-tight">Players &amp; Economy</h1>
          <p className="mt-1 mb-0 text-[var(--muted)]">
            View synced player profiles across every ESS game, filter by title/provider/standing/country, and trace double-entry virtual currency transactions.
          </p>
        </div>
        <button type="button" onClick={() => void loadData()} className="ess-btn">
          <RefreshCw className="h-4 w-4" /> Refresh
        </button>
      </div>

      {/* All Registered Games Player Coverage Strip */}
      {gamesCoverage.length > 0 && (
        <div className="ess-card p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="m-0 text-base font-bold">
                Registered Games Player Directory ({gamesCoverage.length} games ·{' '}
                {formatInteger(portfolioPlayersTotal)} synced players)
              </h2>
              <p className="m-0 text-xs text-[var(--muted)]">
                Click any game card below to filter players or ledger transactions for that title.
              </p>
            </div>
            {gameFilter && (
              <button
                type="button"
                onClick={() => {
                  setGameFilter('');
                  setPlayersPage(1);
                  setLedgerPage(1);
                }}
                className="ess-btn py-1.5 text-xs"
              >
                Show All Games
              </button>
            )}
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {gamesCoverage.map((g) => {
              const selected = gameFilter === g.gameId;
              return (
                <button
                  key={g.gameId}
                  type="button"
                  onClick={() => {
                    setGameFilter(selected ? '' : g.gameId);
                    setPlayersPage(1);
                    setLedgerPage(1);
                  }}
                  aria-pressed={selected}
                  className={`flex items-center gap-3 rounded-2xl p-3 text-left transition ${
                    selected
                      ? 'bg-[var(--blue-s)] ring-2 ring-[var(--blue)]'
                      : 'bg-[var(--soft)] hover:bg-[var(--blue-s)]/60'
                  }`}
                >
                  <GameTile
                    gameKey={g.gameKey}
                    displayName={g.displayName}
                    iconUrl={g.iconUrl}
                  />
                  <div className="min-w-0 flex-1">
                    <b className="block truncate text-sm text-[var(--ink)]">{g.displayName}</b>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
                      <span className="font-semibold text-[var(--ink)]">
                        {formatInteger(g.playerCount)} player{g.playerCount === 1 ? '' : 's'}
                      </span>
                      {Number(g.totalCoins) > 0 && (
                        <span>· {formatInteger(Number(g.totalCoins))} Coins</span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="ess-card border border-[var(--mint-s)] bg-[var(--mint-s)] px-5 py-3 text-sm font-bold text-[var(--mint)]"
        >
          {notice}
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="ess-card border border-[var(--coral-s)] bg-[var(--coral-s)] px-5 py-3 text-sm font-bold text-[var(--coral)]"
        >
          {actionError}
        </div>
      )}

      <div className="ess-tabs self-start" role="tablist" aria-label="Players and wallet sections">
        {PLAYER_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`ess-tab ${tab === t.id ? 'is-active' : ''}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Filters */}
      <div className="ess-card flex flex-wrap items-end gap-3 p-4">
        <div className="min-w-[190px]">
          <label htmlFor="players-game-filter" className="mb-1 block text-xs font-bold text-[var(--muted)]">
            Game
          </label>
          <select
            id="players-game-filter"
            name="gameId"
            value={gameFilter}
            onChange={(e) => {
              setGameFilter(e.target.value);
              setPlayersPage(1);
              setLedgerPage(1);
            }}
            className="ess-field-select"
          >
            <option value="">All Games</option>
            {games.map((g) => (
              <option key={g.id} value={g.id}>
                {g.displayName}
              </option>
            ))}
          </select>
        </div>

        {tab === 'players' ? (
          <>
            <div className="min-w-[155px]">
              <label
                htmlFor="players-provider-filter"
                className="mb-1 block text-xs font-bold text-[var(--muted)]"
              >
                Login Provider
              </label>
              <select
                id="players-provider-filter"
                name="loginProvider"
                value={loginProviderFilter}
                onChange={(e) => {
                  setLoginProviderFilter(e.target.value);
                  setPlayersPage(1);
                }}
                className="ess-field-select"
              >
                <option value="">All Providers</option>
                {SOCIAL_LOGIN_PROVIDERS.map((prov) => (
                  <option key={prov} value={prov}>
                    {prov}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-[155px]">
              <label
                htmlFor="players-standing-filter"
                className="mb-1 block text-xs font-bold text-[var(--muted)]"
              >
                Standing
              </label>
              <select
                id="players-standing-filter"
                name="standing"
                value={standingFilter}
                onChange={(e) => {
                  setStandingFilter(e.target.value);
                  setPlayersPage(1);
                }}
                className="ess-field-select"
              >
                <option value="">All Statuses</option>
                <option value="GOOD">Good Standing</option>
                <option value="MUTED">Muted</option>
                <option value="BANNED">Banned</option>
              </select>
            </div>

            <div className="w-[100px]">
              <label
                htmlFor="players-country-filter"
                className="mb-1 block text-xs font-bold text-[var(--muted)]"
              >
                Country
              </label>
              <input
                id="players-country-filter"
                name="country"
                type="text"
                maxLength={2}
                placeholder="IN / US"
                value={countryFilter}
                onChange={(e) => {
                  const clean = e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2);
                  setCountryFilter(clean);
                  setPlayersPage(1);
                }}
                className="ess-field-input mono"
              />
            </div>

            <div className="min-w-[200px] flex-1">
              <label htmlFor="players-search" className="mb-1 block text-xs font-bold text-[var(--muted)]">
                Search Player
              </label>
              <input
                id="players-search"
                name="search"
                type="search"
                placeholder="Name, player ID, game, or country..."
                value={playerSearch}
                onChange={(e) => {
                  setPlayerSearch(e.target.value);
                  setPlayersPage(1);
                }}
                className="ess-field-input"
              />
            </div>

            <div className="min-w-[150px]">
              <label htmlFor="players-sort" className="mb-1 block text-xs font-bold text-[var(--muted)]">
                Sort By
              </label>
              <select
                id="players-sort"
                name="sortBy"
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value as typeof sortBy);
                  setPlayersPage(1);
                }}
                className="ess-field-select"
              >
                <option value="lastSeenAt">Last Seen</option>
                <option value="coins">Coins Balance</option>
                <option value="level">Level</option>
                <option value="trophies">Trophies</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => {
                setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'));
                setPlayersPage(1);
              }}
              aria-label={`Sort direction ${sortOrder === 'desc' ? 'descending' : 'ascending'}`}
              className="ess-btn"
            >
              <ArrowDownUp className="h-3.5 w-3.5" />
              {sortOrder === 'desc' ? 'Desc' : 'Asc'}
            </button>

            {hasActiveFilters && (
              <button type="button" onClick={resetFilters} className="ess-btn">
                Clear Filters
              </button>
            )}
          </>
        ) : (
          <>
            <div className="min-w-[160px]">
              <label htmlFor="ledger-currency" className="mb-1 block text-xs font-bold text-[var(--muted)]">
                Currency
              </label>
              <select
                id="ledger-currency"
                name="currencyType"
                value={currencyFilter}
                onChange={(e) => {
                  setCurrencyFilter(e.target.value);
                  setLedgerPage(1);
                }}
                className="ess-field-select"
              >
                <option value="">All Currencies</option>
                {CURRENCY_TYPES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-[180px]">
              <label htmlFor="ledger-tx-type" className="mb-1 block text-xs font-bold text-[var(--muted)]">
                Transaction Type
              </label>
              <select
                id="ledger-tx-type"
                name="txType"
                value={txTypeFilter}
                onChange={(e) => {
                  setTxTypeFilter(e.target.value);
                  setLedgerPage(1);
                }}
                className="ess-field-select"
              >
                <option value="">All Types</option>
                {(LEDGER_TX_TYPES as readonly LedgerTxType[]).map((tx) => (
                  <option key={tx} value={tx}>
                    {tx}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-[220px] flex-1">
              <label htmlFor="ledger-search" className="mb-1 block text-xs font-bold text-[var(--muted)]">
                Search Ledger
              </label>
              <input
                id="ledger-search"
                name="ledgerSearch"
                type="search"
                placeholder="Reason, reference, or player..."
                value={ledgerSearch}
                onChange={(e) => {
                  setLedgerSearch(e.target.value);
                  setLedgerPage(1);
                }}
                className="ess-field-input"
              />
            </div>

            {hasActiveFilters && (
              <button type="button" onClick={resetFilters} className="ess-btn">
                Clear Filters
              </button>
            )}
          </>
        )}
      </div>

      {loading ? (
        <LoadingCards count={4} />
      ) : error ? (
        <ErrorBlock message={error} onRetry={() => void loadData()} />
      ) : tab === 'players' ? (
        <div className="ess-card overflow-hidden">
          {!playersData || playersData.items.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Search className="h-6 w-6" />}
                title={
                  hasActiveFilters
                    ? 'No players match your active filters'
                    : 'No synced player profiles recorded yet'
                }
                description={
                  hasActiveFilters
                    ? 'Try clearing or broadening your game, provider, standing, country, or search filters.'
                    : `All ${gamesCoverage.length} registered games currently report 0 synced players. Player rows populate automatically once connected Unity builds report logins via /api/v1/sdk/games/{gameKey}/players/sync.`
                }
                action={
                  hasActiveFilters ? (
                    <button type="button" onClick={resetFilters} className="ess-btn ess-btn-pri">
                      Reset Filters
                    </button>
                  ) : undefined
                }
              />
            </div>
          ) : (
            <>
              <div className="ess-scroll">
                <table className="ess-table">
                  <thead>
                    <tr>
                      <th>Player</th>
                      <th>Game</th>
                      <th>Progression</th>
                      <th>Wallet Balances</th>
                      <th>Status</th>
                      <th>Last Seen</th>
                      <th className="text-right">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {playersData.items.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <b className="block">{p.displayName}</b>
                          <span className="mono text-xs text-[var(--muted)]">
                            {p.externalPlayerId} · {p.loginProvider}
                            {p.countryCode ? ` · ${p.countryCode}` : ''}
                          </span>
                        </td>
                        <td>
                          <div className="flex items-center gap-2">
                            <GameTile
                              gameKey={p.gameKey}
                              displayName={p.gameName}
                              iconUrl={p.gameIconUrl}
                            />
                            <span className="text-sm font-medium">{p.gameName}</span>
                          </div>
                        </td>
                        <td className="text-xs">
                          <b>Lvl {p.level}</b> · {formatInteger(p.trophies)} trophies
                          {p.ranking ? ` · #${p.ranking}` : ''}
                        </td>
                        <td className="mono text-xs">
                          <div>{formatInteger(Number(p.wallet.coinsBalance))} Coins</div>
                          <div className="text-[var(--muted)]">
                            {formatInteger(Number(p.wallet.gemsBalance))} Gems ·{' '}
                            {formatInteger(Number(p.wallet.goldenKeysBalance))} Keys
                          </div>
                        </td>
                        <td>
                          {p.activeBansCount > 0 ? (
                            <StatusBadge status="FAILED" label={`${p.activeBansCount} Ban`} />
                          ) : p.isShadowMuted || (p.isMutedUntil && new Date(p.isMutedUntil) > new Date()) ? (
                            <StatusBadge status="PAUSED" label="Muted" />
                          ) : (
                            <StatusBadge status="ACTIVE" label="Good Standing" />
                          )}
                        </td>
                        <td className="text-xs text-[var(--muted)]">
                          {formatRelativeDate(p.lastSeenAt)}
                        </td>
                        <td className="text-right">
                          <button
                            type="button"
                            onClick={() => void openPlayer360(p.id)}
                            className="ess-btn py-1.5 text-xs"
                          >
                            <UserCheck className="h-3.5 w-3.5" /> Inspect 360°
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {playersData.pagination.totalPages > 1 && (
                <div className="flex items-center justify-between border-t border-[var(--line)] px-6 py-3 text-sm text-[var(--muted)]">
                  <span>
                    Page {playersData.pagination.page} of {playersData.pagination.totalPages} (
                    {playersData.pagination.total} total)
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={playersPage <= 1}
                      onClick={() => setPlayersPage((p) => p - 1)}
                      className="ess-btn py-1.5 text-xs"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={playersPage >= playersData.pagination.totalPages}
                      onClick={() => setPlayersPage((p) => p + 1)}
                      className="ess-btn py-1.5 text-xs"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      ) : (
        <div className="ess-card overflow-hidden">
          {!ledgerData || ledgerData.items.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Coins className="h-6 w-6" />}
                title="No wallet ledger transactions recorded yet"
                description="Every coin, gem, and Golden Key grant, match reward, purchase, or adjustment creates an immutable ledger entry here."
              />
            </div>
          ) : (
            <>
              <div className="ess-scroll">
                <table className="ess-table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Player</th>
                      <th>Game</th>
                      <th>Currency</th>
                      <th>Type</th>
                      <th>Delta</th>
                      <th>Balance After</th>
                      <th>Reason / Actor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledgerData.items.map((e) => {
                      const positive = !e.amountDelta.startsWith('-');
                      return (
                        <tr key={e.id}>
                          <td className="text-xs text-[var(--muted)]">
                            {formatRelativeDate(e.createdAt)}
                          </td>
                          <td>
                            <b className="block text-sm">{e.playerDisplayName}</b>
                            <span className="mono text-xs text-[var(--muted)]">
                              {e.externalPlayerId}
                            </span>
                          </td>
                          <td className="text-sm">{e.gameName}</td>
                          <td className="mono text-xs font-bold">{e.currencyType}</td>
                          <td>
                            <StatusBadge status={e.txType} />
                          </td>
                          <td
                            className={`mono font-bold ${
                              positive ? 'text-[var(--mint)]' : 'text-[var(--coral)]'
                            }`}
                          >
                            {positive ? `+${e.amountDelta}` : e.amountDelta}
                          </td>
                          <td className="mono font-bold">{e.balanceAfter}</td>
                          <td className="text-xs">
                            <div className="font-medium text-[var(--ink)]">{e.reason}</div>
                            <div className="text-[var(--muted)]">{e.actorEmail}</div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {ledgerData.pagination.totalPages > 1 && (
                <div className="flex items-center justify-between border-t border-[var(--line)] px-6 py-3 text-sm text-[var(--muted)]">
                  <span>
                    Page {ledgerData.pagination.page} of {ledgerData.pagination.totalPages} (
                    {ledgerData.pagination.total} total)
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={ledgerPage <= 1}
                      onClick={() => setLedgerPage((p) => p - 1)}
                      className="ess-btn py-1.5 text-xs"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={ledgerPage >= ledgerData.pagination.totalPages}
                      onClick={() => setLedgerPage((p) => p + 1)}
                      className="ess-btn py-1.5 text-xs"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Player 360 Slide-Over Drawer */}
      {(detail || loadingDetail) && (
        <>
          <div className="ess-scrim is-open" onClick={() => setDetail(null)} />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Player 360 Details"
            className="ess-drawer is-open"
          >
            <header className="flex items-center justify-between px-6 pt-5 pb-3">
              <div>
                <h2 className="m-0 text-xl font-extrabold">
                  {detail ? detail.player.displayName : 'Loading Player...'}
                </h2>
                {detail && (
                  <p className="mono m-0 text-xs text-[var(--muted)]">
                    {detail.player.externalPlayerId} · {detail.player.gameName}
                  </p>
                )}
              </div>
              <button
                type="button"
                aria-label="Close drawer"
                onClick={() => setDetail(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--soft)]"
              >
                <X className="h-4 w-4" />
              </button>
            </header>

            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-3">
              {loadingDetail || !detail ? (
                <LoadingCards count={2} />
              ) : (
                <>
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="rounded-2xl bg-[var(--soft)] p-3 text-center">
                      <Coins className="mx-auto h-4 w-4 text-[var(--sun)]" />
                      <div className="disp mt-1 text-lg font-extrabold">
                        {formatInteger(Number(detail.wallet.coinsBalance))}
                      </div>
                      <div className="text-[11px] text-[var(--muted)]">Coins</div>
                    </div>
                    <div className="rounded-2xl bg-[var(--soft)] p-3 text-center">
                      <Gem className="mx-auto h-4 w-4 text-[var(--blue)]" />
                      <div className="disp mt-1 text-lg font-extrabold">
                        {formatInteger(Number(detail.wallet.gemsBalance))}
                      </div>
                      <div className="text-[11px] text-[var(--muted)]">Gems</div>
                    </div>
                    <div className="rounded-2xl bg-[var(--soft)] p-3 text-center">
                      <Key className="mx-auto h-4 w-4 text-[var(--mint)]" />
                      <div className="disp mt-1 text-lg font-extrabold">
                        {formatInteger(Number(detail.wallet.goldenKeysBalance))}
                      </div>
                      <div className="text-[11px] text-[var(--muted)]">Golden Keys</div>
                    </div>
                  </div>

                  <div className="rounded-2xl bg-[var(--soft)] p-4 text-xs space-y-1.5">
                    <div className="flex justify-between">
                      <span className="text-[var(--muted)]">Level / Trophies / Rank</span>
                      <b>
                        Lvl {detail.player.level} · {detail.player.trophies} trophies ·{' '}
                        {detail.player.ranking ? `#${detail.player.ranking}` : 'Unranked'}
                      </b>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--muted)]">Login Provider / Country</span>
                      <b>
                        {detail.player.loginProvider} · {detail.player.countryCode ?? 'Unknown'}
                      </b>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--muted)]">Last Seen</span>
                      <b>{formatRelativeDate(detail.player.lastSeenAt)}</b>
                    </div>
                  </div>

                  {canAdjustWallet && (
                    <form
                      onSubmit={(e) => void handleWalletAdjust(e)}
                      className="rounded-2xl border border-[var(--line)] p-4 space-y-3"
                    >
                      <h3 className="m-0 text-sm font-bold">Adjust Virtual Wallet</h3>
                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label htmlFor="adj-currency" className="mb-1 block text-xs font-bold">
                            Currency
                          </label>
                          <select
                            id="adj-currency"
                            name="currencyType"
                            value={adjCurrency}
                            onChange={(e) => setAdjCurrency(e.target.value as CurrencyType)}
                            className="ess-field-select"
                          >
                            <option value="COINS">Coins</option>
                            <option value="GEMS">Gems</option>
                            <option value="GOLDEN_KEYS">Golden Keys</option>
                          </select>
                        </div>
                        <div>
                          <label htmlFor="adj-action" className="mb-1 block text-xs font-bold">
                            Action
                          </label>
                          <select
                            id="adj-action"
                            name="txType"
                            value={adjType}
                            onChange={(e) => setAdjType(e.target.value as typeof adjType)}
                            className="ess-field-select"
                          >
                            <option value="ADMIN_GRANT">Grant (+)</option>
                            <option value="ADMIN_DEDUCT">Deduct (-)</option>
                          </select>
                        </div>
                      </div>
                      <div>
                        <label htmlFor="adj-amount" className="mb-1 block text-xs font-bold">
                          Amount *
                        </label>
                        <input
                          id="adj-amount"
                          name="amount"
                          type="number"
                          required
                          min={1}
                          max={1000000000}
                          value={adjAmount}
                          onChange={(e) => setAdjAmount(e.target.value)}
                          className="ess-field-input"
                        />
                      </div>
                      <div>
                        <label htmlFor="adj-reason" className="mb-1 block text-xs font-bold">
                          Audit Reason *
                        </label>
                        <input
                          id="adj-reason"
                          name="reason"
                          type="text"
                          required
                          minLength={3}
                          placeholder="e.g., Support compensation for disconnected tournament match"
                          value={adjReason}
                          onChange={(e) => setAdjReason(e.target.value)}
                          className="ess-field-input"
                        />
                      </div>
                      <button type="submit" disabled={adjusting} className="ess-btn pri w-full justify-center">
                        {adjusting ? 'Processing...' : 'Submit Wallet Adjustment'}
                      </button>
                    </form>
                  )}

                  <div>
                    <h3 className="m-0 mb-2 text-sm font-bold">Recent Ledger History</h3>
                    {detail.ledger.length === 0 ? (
                      <p className="text-xs text-[var(--muted)]">No ledger entries yet.</p>
                    ) : (
                      <div className="space-y-2">
                        {detail.ledger.slice(0, 10).map((entry) => (
                          <div
                            key={entry.id}
                            className="flex items-center justify-between rounded-xl bg-[var(--soft)] px-3 py-2 text-xs"
                          >
                            <div>
                              <b>
                                {entry.amountDelta.startsWith('-')
                                  ? entry.amountDelta
                                  : `+${entry.amountDelta}`}{' '}
                                {entry.currencyType}
                              </b>
                              <span className="block text-[var(--muted)]">{entry.reason}</span>
                            </div>
                            <span className="mono text-[var(--muted)]">
                              Bal: {entry.balanceAfter}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export default function PlayersAndLedgerPage() {
  return (
    <Suspense fallback={<LoadingCards count={4} />}>
      <PlayersAndLedgerContent />
    </Suspense>
  );
}
