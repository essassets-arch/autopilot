import type {
  CreatePlayReleaseDraftInput,
  LinkPlayAppInput,
  PlayReviewsQuery,
  ReplyPlayReviewInput,
  VerifyPlayPurchaseInput,
} from '@ess/shared';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { recordAuditEvent } from '../../core/audit/audit.service.js';
import { computeDimensionHash } from '../../core/secrets/crypto.service.js';
import type { GoogleOAuthService } from '../google-auth/google-oauth.service.js';
import { GooglePlayApiClient, PlayApiError, type PlayTrack } from './play-api.client.js';

export interface PlayActor {
  userId: string;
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
  ) {}

  async listOverview() {
    const [connections, linkedApps, androidGames, recentReleases] = await Promise.all([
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
    ]);

    return {
      oauthConfigured: this.oauthService.isConfigured('PLAY'),
      connections: connections.map((c) => ({
        ...c,
        lastVerifiedAt: c.lastVerifiedAt?.toISOString() ?? null,
      })),
      linkedApps: linkedApps.map((a) => ({
        ...a,
        lastSyncedAt: a.lastSyncedAt?.toISOString() ?? null,
        createdAt: a.createdAt.toISOString(),
        updatedAt: a.updatedAt.toISOString(),
      })),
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

  async syncPlayApp(playAppLinkId: string, actor: PlayActor) {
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
      } finally {
        await this.playClient.deleteEdit(accessToken, link.packageName, tempEdit.id).catch(() => undefined);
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

      // 3. Pull last 7 days of Android Vitals (Crash + ANR rate); degrade cleanly if Reporting API 403/unavailable
      const endDt = new Date();
      const startDt = new Date(endDt.getTime() - 7 * 86_400_000);
      const startIso = startDt.toISOString().slice(0, 10);
      const endIso = endDt.toISOString().slice(0, 10);
      let vitalsSynced = 0;
      let vitalsWarning: string | null = null;

      try {
        const [crashRes, anrRes] = await Promise.all([
          this.playClient.queryVitalsMetricSet(
            accessToken,
            link.packageName,
            'crashRateMetricSet',
            startIso,
            endIso,
          ),
          this.playClient.queryVitalsMetricSet(
            accessToken,
            link.packageName,
            'anrRateMetricSet',
            startIso,
            endIso,
          ),
        ]);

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
