/**
 * demo-registry.ts — canonical demo link registry (OSE-610).
 *
 * The single source of truth for every published demo URL. All outward material
 * (RIPH follow-up, church one-pager, README, memos) references these paths, and
 * the CI gate (OSE-609) checks these same paths — one list by construction,
 * never two. Slug permanence (Invariant #18 spirit): once published, a demo
 * path never changes. The demo front door renders its trio from this registry,
 * so the published UI and the registry can never drift.
 */

export const DEMO_REGISTRY_VERSION = '1.1.0';

export interface DemoLink {
  /** Stable key — never reused for a different destination. */
  key: string;
  /** Canonical path (slug-permanent). */
  path: string;
  title: string;
  description: string;
  /** Present on the three tier sites; absent on the index. */
  tier?: 'free' | 'mid' | 'premium';
}

export const DEMO_LINKS: readonly DemoLink[] = [
  {
    key: 'demo-index',
    path: '/demo',
    title: 'Demo front door',
    description: 'The three sites + the four-flow script — the demo giving itself.',
  },
  {
    key: 'demo-free',
    path: '/demo/free',
    title: 'Free · Local',
    description: 'Smoke test — scans + your own logo displays.',
    tier: 'free',
  },
  {
    key: 'demo-mid',
    path: '/demo/mid',
    title: 'Mid',
    description: 'The map + utilization — placement, timing, campaigns.',
    tier: 'mid',
  },
  {
    key: 'demo-premium',
    path: '/demo/premium',
    title: 'Premium · Enterprise',
    description: 'Reach furthest + top governance share (floored, never exclusionary).',
    tier: 'premium',
  },
  {
    key: 'demo-bocce',
    path: '/demo/bocce',
    title: 'All of Us Bocce Co.: our pull',
    description: 'A practice parent company: every venture adds up on one page.',
  },
  {
    key: 'demo-bocce-club',
    path: '/demo/bocce/club',
    title: 'All of Us Bocce Club',
    description: 'A practice clubhouse: scans by court.',
  },
  {
    key: 'demo-bocce-semipro',
    path: '/demo/bocce/semipro',
    title: 'All of Us Semi-Pro League',
    description: 'A practice semi-pro league: scans by match night.',
  },
  {
    key: 'demo-bocce-league',
    path: '/demo/bocce/league',
    title: 'All of Us Bocce League',
    description: 'Practice bar leagues: scans by league night.',
  },
  {
    key: 'demo-bocce-network',
    path: '/demo/bocce/network',
    title: 'All of Us Bocce Network',
    description: 'A practice broadcast network: stream link clicks.',
  },
  {
    key: 'demo-hosts',
    path: '/demo/hosts',
    title: 'Who hosts, and where',
    description: 'One page for each kind of place and host, with stand-in data.',
  },
  {
    key: 'demo-hosts-backyard',
    path: '/demo/hosts/backyard',
    title: 'A backyard night',
    description: 'A host-type demo page: what it looks like and what the host gets.',
  },
  {
    key: 'demo-hosts-park',
    path: '/demo/hosts/park',
    title: 'A park gathering',
    description: 'A host-type demo page: what it looks like and what the host gets.',
  },
  {
    key: 'demo-hosts-bar',
    path: '/demo/hosts/bar',
    title: 'A bar night',
    description: 'A host-type demo page: what it looks like and what the host gets.',
  },
  {
    key: 'demo-hosts-community-centre',
    path: '/demo/hosts/community-centre',
    title: 'A community centre',
    description: 'A host-type demo page: what it looks like and what the host gets.',
  },
  {
    key: 'demo-hosts-worship',
    path: '/demo/hosts/worship',
    title: 'A place of worship',
    description: 'A host-type demo page: what it looks like and what the host gets.',
  },
  {
    key: 'demo-hosts-business',
    path: '/demo/hosts/business',
    title: 'A private business',
    description: 'A host-type demo page: what it looks like and what the host gets.',
  },
  {
    key: 'demo-hosts-partnership',
    path: '/demo/hosts/partnership',
    title: 'A public and private partnership',
    description: 'A host-type demo page: what it looks like and what the host gets.',
  },
  {
    key: 'demo-hosts-fair',
    path: '/demo/hosts/fair',
    title: 'A fair or market',
    description: 'A host-type demo page: what it looks like and what the host gets.',
  },
  {
    key: 'demo-hosts-boosters',
    path: '/demo/hosts/boosters',
    title: 'A boosters group',
    description: 'A host-type demo page: what it looks like and what the host gets.',
  },
  {
    key: 'demo-hosts-all-gender',
    path: '/demo/hosts/all-gender',
    title: 'An all-gender event',
    description: 'A host-type demo page: what it looks like and what the host gets.',
  },
  {
    key: 'demo-hosts-social',
    path: '/demo/hosts/social',
    title: 'Social eventing',
    description: 'A host-type demo page: what it looks like and what the host gets.',
  },
] as const;

/** Every canonical demo path — the list the CI gate checks and the docs cite. */
export function demoPaths(): string[] {
  return DEMO_LINKS.map((l) => l.path);
}

/** A registry link known to be one of the three tier sites (tier is present). */
export type DemoTierLink = DemoLink & { tier: NonNullable<DemoLink['tier']> };

/** The three tier sites (index excluded). */
export function demoTierLinks(): DemoTierLink[] {
  return DEMO_LINKS.filter((l): l is DemoTierLink => Boolean(l.tier));
}

export function demoLinkByKey(key: string): DemoLink | undefined {
  return DEMO_LINKS.find((l) => l.key === key);
}
