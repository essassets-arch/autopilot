export const PERMISSIONS = {
  CORE_GAMES_READ: 'core.games.read',
  CORE_GAMES_MANAGE: 'core.games.manage',
  PUBLISHER_READ: 'publisher.read',
  PUBLISHER_GAMES_READ: 'publisher.games.read',
  PUBLISHER_GAMES_MANAGE: 'publisher.games.manage',
  PUBLISHER_ADMOB_READ: 'publisher.admob.read',
  PUBLISHER_ADMOB_CONNECT: 'publisher.admob.connect',
  PUBLISHER_ADMOB_APPS_CREATE: 'publisher.admob.apps.create',
  PUBLISHER_ADMOB_UNITS_CREATE: 'publisher.admob.units.create',
  PUBLISHER_ADMOB_MEDIATION_MANAGE: 'publisher.admob.mediation.manage',
  PUBLISHER_ADS_POLICY_READ: 'publisher.ads.policy.read',
  PUBLISHER_ADS_POLICY_MANAGE: 'publisher.ads.policy.manage',
  PUBLISHER_ADS_KILL_SWITCH: 'publisher.ads.kill_switch',
  PUBLISHER_REMOTE_CONFIG_READ: 'publisher.remote_config.read',
  PUBLISHER_REMOTE_CONFIG_PUBLISH: 'publisher.remote_config.publish',
  PUBLISHER_ANALYTICS_READ: 'publisher.analytics.read',
  PUBLISHER_ANALYTICS_EXPORT: 'publisher.analytics.export',
  PUBLISHER_PLAY_READ: 'publisher.play.read',
  PUBLISHER_PLAY_REVIEW_REPLY: 'publisher.play.review.reply',
  PUBLISHER_PLAY_RELEASE_MANAGE: 'publisher.play.release.manage',
  PUBLISHER_PLAY_RELEASE_PUBLISH: 'publisher.play.release.publish',
  PUBLISHER_APPROVALS_MANAGE: 'publisher.approvals.manage',
  PUBLISHER_AUDIT_READ: 'publisher.audit.read',
  PUBLISHER_ROLES_MANAGE: 'publisher.roles.manage',
} as const;

export type PermissionKey = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const ALL_PERMISSIONS: ReadonlyArray<{
  key: PermissionKey;
  module: string;
  description: string;
}> = [
  { key: PERMISSIONS.CORE_GAMES_READ, module: 'core', description: 'View registered Platform Core games' },
  { key: PERMISSIONS.CORE_GAMES_MANAGE, module: 'core', description: 'Register and update Platform Core games' },
  { key: PERMISSIONS.PUBLISHER_READ, module: 'overview', description: 'Access Publisher Control Center overview' },
  { key: PERMISSIONS.PUBLISHER_GAMES_READ, module: 'games', description: 'View publisher game profiles and readiness' },
  { key: PERMISSIONS.PUBLISHER_GAMES_MANAGE, module: 'games', description: 'Manage publisher metadata and app mappings' },
  { key: PERMISSIONS.PUBLISHER_ADMOB_READ, module: 'admob', description: 'View AdMob accounts, apps, units, and mediation' },
  { key: PERMISSIONS.PUBLISHER_ADMOB_CONNECT, module: 'admob', description: 'Connect or disconnect Google OAuth accounts' },
  { key: PERMISSIONS.PUBLISHER_ADMOB_APPS_CREATE, module: 'admob', description: 'Create real AdMob apps via Google API' },
  { key: PERMISSIONS.PUBLISHER_ADMOB_UNITS_CREATE, module: 'admob', description: 'Create real AdMob ad units via Google API' },
  { key: PERMISSIONS.PUBLISHER_ADMOB_MEDIATION_MANAGE, module: 'admob', description: 'Manage AdMob mediation groups and mappings' },
  { key: PERMISSIONS.PUBLISHER_ADS_POLICY_READ, module: 'policies', description: 'View global and per-game advertising controls' },
  { key: PERMISSIONS.PUBLISHER_ADS_POLICY_MANAGE, module: 'policies', description: 'Edit global and per-game advertising controls' },
  { key: PERMISSIONS.PUBLISHER_ADS_KILL_SWITCH, module: 'policies', description: 'Activate or deactivate emergency ad kill switches' },
  { key: PERMISSIONS.PUBLISHER_REMOTE_CONFIG_READ, module: 'remote_config', description: 'View remote configuration drafts and versions' },
  { key: PERMISSIONS.PUBLISHER_REMOTE_CONFIG_PUBLISH, module: 'remote_config', description: 'Publish or rollback signed remote configs' },
  { key: PERMISSIONS.PUBLISHER_ANALYTICS_READ, module: 'analytics', description: 'View AdMob revenue and GA4 audience analytics' },
  { key: PERMISSIONS.PUBLISHER_ANALYTICS_EXPORT, module: 'analytics', description: 'Export filtered analytics reports' },
  { key: PERMISSIONS.PUBLISHER_PLAY_READ, module: 'play', description: 'View Google Play apps, vitals, reviews, and purchases' },
  { key: PERMISSIONS.PUBLISHER_PLAY_REVIEW_REPLY, module: 'play', description: 'Reply to Google Play user reviews' },
  { key: PERMISSIONS.PUBLISHER_PLAY_RELEASE_MANAGE, module: 'play', description: 'Prepare Google Play release edits and listings' },
  { key: PERMISSIONS.PUBLISHER_PLAY_RELEASE_PUBLISH, module: 'play', description: 'Commit approved Google Play releases' },
  { key: PERMISSIONS.PUBLISHER_APPROVALS_MANAGE, module: 'admin', description: 'Approve or reject sensitive publisher operations' },
  { key: PERMISSIONS.PUBLISHER_AUDIT_READ, module: 'admin', description: 'Inspect immutable publisher audit logs' },
  { key: PERMISSIONS.PUBLISHER_ROLES_MANAGE, module: 'admin', description: 'Manage publisher RBAC roles and user assignments' },
];

export const SYSTEM_ROLES: ReadonlyArray<{
  key: string;
  name: string;
  description: string;
  permissions: readonly PermissionKey[];
}> = [
  {
    key: 'SUPER_ADMIN',
    name: 'Super Administrator',
    description: 'Full access across Platform Core and Publisher Control Center.',
    permissions: ALL_PERMISSIONS.map((p) => p.key),
  },
  {
    key: 'PUBLISHER_ADMIN',
    name: 'Publisher Administrator',
    description: 'Manages games, Google integrations, policies, and approvals.',
    permissions: ALL_PERMISSIONS.filter((p) => p.key !== PERMISSIONS.PUBLISHER_ROLES_MANAGE).map((p) => p.key),
  },
  {
    key: 'MONETIZATION_MANAGER',
    name: 'Monetization Manager',
    description: 'Manages AdMob inventory, ad policies, and revenue analytics.',
    permissions: [
      PERMISSIONS.CORE_GAMES_READ,
      PERMISSIONS.PUBLISHER_READ,
      PERMISSIONS.PUBLISHER_GAMES_READ,
      PERMISSIONS.PUBLISHER_ADMOB_READ,
      PERMISSIONS.PUBLISHER_ADMOB_UNITS_CREATE,
      PERMISSIONS.PUBLISHER_ADMOB_MEDIATION_MANAGE,
      PERMISSIONS.PUBLISHER_ADS_POLICY_READ,
      PERMISSIONS.PUBLISHER_ADS_POLICY_MANAGE,
      PERMISSIONS.PUBLISHER_REMOTE_CONFIG_READ,
      PERMISSIONS.PUBLISHER_ANALYTICS_READ,
      PERMISSIONS.PUBLISHER_ANALYTICS_EXPORT,
    ],
  },
  {
    key: 'RELEASE_MANAGER',
    name: 'Release Manager',
    description: 'Manages Google Play tracks, reviews, vitals, and remote config drafts.',
    permissions: [
      PERMISSIONS.CORE_GAMES_READ,
      PERMISSIONS.PUBLISHER_READ,
      PERMISSIONS.PUBLISHER_GAMES_READ,
      PERMISSIONS.PUBLISHER_REMOTE_CONFIG_READ,
      PERMISSIONS.PUBLISHER_PLAY_READ,
      PERMISSIONS.PUBLISHER_PLAY_REVIEW_REPLY,
      PERMISSIONS.PUBLISHER_PLAY_RELEASE_MANAGE,
    ],
  },
  {
    key: 'ANALYST',
    name: 'Revenue & Audience Analyst',
    description: 'Read-only access to revenue, AdMob inventory, Play vitals, and exports.',
    permissions: [
      PERMISSIONS.CORE_GAMES_READ,
      PERMISSIONS.PUBLISHER_READ,
      PERMISSIONS.PUBLISHER_GAMES_READ,
      PERMISSIONS.PUBLISHER_ADMOB_READ,
      PERMISSIONS.PUBLISHER_ANALYTICS_READ,
      PERMISSIONS.PUBLISHER_ANALYTICS_EXPORT,
      PERMISSIONS.PUBLISHER_PLAY_READ,
    ],
  },
  {
    key: 'VIEWER',
    name: 'Read-Only Viewer',
    description: 'Read-only visibility across publisher dashboard and game readiness.',
    permissions: [
      PERMISSIONS.CORE_GAMES_READ,
      PERMISSIONS.PUBLISHER_READ,
      PERMISSIONS.PUBLISHER_GAMES_READ,
      PERMISSIONS.PUBLISHER_ADS_POLICY_READ,
      PERMISSIONS.PUBLISHER_REMOTE_CONFIG_READ,
      PERMISSIONS.PUBLISHER_ANALYTICS_READ,
    ],
  },
];
