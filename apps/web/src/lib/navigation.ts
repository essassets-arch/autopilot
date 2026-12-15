import { PERMISSIONS, type PermissionKey } from '@ess/shared';

export interface PublisherNavItem {
  num: string;
  label: string;
  description: string;
  href: string;
  permission?: PermissionKey;
}

export const PUBLISHER_HUB_PAGES: PublisherNavItem[] = [
  {
    num: '01',
    label: 'Dashboard',
    description: 'All games, revenue summary, integrations and alerts.',
    href: '/super-admin/publisher',
    permission: PERMISSIONS.PUBLISHER_READ,
  },
  {
    num: '02',
    label: 'Games',
    description: 'All games and individual game management.',
    href: '/super-admin/publisher/games',
    permission: PERMISSIONS.PUBLISHER_GAMES_READ,
  },
  {
    num: '03',
    label: 'AdMob Studio',
    description: 'Connect Google, create real ad units, mappings and mediation.',
    href: '/super-admin/publisher/admob',
    permission: PERMISSIONS.PUBLISHER_ADMOB_READ,
  },
  {
    num: '04',
    label: 'Ad Controls',
    description: 'Global and individual game advertising controls.',
    href: '/super-admin/publisher/ad-controls',
    permission: PERMISSIONS.PUBLISHER_ADS_POLICY_READ,
  },
  {
    num: '05',
    label: 'Analytics',
    description: 'All revenue, impressions, reach and game performance.',
    href: '/super-admin/publisher/analytics',
    permission: PERMISSIONS.PUBLISHER_ANALYTICS_READ,
  },
  {
    num: '06',
    label: 'Google Play',
    description: 'Apps, releases, reviews, purchases and Android Vitals.',
    href: '/super-admin/publisher/google-play',
    permission: PERMISSIONS.PUBLISHER_PLAY_READ,
  },
];

export const ADMIN_SETTINGS_ITEM = {
  label: 'Settings',
  description: 'Existing ESS administration (Roles, Audit, System Health)',
  href: '/super-admin/settings',
};
