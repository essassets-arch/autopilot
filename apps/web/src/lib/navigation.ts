import { PERMISSIONS, type PermissionKey } from '@ess/shared';

export type NavIconKey =
  | 'dashboard'
  | 'games'
  | 'live_ops'
  | 'admob'
  | 'unity_ads'
  | 'ad_controls'
  | 'analytics'
  | 'players'
  | 'safety'
  | 'google_play'
  | 'settings';

export interface PublisherNavItem {
  icon: NavIconKey;
  label: string;
  href: string;
  permission?: PermissionKey;
}

export interface PublisherNavZone {
  id: string;
  label: string;
  items: PublisherNavItem[];
}

export const PUBLISHER_NAV_ZONES: PublisherNavZone[] = [
  {
    id: 'core',
    label: 'Overview & Games',
    items: [
      {
        icon: 'dashboard',
        label: 'Dashboard',
        href: '/super-admin/publisher',
        permission: PERMISSIONS.PUBLISHER_READ,
      },
      {
        icon: 'games',
        label: 'All Games',
        href: '/super-admin/publisher/games',
        permission: PERMISSIONS.PUBLISHER_GAMES_READ,
      },
      {
        icon: 'live_ops',
        label: 'Live Tables & Pods',
        href: '/super-admin/publisher/live-ops/tables',
        permission: PERMISSIONS.PUBLISHER_LIVEOPS_READ,
      },
    ],
  },
  {
    id: 'monetization',
    label: 'Monetization',
    items: [
      {
        icon: 'admob',
        label: 'AdMob Studio',
        href: '/super-admin/publisher/admob',
        permission: PERMISSIONS.PUBLISHER_ADMOB_READ,
      },
      {
        icon: 'unity_ads',
        label: 'Unity Ads Studio',
        href: '/super-admin/publisher/unity-ads',
        permission: PERMISSIONS.PUBLISHER_UNITY_ADS_READ,
      },
      {
        icon: 'ad_controls',
        label: 'Ad Controls',
        href: '/super-admin/publisher/ad-controls',
        permission: PERMISSIONS.PUBLISHER_ADS_POLICY_READ,
      },
      {
        icon: 'analytics',
        label: 'Revenue & Analytics',
        href: '/super-admin/publisher/analytics',
        permission: PERMISSIONS.PUBLISHER_ANALYTICS_READ,
      },
    ],
  },
  {
    id: 'operations',
    label: 'Players & Store',
    items: [
      {
        icon: 'players',
        label: 'Players & Wallet',
        href: '/super-admin/publisher/players',
        permission: PERMISSIONS.PUBLISHER_PLAYERS_READ,
      },
      {
        icon: 'safety',
        label: 'Safety & Moderation',
        href: '/super-admin/publisher/safety',
        permission: PERMISSIONS.PUBLISHER_SAFETY_READ,
      },
      {
        icon: 'google_play',
        label: 'Google Play & Releases',
        href: '/super-admin/publisher/google-play',
        permission: PERMISSIONS.PUBLISHER_PLAY_READ,
      },
    ],
  },
];

export const PUBLISHER_HUB_PAGES: PublisherNavItem[] = PUBLISHER_NAV_ZONES.flatMap(
  (zone) => zone.items,
);

export const ADMIN_SETTINGS_ITEM = {
  label: 'Settings & Audit',
  href: '/super-admin/settings',
};
