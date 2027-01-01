import { env } from '../../env.js';

/*
 * Zoom, behind a narrow interface.
 *
 * Server-to-server OAuth: the account's own credentials are exchanged for a
 * one-hour bearer token, with no user consent step. Same shape as the Discord
 * module — a config() guard, hand-rolled DTOs, one private rest() helper —
 * plus token caching, which Discord does not need because a bot token never
 * expires.
 *
 * Route handlers never import this directly; services do.
 */

const API = 'https://api.zoom.us/v2';
const TOKEN_URL = 'https://zoom.us/oauth/token';

export function zoomEnabled(): boolean {
  return env.ZOOM_ENABLED;
}

export class ZoomError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ZoomError';
  }
}

function config() {
  const {
    ZOOM_ACCOUNT_ID: accountId,
    ZOOM_CLIENT_ID: clientId,
    ZOOM_CLIENT_SECRET: clientSecret,
  } = env;
  if (!accountId || !clientId || !clientSecret) {
    throw new ZoomError(503, 'not_configured', 'Zoom is not configured.');
  }
  return { accountId, clientId, clientSecret };
}

/* ==================== auth ==================== */

let cached: { token: string; expiresAt: number } | null = null;

/**
 * A bearer token, minted on demand and reused until shortly before it lapses.
 *
 * Zoom's tokens last an hour; the 60-second margin keeps a long reconcile
 * from failing on a token that expired mid-run.
 */
async function token(): Promise<string> {
  const nowMs = Date.now();
  if (cached && cached.expiresAt > nowMs + 60_000) return cached.token;

  const { accountId, clientId, clientSecret } = config();
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const res = await fetch(
    `${TOKEN_URL}?grant_type=account_credentials&account_id=${encodeURIComponent(accountId)}`,
    { method: 'POST', headers: { authorization: `Basic ${basic}` } },
  );
  if (!res.ok) {
    throw new ZoomError(res.status, 'token_failed', `Zoom refused the credentials: ${await res.text()}`);
  }
  const body = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!body.access_token) throw new ZoomError(502, 'token_failed', 'Zoom returned no access token.');

  cached = {
    token: body.access_token,
    expiresAt: nowMs + (body.expires_in ?? 3600) * 1000,
  };
  return cached.token;
}

/* ==================== REST ==================== */

async function rest(
  method: string,
  path: string,
  body?: Record<string, unknown>,
  retriesLeft = 1,
): Promise<{ status: number; json: unknown }> {
  const bearer = await token();
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  // Zoom rate-limits per endpoint category and answers 429 with Retry-After.
  if (res.status === 429 && retriesLeft > 0) {
    const wait = Number(res.headers.get('retry-after') ?? 1);
    await new Promise((r) => setTimeout(r, Math.max(1, wait) * 1000));
    return rest(method, path, body, retriesLeft - 1);
  }

  const json = res.status === 204 ? null : await res.json().catch(() => null);
  if (res.status >= 400) {
    const detail =
      json && typeof json === 'object' && 'message' in json
        ? String((json as { message: unknown }).message)
        : res.statusText;
    throw new ZoomError(res.status, 'zoom_error', `${method} ${path}: ${detail}`);
  }
  return { status: res.status, json };
}

/* ==================== users ==================== */

export type ZoomUser = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  /** 1 = Basic (no licence), 2 = Licensed, 3 = On-prem. */
  type: number;
  status: string;
  createdAt: string | null;
  lastLoginAt: string | null;
};

/** Every user on the account, following pagination to the end. */
export async function listUsers(status: 'active' | 'inactive' | 'pending' = 'active'): Promise<ZoomUser[]> {
  const out: ZoomUser[] = [];
  let pageToken = '';

  do {
    const qs = new URLSearchParams({ status, page_size: '300' });
    if (pageToken) qs.set('next_page_token', pageToken);
    const { json } = await rest('GET', `/users?${qs.toString()}`);
    const body = json as {
      users?: {
        id: string;
        email: string;
        first_name?: string;
        last_name?: string;
        type: number;
        status: string;
        created_at?: string;
        last_login_time?: string;
      }[];
      next_page_token?: string;
    };
    for (const u of body.users ?? []) {
      out.push({
        id: u.id,
        email: u.email,
        firstName: u.first_name ?? '',
        lastName: u.last_name ?? '',
        type: u.type,
        status: u.status,
        createdAt: u.created_at ?? null,
        lastLoginAt: u.last_login_time ?? null,
      });
    }
    pageToken = body.next_page_token ?? '';
  } while (pageToken);

  return out;
}

/**
 * How many cloud recordings a user owns, across the window Zoom will report.
 *
 * Deleting a user takes their recordings with them, so nothing should be
 * removed before this has been asked — especially for a program whose
 * sessions involve minors.
 */
export async function countRecordings(
  userId: string,
  from: string,
  to: string,
): Promise<number | null> {
  try {
    const qs = new URLSearchParams({ from, to, page_size: '300' });
    const { json } = await rest('GET', `/users/${encodeURIComponent(userId)}/recordings?${qs.toString()}`);
    const body = json as { total_records?: number };
    return body.total_records ?? 0;
  } catch (err) {
    /*
     * NULL means "we could not find out", never "there are none".
     *
     * This originally returned 0 on any 4xx, and with the recording scope
     * missing every call 400'd — so an audit of 196 accounts reported that
     * not one of them had a recording. An unverified assumption dressed as a
     * measurement is worse than no measurement, because someone acts on it.
     */
    if (err instanceof ZoomError && err.status === 404) return 0;
    if (err instanceof ZoomError && err.status >= 400) return null;
    throw err;
  }
}

/**
 * Remove a user from the account.
 *
 * `disassociate` detaches them, leaving them a free personal account and
 * their own data. `delete` is permanent. Disassociation is the right default
 * for people who merely no longer belong here.
 */
export async function removeUser(
  userId: string,
  action: 'disassociate' | 'delete',
): Promise<void> {
  await rest('DELETE', `/users/${encodeURIComponent(userId)}?action=${action}`);
}

/* ==================== meetings ==================== */

/** A user on the account, by email. Null when there is no such user. */
export async function getUserByEmail(email: string): Promise<ZoomUser | null> {
  try {
    const { json } = await rest('GET', `/users/${encodeURIComponent(email)}`);
    const u = json as {
      id: string;
      email?: string;
      first_name?: string;
      last_name?: string;
      type: number;
      status: string;
      created_at?: string;
      last_login_time?: string;
    };
    return {
      id: u.id,
      // Zoom omits the email of a user who has not accepted the invitation.
      email: u.email ?? email,
      firstName: u.first_name ?? '',
      lastName: u.last_name ?? '',
      type: u.type,
      status: u.status,
      createdAt: u.created_at ?? null,
      lastLoginAt: u.last_login_time ?? null,
    };
  } catch (err) {
    if (err instanceof ZoomError && (err.status === 404 || err.status === 400)) return null;
    throw err;
  }
}

export type ZoomOccurrence = {
  /** Zoom's id for one date of a recurring meeting: its start in epoch ms. */
  occurrenceId: string;
  /** Unix seconds. */
  startsAt: number;
  status: string;
};

export type ZoomMeetingInfo = {
  id: string;
  joinUrl: string;
  hostId: string;
  occurrences: ZoomOccurrence[];
};

/**
 * A weekly recurring meeting with a fixed time, requiring registration.
 *
 * `start` is wall-clock in `timeZone` ('2027-01-03T12:00:00'), so Zoom keeps
 * 12:00 New York across a DST change, matching how sections are stored.
 */
export type CreateMeetingInput = {
  hostUserId: string;
  topic: string;
  start: string;
  timeZone: string;
  durationMinutes: number;
  /** Zoom weekday: 1 = Sunday ... 7 = Saturday. */
  zoomWeekday: number;
  /** Occurrences, counted weekly from `start`. */
  count: number;
  alternativeHosts: string[];
  waitingRoom: boolean;
};

function meetingInfo(json: unknown): ZoomMeetingInfo {
  const m = json as {
    id: number | string;
    join_url?: string;
    host_id?: string;
    occurrences?: { occurrence_id: string; start_time: string; status?: string }[];
  };
  return {
    id: String(m.id),
    joinUrl: m.join_url ?? '',
    hostId: m.host_id ?? '',
    occurrences: (m.occurrences ?? []).map((o) => ({
      occurrenceId: String(o.occurrence_id),
      startsAt: Math.floor(Date.parse(o.start_time) / 1000),
      status: o.status ?? 'available',
    })),
  };
}

export async function createMeeting(input: CreateMeetingInput): Promise<ZoomMeetingInfo> {
  const { json } = await rest('POST', `/users/${encodeURIComponent(input.hostUserId)}/meetings`, {
    topic: input.topic,
    type: 8, // recurring, fixed time
    start_time: input.start,
    timezone: input.timeZone,
    duration: input.durationMinutes,
    recurrence: {
      type: 2, // weekly
      repeat_interval: 1,
      weekly_days: String(input.zoomWeekday),
      end_times: input.count,
    },
    settings: {
      // Registration required; registrants are added by the portal and
      // approved by it. Manual approval means a stranger who finds the
      // registration page is left pending rather than let in.
      approval_type: 1,
      registration_type: 1, // register once, attend every occurrence
      registrants_email_notification: false,
      registrants_confirmation_email: false,
      close_registration: false,
      waiting_room: input.waitingRoom,
      join_before_host: false,
      mute_upon_entry: true,
      auto_recording: 'none',
      host_video: true,
      participant_video: true,
      allow_multiple_devices: false,
      show_share_button: false,
      ...(input.alternativeHosts.length > 0
        ? {
            alternative_hosts: input.alternativeHosts.join(';'),
            alternative_hosts_email_notification: false,
          }
        : {}),
    },
  });
  return meetingInfo(json);
}

/** The meeting with every occurrence Zoom still holds. Null if it is gone. */
export async function getMeeting(meetingId: string): Promise<ZoomMeetingInfo | null> {
  try {
    const { json } = await rest('GET', `/meetings/${encodeURIComponent(meetingId)}`);
    return meetingInfo(json);
  } catch (err) {
    if (err instanceof ZoomError && err.status === 404) return null;
    throw err;
  }
}

/** Remove one date from a recurring meeting. Already gone is fine. */
export async function deleteOccurrence(meetingId: string, occurrenceId: string): Promise<void> {
  try {
    await rest(
      'DELETE',
      `/meetings/${encodeURIComponent(meetingId)}?occurrence_id=${encodeURIComponent(occurrenceId)}&schedule_for_reminder=false`,
    );
  } catch (err) {
    if (err instanceof ZoomError && err.status === 404) return;
    throw err;
  }
}

/** Register someone for every occurrence; returns their personal link. */
export async function addRegistrant(
  meetingId: string,
  person: { email: string; firstName: string; lastName: string },
): Promise<{ registrantId: string; joinUrl: string }> {
  const { json } = await rest('POST', `/meetings/${encodeURIComponent(meetingId)}/registrants`, {
    email: person.email,
    first_name: person.firstName.slice(0, 64) || 'Student',
    last_name: person.lastName.slice(0, 64),
    auto_approve: true,
  });
  const r = json as { registrant_id?: string; id?: string | number; join_url?: string };
  const registrantId = r.registrant_id ?? (r.id !== undefined ? String(r.id) : '');
  if (!registrantId || !r.join_url) {
    throw new ZoomError(502, 'no_registrant', 'Zoom registered someone but returned no link.');
  }
  return { registrantId, joinUrl: r.join_url };
}

/**
 * Approve registrants on a manual-approval meeting. Registrants the portal
 * adds are approved at once; this exists for ones that came back pending.
 */
export async function approveRegistrants(
  meetingId: string,
  registrants: { id: string; email: string }[],
): Promise<void> {
  if (registrants.length === 0) return;
  await rest('PUT', `/meetings/${encodeURIComponent(meetingId)}/registrants/status`, {
    action: 'approve',
    registrants: registrants.map((r) => ({ id: r.id, email: r.email })),
  });
}

/* ==================== attendance ==================== */

/**
 * A meeting UUID in a path. Zoom requires a UUID that starts with '/' or
 * contains '//' to be encoded twice; others once.
 */
function uuidPath(uuid: string): string {
  const once = encodeURIComponent(uuid);
  return uuid.startsWith('/') || uuid.includes('//') ? encodeURIComponent(once) : once;
}

export type PastInstance = {
  uuid: string;
  /** Unix seconds: when the host actually started it. */
  startedAt: number;
};

/** Each time a recurring meeting was actually held. Empty if never. */
export async function listPastInstances(meetingId: string): Promise<PastInstance[]> {
  try {
    const { json } = await rest('GET', `/past_meetings/${encodeURIComponent(meetingId)}/instances`);
    const body = json as { meetings?: { uuid: string; start_time: string }[] };
    return (body.meetings ?? []).map((m) => ({
      uuid: m.uuid,
      startedAt: Math.floor(Date.parse(m.start_time) / 1000),
    }));
  } catch (err) {
    if (err instanceof ZoomError && err.status === 404) return [];
    throw err;
  }
}

/** One stretch of one person in a held meeting. A rejoin is a new stretch. */
export type ParticipantSegment = {
  name: string;
  email: string | null;
  registrantId: string | null;
  /** Unix seconds. */
  joinedAt: number;
  leftAt: number;
  seconds: number;
};

/** Who was in one held meeting, from Zoom's participant report. */
export async function listParticipants(uuid: string): Promise<ParticipantSegment[]> {
  const out: ParticipantSegment[] = [];
  let pageToken = '';
  do {
    const q = `page_size=300&include_fields=registrant_id${pageToken ? `&next_page_token=${encodeURIComponent(pageToken)}` : ''}`;
    const { json } = await rest('GET', `/report/meetings/${uuidPath(uuid)}/participants?${q}`);
    const body = json as {
      next_page_token?: string;
      participants?: {
        name?: string;
        user_email?: string;
        registrant_id?: string;
        join_time?: string;
        leave_time?: string;
        duration?: number;
      }[];
    };
    for (const p of body.participants ?? []) {
      const joinedAt = p.join_time ? Math.floor(Date.parse(p.join_time) / 1000) : 0;
      const leftAt = p.leave_time ? Math.floor(Date.parse(p.leave_time) / 1000) : joinedAt;
      out.push({
        name: p.name ?? '',
        email: p.user_email ? p.user_email.toLowerCase() : null,
        registrantId: p.registrant_id || null,
        joinedAt,
        leftAt,
        seconds: p.duration ?? Math.max(0, leftAt - joinedAt),
      });
    }
    pageToken = body.next_page_token ?? '';
  } while (pageToken);
  return out;
}
