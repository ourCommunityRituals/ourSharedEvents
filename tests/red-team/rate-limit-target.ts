/**
 * Where RL-002 may send its burst. RED_TEAM_BASE_URL is a repo variable, so a
 * bad value could point the burst at production, and the event id decides whose
 * signup table fills with synthetic rows. Both are pinned here.
 */
export const RL_ALLOWED_HOSTS = ['stg.oursharedevents.com'];
export const RL_ALLOWED_EVENT_IDS = ['evt_forms_phase2'];

/** Returns a reason to refuse, or null when the target is safe to burst. */
export function refuseRateLimitTarget(baseUrl: string, eventId: string): string | null {
  let host: string;
  try {
    host = new URL(baseUrl).hostname;
  } catch {
    return `BASE_URL "${baseUrl}" is not a URL`;
  }
  if (!RL_ALLOWED_HOSTS.includes(host)) {
    return `RL-002 posts real rows and only runs against ${RL_ALLOWED_HOSTS.join(', ')}, not "${host}"`;
  }
  if (!RL_ALLOWED_EVENT_IDS.includes(eventId)) {
    return `RL-002 only posts to a synthetic event (${RL_ALLOWED_EVENT_IDS.join(', ')}), not "${eventId}"`;
  }
  return null;
}
