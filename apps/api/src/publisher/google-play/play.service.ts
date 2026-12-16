import type {
  CreatePlayReleaseDraftInput,
  LinkPlayAppInput,
  PlayPortfolioSyncInput,
  PlayReviewsQuery,
  ReplyPlayReviewInput,
  VerifyPlayPurchaseInput,
} from '@ess/shared';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { recordAuditEvent } from '../../core/audit/audit.service.js';
import { checkGovernanceAdminMfa } from '../../core/auth/governance.service.js';
import { computeDimensionHash } from '../../core/secrets/crypto.service.js';
import type { GoogleOAuthService } from '../google-auth/google-oauth.service.js';
import {
  GooglePlayApiClient,
  PlayApiError,
  type PlayTrack,
  type VitalsMetricRow,
} from './play-api.client.js';
import { fetchGooglePlayStoreIconUrl, isTrustedGooglePlayIconUrl } from './play-icon.service.js';

export interface PlayActor {
  userId: string;
  email: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface SystemPlayActor {
  userId?: string | null;
  email: string;
  ipAddress?: string;
  userAgent?: string;
}

export class PlayServiceError extends Error {
  constructor(
    public readonly code: string,
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'PlayServiceError';
  }
}

function ratioDecimalToPpm(valStr?: string): number | null {
  if (!valStr) return null;
  const num = Number(valStr);
  if (!Number.isFinite(num)) return null;
  return Math.round(num * 1_000_000);
}

export class GooglePlayService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly oauthService: GoogleOAuthService,
    private readonly playClient: GooglePlayApiClient,
  ) { }

  async listOverview() {
    const [
      connections,
      linkedApps,
      androidGames,
      recentReleases,
      allPortfolioGames,
      latestGatesRaw,
      latestEditsRaw,
      totalReviewsByLink,
      unansweredReviewsByLink,
      latestVitalsRaw,
    ] = await Promise.all([
      this.prisma.googleConnection.findMany({
        where: { provider: 'PLAY' },
        orderBy: { updatedAt: 'desc' },
        select: {
          id: true,
          provider: true,
          googleAccountEmail: true,
          grantedScopes: true,
          status: true,
          lastVerifiedAt: true,
          lastErrorCode: true,
          lastErrorMessage: true,
        },
      }),
      this.prisma.playAppLink.findMany({
        orderBy: { updatedAt: 'desc' },
        include: {
          game: { select: { id: true, gameKey: true, displayName: true, status: true } },
          connection: { select: { id: true, googleAccountEmail: true, status: true } },
          trackSnapshots: { orderBy: { track: 'asc' } },
          _count: { select: { releases: true, reviews: true, vitalsDaily: true } },
        },
      }),
      this.prisma.game.findMany({
        where: { packageName: { not: null } },
        orderBy: { displayName: 'asc' },
        select: {
          id: true,
          gameKey: true,
          displayName: true,
          packageName: true,
          platform: true,
          status: true,
          playAppLink: { select: { id: true, lastSyncedAt: true } },
        },
      }),
      this.prisma.playReleaseEdit.findMany({
        orderBy: { createdAt: 'desc' },
        take: 25,
        include: {
          playAppLink: {
            select: {
              packageName: true,
              game: { select: { id: true, displayName: true, gameKey: true } },
            },
          },
          createdByUser: { select: { email: true } },
          approvedByUser: { select: { email: true } },
        },
      }),
      this.prisma.game.findMany({
        where: { status: { in: ['ACTIVE', 'PAUSED'] } },
        orderBy: { displayName: 'asc' },
        select: {
          id: true,
          gameKey: true,
          displayName: true,
          packageName: true,
          status: true,
          playAppLink: {
            include: {
              trackSnapshots: true,
              connection: { select: { googleAccountEmail: true, status: true } },
            },
          },
        },
      }),
      this.prisma.preAabReleaseGate.findMany({
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: {
          id: true,
          gameId: true,
          track: true,
          versionCode: true,
          versionName: true,
          status: true,
          releaseBlocked: true,
          createdAt: true,
        },
      }),
      this.prisma.playReleaseEdit.findMany({
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: {
          id: true,
          playAppLinkId: true,
          track: true,
          versionCode: true,
          versionName: true,
          status: true,
          createdAt: true,
        },
      }),
      this.prisma.playReview.groupBy({
        by: ['playAppLinkId'],
        _count: { _all: true },
        _avg: { starRating: true },
      }),
      this.prisma.playReview.groupBy({
        by: ['playAppLinkId'],
        where: { developerReplyText: null },
        _count: { _all: true },
      }),
      this.prisma.playVitalsDaily.findMany({
        orderBy: { metricDate: 'desc' },
        take: 200,
        select: {
          playAppLinkId: true,
          metricDate: true,
          crashRatePpm: true,
          userPerceivedCrashRatePpm: true,
          anrRatePpm: true,
          userPerceivedAnrRatePpm: true,
        },
      }),
    ]);

    const gateByGame = new Map<string, (typeof latestGatesRaw)[number]>();
    for (const g of latestGatesRaw) {
      if (!gateByGame.has(g.gameId)) gateByGame.set(g.gameId, g);
    }

    const editByLink = new Map<string, (typeof latestEditsRaw)[number]>();
    for (const e of latestEditsRaw) {
      if (!editByLink.has(e.playAppLinkId)) editByLink.set(e.playAppLinkId, e);
    }

    const revStatsByLink = new Map<string, { total: number; avgRating: string | null }>();
    for (const r of totalReviewsByLink) {
      revStatsByLink.set(r.playAppLinkId, {
        total: r._count._all,
        avgRating: r._avg.starRating !== null ? r._avg.starRating.toFixed(2) : null,
      });
    }
    const unansweredByLink = new Map(unansweredReviewsByLink.map((r) => [r.playAppLinkId, r._count._all]));

    const vitalsByLink = new Map<string, (typeof latestVitalsRaw)[number]>();
    for (const v of latestVitalsRaw) {
      if (!vitalsByLink.has(v.playAppLinkId)) vitalsByLink.set(v.playAppLinkId, v);
    }

    const formatTrack = (snap: {
      track: string;
      releaseName: string | null;
      status: string | null;
      latestVersionCode: bigint | null;
      userFraction: number | null;
      syncedAt: Date;
    } | undefined) =>
      snap
        ? {
          track: snap.track,
          releaseName: snap.releaseName,
          status: snap.status,
          latestVersionCode: snap.latestVersionCode?.toString() ?? null,
          userFraction: snap.userFraction,
          syncedAt: snap.syncedAt.toISOString(),
        }
        : null;

    const portfolioMatrix = allPortfolioGames.map((g) => {
      const link = g.playAppLink;
      const snapByTrack = new Map((link?.trackSnapshots ?? []).map((s) => [s.track.toLowerCase(), s]));
      const gate = gateByGame.get(g.id) ?? null;
      const edit = link ? editByLink.get(link.id) ?? null : null;
      const rev = link ? revStatsByLink.get(link.id) : undefined;
      const unanswered = link ? unansweredByLink.get(link.id) ?? 0 : 0;
      const vit = link ? vitalsByLink.get(link.id) ?? null : null;
      const crashPpm = vit ? (vit.userPerceivedCrashRatePpm ?? vit.crashRatePpm) : null;
      const anrPpm = vit ? (vit.userPerceivedAnrRatePpm ?? vit.anrRatePpm) : null;

      return {
        gameId: g.id,
        gameKey: g.gameKey,
        displayName: g.displayName,
        gameStatus: g.status,
        playAppLinkId: link?.id ?? null,
        packageName: link?.packageName ?? g.packageName,
        appTitle: link?.appTitle ?? null,
        defaultLanguage: link?.defaultLanguage ?? null,
        listingComplete: Boolean(link?.appTitle && link?.defaultLanguage),
        connectionEmail: link?.connection.googleAccountEmail ?? null,
        connectionStatus: link?.connection.status ?? null,
        lastSyncedAt: link?.lastSyncedAt?.toISOString() ?? null,
        tracksSyncedCount: link?.trackSnapshots.length ?? 0,
        tracks: {
          internal: formatTrack(snapByTrack.get('internal')),
          alpha: formatTrack(snapByTrack.get('alpha')),
          beta: formatTrack(snapByTrack.get('beta')),
          production: formatTrack(snapByTrack.get('production')),
        },
        latestAabGate: gate
          ? {
            id: gate.id,
            track: gate.track,
            versionCode: gate.versionCode,
            versionName: gate.versionName,
            status: gate.status,
            releaseBlocked: gate.releaseBlocked,
            createdAt: gate.createdAt.toISOString(),
          }
          : null,
        latestReleaseEdit: edit
          ? {
            id: edit.id,
            track: edit.track,
            versionCode: edit.versionCode?.toString() ?? null,
            versionName: edit.versionName,
            status: edit.status,
            createdAt: edit.createdAt.toISOString(),
          }
          : null,
        reviews: {
          total: rev?.total ?? 0,
          unanswered,
          avgRating: rev?.avgRating ?? null,
        },
        vitals: vit
          ? {
            latestDate: vit.metricDate.toISOString().slice(0, 10),
            crashRatePct: crashPpm !== null ? (crashPpm / 10_000).toFixed(2) : null,
            anrRatePct: anrPpm !== null ? (anrPpm / 10_000).toFixed(2) : null,
          }
          : null,
      };
    });

    return {
      oauthConfigured: this.oauthService.isConfigured('PLAY'),
      connections: connections.map((c) => ({
        ...c,
        lastVerifiedAt: c.lastVerifiedAt?.toISOString() ?? null,
      })),
      linkedApps: linkedApps.map((a) => ({
        ...a,
        trackSnapshots: a.trackSnapshots.map((s) => ({
          ...s,
          latestVersionCode: s.latestVersionCode?.toString() ?? null,
          syncedAt: s.syncedAt.toISOString(),
        })),
        lastSyncedAt: a.lastSyncedAt?.toISOString() ?? null,
        createdAt: a.createdAt.toISOString(),
        updatedAt: a.updatedAt.toISOString(),
      })),
      portfolioMatrix,
      eligibleAndroidGames: androidGames.map((g) => ({
        ...g,
        playAppLink: g.playAppLink
          ? {
            id: g.playAppLink.id,
            lastSyncedAt: g.playAppLink.lastSyncedAt?.toISOString() ?? null,
          }
          : null,
      })),
      releases: recentReleases.map((r) => ({
        id: r.id,
        playAppLinkId: r.playAppLinkId,
        packageName: r.playAppLink.packageName,
        game: r.playAppLink.game,
        googleEditId: r.googleEditId,
        track: r.track,
        versionCode: r.versionCode?.toString() ?? null,
        versionName: r.versionName,
        status: r.status,
        releaseNotes: r.releaseNotes,
        createdByEmail: r.createdByUser.email,
        approvedByEmail: r.approvedByUser?.email ?? null,
        committedAt: r.committedAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  async linkApp(input: LinkPlayAppInput, actor: PlayActor) {
    const [game, conn] = await Promise.all([
      this.prisma.game.findUnique({ where: { id: input.gameId } }),
      this.prisma.googleConnection.findUnique({ where: { id: input.connectionId } }),
    ]);

    if (!game) throw new PlayServiceError('NOT_FOUND', 404, 'Game not found.');
    if (!conn || conn.provider !== 'PLAY' || conn.status !== 'CONNECTED') {
      throw new PlayServiceError(
        'VALIDATION_ERROR',
        400,
        'Connected Google Play OAuth account is required before linking a package.',
      );
    }

    const saved = await this.prisma.playAppLink.upsert({
      where: { gameId: game.id },
      create: {
        gameId: game.id,
        connectionId: conn.id,
        packageName: input.packageName,
        developerAccountLabel: input.developerAccountLabel || conn.googleAccountEmail,
        appTitle: game.displayName,
      },
      update: {
        connectionId: conn.id,
        packageName: input.packageName,
        developerAccountLabel: input.developerAccountLabel || conn.googleAccountEmail,
      },
    });

    await this.prisma.publisherGameProfile.updateMany({
      where: { gameId: game.id },
      data: { playReady: true },
    });

    await recordAuditEvent(this.prisma, {
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: 'PLAY_APP_LINKED',
      resourceType: 'PlayAppLink',
      resourceId: saved.id,
      gameId: game.id,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      status: 'SUCCESS',
      newState: { packageName: saved.packageName, connectionId: conn.id },
    });

    return {
      ...saved,
      lastSyncedAt: saved.lastSyncedAt?.toISOString() ?? null,
      createdAt: saved.createdAt.toISOString(),
      updatedAt: saved.updatedAt.toISOString(),
    };
  }

  async syncPlayApp(playAppLinkId: string, actor: PlayActor | SystemPlayActor) {
    const link = await this.prisma.playAppLink.findUnique({
      where: { id: playAppLinkId },
    });
    if (!link) throw new PlayServiceError('NOT_FOUND', 404, 'Play app link not found.');

    const syncRun = await this.prisma.syncJobRun.create({
      data: {
        jobType: 'PLAY_FULL_SYNC',
        provider: 'PLAY',
        gameId: link.gameId,
        status: 'RUNNING',
      },
    });

    try {
      const { accessToken } = await this.oauthService.getValidAccessToken(link.connectionId);

      // 1. Pull store listings & tracks via ephemeral read-only edit (cleaned up immediately)
      let tracks: PlayTrack[] = [];
      let appTitle = link.appTitle;
      let defaultLanguage = link.defaultLanguage;
      let resolvedIconUrl: string | null = null;

      const tempEdit = await this.playClient.insertEdit(accessToken, link.packageName);
      try {
        const [tracksRes, listingsRes] = await Promise.all([
          this.playClient.listTracks(accessToken, link.packageName, tempEdit.id),
          this.playClient.listListings(accessToken, link.packageName, tempEdit.id).catch(() => ({
            listings: [],
          })),
        ]);
        tracks = tracksRes.tracks ?? [];
        const primaryListing = listingsRes.listings?.[0];
        if (primaryListing) {
          appTitle = primaryListing.title ?? appTitle;
          defaultLanguage = primaryListing.language ?? defaultLanguage;
        }
        const iconRes = await this.playClient
          .listListingImages(
            accessToken,
            link.packageName,
            tempEdit.id,
            defaultLanguage || 'en-US',
            'icon',
          )
          .catch(() => ({ images: [] }));
        const apiCandidate = iconRes.images?.[0]?.url ?? '';
        if (apiCandidate && isTrustedGooglePlayIconUrl(apiCandidate)) {
          resolvedIconUrl = apiCandidate;
        }
      } finally {
        await this.playClient.deleteEdit(accessToken, link.packageName, tempEdit.id).catch(() => undefined);
      }

      if (!resolvedIconUrl) {
        resolvedIconUrl = await fetchGooglePlayStoreIconUrl(link.packageName);
      }

      // Persist live Play track snapshots (internal / alpha / beta / production)
      const trackSyncedAt = new Date();
      for (const trk of tracks) {
        const trackKey = trk.track.toLowerCase().slice(0, 64);
        const releases = trk.releases ?? [];
        const activeRel =
          releases.find((r) => r.status === 'inProgress' || r.status === 'completed') ??
          releases[0] ??
          null;
        const versionCodes = (activeRel?.versionCodes ?? []).filter((v) => /^\d+$/.test(String(v)));
        const maxCode = versionCodes.reduce<bigint | null>((max, vc) => {
          const parsed = BigInt(vc);
          return max === null || parsed > max ? parsed : max;
        }, null);

        await this.prisma.playTrackSnapshot.upsert({
          where: {
            playAppLinkId_track: { playAppLinkId: link.id, track: trackKey },
          },
          create: {
            playAppLinkId: link.id,
            track: trackKey,
            releaseName: activeRel?.name ?? null,
            status: activeRel?.status ?? (releases.length === 0 ? 'empty' : null),
            versionCodesJson: versionCodes as Prisma.InputJsonValue,
            latestVersionCode: maxCode,
            userFraction: activeRel?.userFraction ?? null,
            releaseNotesJson: activeRel?.releaseNotes
              ? (activeRel.releaseNotes as Prisma.InputJsonValue)
              : undefined,
            syncedAt: trackSyncedAt,
          },
          update: {
            releaseName: activeRel?.name ?? null,
            status: activeRel?.status ?? (releases.length === 0 ? 'empty' : null),
            versionCodesJson: versionCodes as Prisma.InputJsonValue,
            latestVersionCode: maxCode,
            userFraction: activeRel?.userFraction ?? null,
            releaseNotesJson: activeRel?.releaseNotes
              ? (activeRel.releaseNotes as Prisma.InputJsonValue)
              : undefined,
            syncedAt: trackSyncedAt,
          },
        });
      }

      // 2. Pull reviews
      const reviewsRes = await this.playClient.listReviews(accessToken, link.packageName);
      let reviewsSynced = 0;
      for (const r of reviewsRes.reviews ?? []) {
        const userComment = r.comments?.find((c) => c.userComment)?.userComment;
        const devComment = r.comments?.find((c) => c.developerComment)?.developerComment;
        if (!userComment) continue;

        const sec = Number(userComment.lastModified?.seconds ?? '0');
        const reviewUpdatedAt = sec > 0 ? new Date(sec * 1000) : new Date();
        const repliedAtSec = Number(devComment?.lastModified?.seconds ?? '0');

        await this.prisma.playReview.upsert({
          where: { googleReviewId: r.reviewId },
          create: {
            playAppLinkId: link.id,
            googleReviewId: r.reviewId,
            authorName: r.authorName ?? null,
            starRating: userComment.starRating ?? 5,
            commentText: userComment.text ?? '',
            appVersionName: userComment.appVersionName ?? null,
            device: userComment.device ?? null,
            reviewUpdatedAt,
            developerReplyText: devComment?.text ?? null,
            repliedAt: repliedAtSec > 0 ? new Date(repliedAtSec * 1000) : null,
            lastSyncedAt: new Date(),
          },
          update: {
            starRating: userComment.starRating ?? 5,
            commentText: userComment.text ?? '',
            appVersionName: userComment.appVersionName ?? null,
            device: userComment.device ?? null,
            reviewUpdatedAt,
            ...(devComment?.text
              ? {
                developerReplyText: devComment.text,
                repliedAt: repliedAtSec > 0 ? new Date(repliedAtSec * 1000) : undefined,
              }
              : {}),
            lastSyncedAt: new Date(),
          },
        });
        reviewsSynced++;
      }

      // 3. Pull last 7 days of Android Vitals (Crash + ANR rate); clamp to Google freshness lag (~1-2 days) cleanly
      const endDt = new Date(Date.now() - 86_400_000);
      const startDt = new Date(endDt.getTime() - 7 * 86_400_000);
      const startIso = startDt.toISOString().slice(0, 10);
      const endIso = endDt.toISOString().slice(0, 10);
      let vitalsSynced = 0;
      let vitalsWarning: string | null = null;

      try {
        const fetchVitalsPair = (sIso: string, eIso: string) =>
          Promise.all([
            this.playClient.queryVitalsMetricSet(
              accessToken,
              link.packageName,
              'crashRateMetricSet',
              sIso,
              eIso,
            ),
            this.playClient.queryVitalsMetricSet(
              accessToken,
              link.packageName,
              'anrRateMetricSet',
              sIso,
              eIso,
            ),
          ]);

        let crashRes: { rows?: VitalsMetricRow[] };
        let anrRes: { rows?: VitalsMetricRow[] };
        try {
          [crashRes, anrRes] = await fetchVitalsPair(startIso, endIso);
        } catch (freshErr) {
          const msg = freshErr instanceof Error ? freshErr.message : '';
          const match = /current freshness (\d{4}-\d{2}-\d{2})/i.exec(msg);
          if (!match) throw freshErr;
          const clampedEnd = new Date(`${match[1]}T00:00:00.000Z`);
          const clampedStart = new Date(clampedEnd.getTime() - 7 * 86_400_000);
          [crashRes, anrRes] = await fetchVitalsPair(
            clampedStart.toISOString().slice(0, 10),
            clampedEnd.toISOString().slice(0, 10),
          );
        }

        const merged = new Map<
          string,
          {
            metricDate: Date;
            countryCode: string;
            crashRatePpm: number | null;
            userPerceivedCrashRatePpm: number | null;
            anrRatePpm: number | null;
            userPerceivedAnrRatePpm: number | null;
          }
        >();

        for (const row of crashRes.rows ?? []) {
          const st = row.startTime;
          if (!st?.year || !st?.month || !st?.day) continue;
          const iso = `${st.year}-${String(st.month).padStart(2, '0')}-${String(st.day).padStart(2, '0')}`;
          const country = row.dimensions?.find((d) => d.dimension === 'countryCode')?.stringValue ?? '';
          const hash = computeDimensionHash({ iso, country });
          const crash = row.metrics?.find((m) => m.metric === 'crashRate')?.decimalValue?.value;
          const upCrash = row.metrics?.find((m) => m.metric === 'userPerceivedCrashRate')?.decimalValue?.value;
          merged.set(hash, {
            metricDate: new Date(`${iso}T00:00:00.000Z`),
            countryCode: country.slice(0, 8),
            crashRatePpm: ratioDecimalToPpm(crash),
            userPerceivedCrashRatePpm: ratioDecimalToPpm(upCrash),
            anrRatePpm: null,
            userPerceivedAnrRatePpm: null,
          });
        }

        for (const row of anrRes.rows ?? []) {
          const st = row.startTime;
          if (!st?.year || !st?.month || !st?.day) continue;
          const iso = `${st.year}-${String(st.month).padStart(2, '0')}-${String(st.day).padStart(2, '0')}`;
          const country = row.dimensions?.find((d) => d.dimension === 'countryCode')?.stringValue ?? '';
          const hash = computeDimensionHash({ iso, country });
          const anr = row.metrics?.find((m) => m.metric === 'anrRate')?.decimalValue?.value;
          const upAnr = row.metrics?.find((m) => m.metric === 'userPerceivedAnrRate')?.decimalValue?.value;
          const cur = merged.get(hash) ?? {
            metricDate: new Date(`${iso}T00:00:00.000Z`),
            countryCode: country.slice(0, 8),
            crashRatePpm: null,
            userPerceivedCrashRatePpm: null,
            anrRatePpm: null,
            userPerceivedAnrRatePpm: null,
          };
          cur.anrRatePpm = ratioDecimalToPpm(anr);
          cur.userPerceivedAnrRatePpm = ratioDecimalToPpm(upAnr);
          merged.set(hash, cur);
        }

        for (const [dimHash, item] of merged.entries()) {
          await this.prisma.playVitalsDaily.upsert({
            where: {
              playAppLinkId_metricDate_dimensionHash: {
                playAppLinkId: link.id,
                metricDate: item.metricDate,
                dimensionHash: dimHash,
              },
            },
            create: {
              playAppLinkId: link.id,
              metricDate: item.metricDate,
              countryCode: item.countryCode,
              dimensionHash: dimHash,
              crashRatePpm: item.crashRatePpm,
              userPerceivedCrashRatePpm: item.userPerceivedCrashRatePpm,
              anrRatePpm: item.anrRatePpm,
              userPerceivedAnrRatePpm: item.userPerceivedAnrRatePpm,
              syncedAt: new Date(),
            },
            update: {
              crashRatePpm: item.crashRatePpm,
              userPerceivedCrashRatePpm: item.userPerceivedCrashRatePpm,
              anrRatePpm: item.anrRatePpm,
              userPerceivedAnrRatePpm: item.userPerceivedAnrRatePpm,
              syncedAt: new Date(),
            },
          });
          vitalsSynced++;
        }
      } catch (vErr) {
        vitalsWarning =
          vErr instanceof Error
            ? `Play Reporting API unavailable: ${vErr.message}`
            : 'Android Vitals unavailable for this account.';
      }

      await this.prisma.playAppLink.update({
        where: { id: link.id },
        data: {
          appTitle,
          defaultLanguage,
          lastSyncedAt: new Date(),
        },
      });

      if (resolvedIconUrl) {
        await this.prisma.game.update({
          where: { id: link.gameId },
          data: { iconUrl: resolvedIconUrl },
        });
      }

      await this.prisma.publisherGameProfile.updateMany({
        where: { gameId: link.gameId },
        data: { playReady: true, lastSyncedAt: new Date() },
      });

      const totalProcessed = reviewsSynced + vitalsSynced;
      await this.prisma.syncJobRun.update({
        where: { id: syncRun.id },
        data: {
          status: vitalsWarning ? 'PARTIAL' : 'SUCCEEDED',
          rowsProcessed: totalProcessed,
          errorMessage: vitalsWarning,
          finishedAt: new Date(),
        },
      });

      await recordAuditEvent(this.prisma, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'PLAY_APP_SYNCED',
        resourceType: 'PlayAppLink',
        resourceId: link.id,
        gameId: link.gameId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        metadata: { reviewsSynced, vitalsSynced, vitalsWarning },
      });

      return {
        playAppLinkId: link.id,
        packageName: link.packageName,
        appTitle,
        tracks,
        reviewsSynced,
        vitalsSynced,
        vitalsWarning,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Play sync failed';
      await this.prisma.syncJobRun.update({
        where: { id: syncRun.id },
        data: {
          status: 'FAILED',
          errorCode: err instanceof PlayApiError ? err.code : 'PLAY_SYNC_ERROR',
          errorMessage: msg,
          finishedAt: new Date(),
        },
      });
      throw new PlayServiceError(
        err instanceof PlayApiError ? err.code : 'PLAY_SYNC_ERROR',
        err instanceof PlayApiError ? err.statusCode : 502,
        msg,
      );
    }
  }

  async syncAllPlayApps(input: PlayPortfolioSyncInput, actor: PlayActor | SystemPlayActor) {
    const links = await this.prisma.playAppLink.findMany({
      where: input.gameIds?.length ? { gameId: { in: input.gameIds } } : undefined,
      include: { game: { select: { id: true, displayName: true, gameKey: true } } },
      orderBy: { updatedAt: 'desc' },
    });

    const results: Array<{
      playAppLinkId: string;
      gameId: string;
      displayName: string;
      packageName: string;
      status: 'SUCCEEDED' | 'PARTIAL' | 'FAILED';
      tracksCount: number;
      reviewsSynced: number;
      vitalsSynced: number;
      warning: string | null;
      error: string | null;
    }> = [];

    for (const link of links) {
      try {
        const res = await this.syncPlayApp(link.id, actor);
        results.push({
          playAppLinkId: link.id,
          gameId: link.gameId,
          displayName: link.game.displayName,
          packageName: link.packageName,
          status: res.vitalsWarning ? 'PARTIAL' : 'SUCCEEDED',
          tracksCount: res.tracks.length,
          reviewsSynced: res.reviewsSynced,
          vitalsSynced: res.vitalsSynced,
          warning: res.vitalsWarning,
          error: null,
        });
      } catch (err) {
        results.push({
          playAppLinkId: link.id,
          gameId: link.gameId,
          displayName: link.game.displayName,
          packageName: link.packageName,
          status: 'FAILED',
          tracksCount: 0,
          reviewsSynced: 0,
          vitalsSynced: 0,
          warning: null,
          error: err instanceof Error ? err.message : 'Sync failed',
        });
      }
    }

    return {
      totalAttempted: results.length,
      succeededCount: results.filter((r) => r.status === 'SUCCEEDED').length,
      partialCount: results.filter((r) => r.status === 'PARTIAL').length,
      failedCount: results.filter((r) => r.status === 'FAILED').length,
      results,
    };
  }

  async createReleaseDraft(
    playAppLinkId: string,
    input: CreatePlayReleaseDraftInput,
    actor: PlayActor,
  ) {
    const link = await this.prisma.playAppLink.findUnique({ where: { id: playAppLinkId } });
    if (!link) throw new PlayServiceError('NOT_FOUND', 404, 'Play app link not found.');

    const { accessToken } = await this.oauthService.getValidAccessToken(link.connectionId);

    const edit = await this.playClient.insertEdit(accessToken, link.packageName);
    const statusStr = input.rolloutFraction && input.rolloutFraction < 1 ? 'inProgress' : 'completed';

    await this.playClient.updateTrack(accessToken, link.packageName, edit.id, input.track, {
      releases: [
        {
          name: input.versionName,
          versionCodes: [String(input.versionCode)],
          status: statusStr,
          ...(input.rolloutFraction && input.rolloutFraction < 1
            ? { userFraction: input.rolloutFraction }
            : {}),
          ...(input.releaseNotesText
            ? {
              releaseNotes: [
                {
                  language: input.releaseNotesLanguage,
                  text: input.releaseNotesText,
                },
              ],
            }
            : {}),
        },
      ],
    });

    await this.playClient.validateEdit(accessToken, link.packageName, edit.id);

    const saved = await this.prisma.$transaction(async (tx) => {
      const release = await tx.playReleaseEdit.create({
        data: {
          playAppLinkId: link.id,
          googleEditId: edit.id,
          track: input.track,
          versionCode: BigInt(input.versionCode),
          versionName: input.versionName,
          status: input.submitForApproval ? 'PENDING_APPROVAL' : 'VALIDATED',
          releaseNotes: input.releaseNotesText
            ? ({ language: input.releaseNotesLanguage, text: input.releaseNotesText } as Prisma.InputJsonValue)
            : undefined,
          createdByUserId: actor.userId,
        },
      });

      let approvalId: string | null = null;
      if (input.submitForApproval) {
        const approval = await tx.approvalRequest.create({
          data: {
            entityType: 'PLAY_RELEASE_EDIT',
            entityId: release.id,
            action: `COMMIT_PLAY_${input.track.toUpperCase()}`,
            status: 'PENDING',
            requestedByUserId: actor.userId,
            reason: `Google Play ${input.track} track release v${input.versionName} (${input.versionCode})`,
            payloadSnapshot: {
              packageName: link.packageName,
              track: input.track,
              versionCode: String(input.versionCode),
              versionName: input.versionName,
              googleEditId: edit.id,
            } as Prisma.InputJsonValue,
          },
        });
        approvalId = approval.id;
      }

      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'PLAY_RELEASE_DRAFT_VALIDATED',
        resourceType: 'PlayReleaseEdit',
        resourceId: release.id,
        gameId: link.gameId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        newState: {
          track: input.track,
          versionCode: String(input.versionCode),
          versionName: input.versionName,
          googleEditId: edit.id,
          approvalId,
        },
      });

      return { release, approvalId };
    });

    return {
      id: saved.release.id,
      googleEditId: saved.release.googleEditId,
      track: saved.release.track,
      versionCode: saved.release.versionCode?.toString() ?? null,
      versionName: saved.release.versionName,
      status: saved.release.status,
      approvalId: saved.approvalId,
    };
  }

  async commitRelease(releaseEditId: string, actor: PlayActor, notes?: string) {
    const release = await this.prisma.playReleaseEdit.findUnique({
      where: { id: releaseEditId },
      include: { playAppLink: true },
    });
    if (!release) {
      throw new PlayServiceError('NOT_FOUND', 404, 'Release edit not found.');
    }
    if (release.status === 'COMMITTED') {
      throw new PlayServiceError('CONFLICT', 409, 'This Play release edit has already been committed.');
    }
    if (!release.googleEditId) {
      throw new PlayServiceError('VALIDATION_ERROR', 400, 'Missing Google Play editId.');
    }

    const approvedRequest = await this.prisma.approvalRequest.findFirst({
      where: {
        entityType: 'PLAY_RELEASE_EDIT',
        entityId: release.id,
        status: 'APPROVED',
      },
    });

    if (release.track === 'production' && !approvedRequest) {
      throw new PlayServiceError(
        'APPROVAL_REQUIRED',
        409,
        'Production Google Play releases require explicit administrator approval before commit.',
      );
    }

    if (release.track === 'production') {
      const mfaCheck = await checkGovernanceAdminMfa(this.prisma, actor.userId);
      if (!mfaCheck.allowed) {
        await recordAuditEvent(this.prisma, {
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'PLAY_RELEASE_MFA_REQUIRED_BLOCKED',
          resourceType: 'PlayReleaseEdit',
          resourceId: release.id,
          gameId: release.playAppLink.gameId,
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          status: 'DENIED',
        });
        throw new PlayServiceError(
          'MFA_REQUIRED_BY_GOVERNANCE',
          403,
          'Organization governance requires TOTP MFA enabled on your account before committing production Play releases.',
        );
      }
    }

    if (release.track === 'production' && release.versionCode) {
      const latestGate = await this.prisma.preAabReleaseGate.findFirst({
        where: {
          gameId: release.playAppLink.gameId,
          versionCode: Number(release.versionCode),
        },
        orderBy: { createdAt: 'desc' },
      });
      if (latestGate && latestGate.releaseBlocked) {
        throw new PlayServiceError(
          'PRE_AAB_GATE_BLOCKED',
          409,
          `Production commit blocked by Pre-AAB Release Gate (${latestGate.blockingReasons[0] ?? 'failed release readiness checks'}).`,
        );
      }
    }

    const { accessToken } = await this.oauthService.getValidAccessToken(
      release.playAppLink.connectionId,
    );

    await this.playClient.commitEdit(
      accessToken,
      release.playAppLink.packageName,
      release.googleEditId,
    );

    const updated = await this.prisma.$transaction(async (tx) => {
      const committed = await tx.playReleaseEdit.update({
        where: { id: release.id },
        data: {
          status: 'COMMITTED',
          approvedByUserId: approvedRequest?.reviewedByUserId ?? actor.userId,
          committedAt: new Date(),
        },
      });

      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'PLAY_RELEASE_COMMITTED',
        resourceType: 'PlayReleaseEdit',
        resourceId: committed.id,
        gameId: release.playAppLink.gameId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        newState: {
          track: committed.track,
          versionName: committed.versionName,
          googleEditId: committed.googleEditId,
          notes,
        },
      });

      return committed;
    });

    return {
      id: updated.id,
      status: updated.status,
      committedAt: updated.committedAt?.toISOString() ?? null,
    };
  }

  async listReviews(playAppLinkId: string, query: PlayReviewsQuery) {
    const where: Prisma.PlayReviewWhereInput = { playAppLinkId };
    if (query.starRating !== undefined) {
      where.starRating = query.starRating;
    }
    if (query.unansweredOnly) {
      where.developerReplyText = null;
    }

    const skip = (query.page - 1) * query.pageSize;
    const [total, items] = await Promise.all([
      this.prisma.playReview.count({ where }),
      this.prisma.playReview.findMany({
        where,
        orderBy: { reviewUpdatedAt: 'desc' },
        skip,
        take: query.pageSize,
        include: { repliedByUser: { select: { email: true } } },
      }),
    ]);

    return {
      items: items.map((r) => ({
        id: r.id,
        googleReviewId: r.googleReviewId,
        authorName: r.authorName,
        starRating: r.starRating,
        commentText: r.commentText,
        appVersionName: r.appVersionName,
        device: r.device,
        reviewUpdatedAt: r.reviewUpdatedAt.toISOString(),
        developerReplyText: r.developerReplyText,
        repliedByEmail: r.repliedByUser?.email ?? null,
        repliedAt: r.repliedAt?.toISOString() ?? null,
      })),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }

  async replyToReview(reviewId: string, input: ReplyPlayReviewInput, actor: PlayActor) {
    const review = await this.prisma.playReview.findUnique({
      where: { id: reviewId },
      include: { playAppLink: true },
    });
    if (!review) {
      throw new PlayServiceError('NOT_FOUND', 404, 'Review not found.');
    }

    const { accessToken } = await this.oauthService.getValidAccessToken(
      review.playAppLink.connectionId,
    );

    const apiResp = await this.playClient.replyToReview(
      accessToken,
      review.playAppLink.packageName,
      review.googleReviewId,
      input.replyText,
    );

    const repliedText = apiResp.result?.replyText ?? input.replyText;
    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.playReview.update({
        where: { id: review.id },
        data: {
          developerReplyText: repliedText,
          repliedByUserId: actor.userId,
          repliedAt: new Date(),
        },
      });

      await recordAuditEvent(tx, {
        actorUserId: actor.userId,
        actorEmail: actor.email,
        action: 'PLAY_REVIEW_REPLIED',
        resourceType: 'PlayReview',
        resourceId: saved.id,
        gameId: review.playAppLink.gameId,
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        status: 'SUCCESS',
        newState: { googleReviewId: saved.googleReviewId, replyText: repliedText },
      });

      return saved;
    });

    return {
      id: updated.id,
      developerReplyText: updated.developerReplyText,
      repliedAt: updated.repliedAt?.toISOString() ?? null,
    };
  }

  async listVitals(playAppLinkId: string) {
    const rows = await this.prisma.playVitalsDaily.findMany({
      where: { playAppLinkId },
      orderBy: [{ metricDate: 'desc' }, { countryCode: 'asc' }],
      take: 100,
    });

    return {
      items: rows.map((r) => ({
        id: r.id,
        metricDate: r.metricDate.toISOString().slice(0, 10),
        countryCode: r.countryCode || 'ALL',
        crashRatePct: r.crashRatePpm !== null ? (r.crashRatePpm / 10_000).toFixed(3) : null,
        userPerceivedCrashRatePct:
          r.userPerceivedCrashRatePpm !== null
            ? (r.userPerceivedCrashRatePpm / 10_000).toFixed(3)
            : null,
        anrRatePct: r.anrRatePpm !== null ? (r.anrRatePpm / 10_000).toFixed(3) : null,
        userPerceivedAnrRatePct:
          r.userPerceivedAnrRatePpm !== null
            ? (r.userPerceivedAnrRatePpm / 10_000).toFixed(3)
            : null,
        syncedAt: r.syncedAt.toISOString(),
      })),
    };
  }

  async getMonetizationCatalog(playAppLinkId: string) {
    const link = await this.prisma.playAppLink.findUnique({ where: { id: playAppLinkId } });
    if (!link) throw new PlayServiceError('NOT_FOUND', 404, 'Play app link not found.');

    const { accessToken } = await this.oauthService.getValidAccessToken(link.connectionId);

    const [productsRes, subsRes, voidedRes] = await Promise.all([
      this.playClient.listInAppProducts(accessToken, link.packageName).catch(() => ({ inappproduct: [] })),
      this.playClient.listSubscriptions(accessToken, link.packageName).catch(() => ({ subscriptions: [] })),
      this.playClient.listVoidedPurchases(accessToken, link.packageName).catch(() => ({ voidedPurchases: [] })),
    ]);

    return {
      packageName: link.packageName,
      inAppProducts: productsRes.inappproduct ?? [],
      subscriptions: subsRes.subscriptions ?? [],
      voidedPurchases: voidedRes.voidedPurchases ?? [],
    };
  }

  async verifyAndAcknowledgePurchase(
    playAppLinkId: string,
    input: VerifyPlayPurchaseInput,
    actor: PlayActor,
  ) {
    const link = await this.prisma.playAppLink.findUnique({ where: { id: playAppLinkId } });
    if (!link) throw new PlayServiceError('NOT_FOUND', 404, 'Play app link not found.');

    const { accessToken } = await this.oauthService.getValidAccessToken(link.connectionId);

    const details = input.isSubscription
      ? await this.playClient.getSubscriptionV2(accessToken, link.packageName, input.purchaseToken)
      : await this.playClient.getProductPurchase(
        accessToken,
        link.packageName,
        input.productId,
        input.purchaseToken,
      );

    let acknowledged = false;
    if (!input.isSubscription && input.acknowledge) {
      await this.playClient.acknowledgeProductPurchase(
        accessToken,
        link.packageName,
        input.productId,
        input.purchaseToken,
      );
      acknowledged = true;
    }

    const orderId =
      typeof details.orderId === 'string'
        ? details.orderId
        : typeof details.latestOrderId === 'string'
          ? details.latestOrderId
          : input.purchaseToken.slice(0, 48);

    const purchaseState =
      typeof details.purchaseState === 'number'
        ? details.purchaseState
        : typeof details.subscriptionState === 'string'
          ? details.subscriptionState
          : null;

    await this.prisma.rewardTransaction.upsert({
      where: { idempotencyKey: `play:${orderId}` },
      create: {
        gameId: link.gameId,
        playerId: input.playerId ?? 'play-purchase',
        idempotencyKey: `play:${orderId}`,
        externalTxId: orderId,
        source: 'PLAY_PURCHASE',
        currencyType: input.productId.slice(0, 48),
        amountUnits: 1n,
        status: purchaseState === 1 || details.subscriptionState === 'SUBSCRIPTION_STATE_CANCELED' ? 'REJECTED' : 'VERIFIED',
        verifiedAt: new Date(),
        metadata: { productId: input.productId, acknowledged, details } as Prisma.InputJsonValue,
      },
      update: {
        verifiedAt: new Date(),
        metadata: { productId: input.productId, acknowledged, details } as Prisma.InputJsonValue,
      },
    });

    await recordAuditEvent(this.prisma, {
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: 'PLAY_PURCHASE_VERIFIED',
      resourceType: 'PlayAppLink',
      resourceId: link.id,
      gameId: link.gameId,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      status: 'SUCCESS',
      newState: { productId: input.productId, orderId, acknowledged, purchaseState },
    });

    return {
      packageName: link.packageName,
      productId: input.productId,
      orderId,
      acknowledged,
      details,
    };
  }
}
