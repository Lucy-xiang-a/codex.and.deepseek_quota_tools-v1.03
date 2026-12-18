import type { DeepSeekBalance, QuotaSnapshot, QuotaWindow } from '../shared/types';

type RawWindow = {
  usedPercent?: number;
  windowDurationMins?: number | null;
  resetsAt?: number | null;
};

type RawRateLimit = {
  primary?: RawWindow | null;
  secondary?: RawWindow | null;
  limitId?: string | null;
};

export type RateLimitResponse = {
  rateLimits?: RawRateLimit | null;
  rateLimitsByLimitId?: Record<string, RawRateLimit> | null;
  rateLimitResetCredits?: { availableCount?: number } | null;
};

export type AccountResponse = {
  account?: { type?: string; email?: string | null; planType?: string | null } | null;
  requiresOpenaiAuth?: boolean;
};

export type DeepSeekBalanceResponse = {
  is_available?: boolean;
  balance_infos?: Array<{
    currency?: string;
    total_balance?: number | string | null;
    granted_balance?: number | string | null;
    topped_up_balance?: number | string | null;
  }>;
};

export function clampPercent(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, Math.round(100 - value)));
}

export function quotaRingLevel(value: number | null | undefined): 'green' | 'yellow' | 'red' | 'empty' {
  if (value == null) return 'empty';
  const pct = Math.max(0, Math.min(100, Math.round(value)));
  if (pct === 0) return 'empty';
  if (pct >= 51) return 'green';
  if (pct >= 11) return 'yellow';
  return 'red';
}

export function labelForDuration(minutes: number | null | undefined): string {
  if (!minutes || minutes <= 0) return '额度';
  if (minutes === 300) return '5小时';
  if (minutes === 10080) return '1周';
  if (minutes >= 1440 && minutes % 1440 === 0) return `${minutes / 1440}天`;
  if (minutes >= 60 && minutes % 60 === 0) return `${minutes / 60}小时`;
  return `${minutes}分钟`;
}

function toWindow(raw: RawWindow | null | undefined, previous?: QuotaWindow | null): QuotaWindow | null {
  if (!raw) return null;
  const duration = raw.windowDurationMins ?? previous?.windowDurationMins ?? null
  const remaining = clampPercent(raw.usedPercent)
  const used = typeof raw.usedPercent === 'number' && Number.isFinite(raw.usedPercent) ? raw.usedPercent : null
  return {
    label: labelForDuration(duration),
    remainingPercent: remaining ?? previous?.remainingPercent ?? null,
    usedPercent: used === null ? previous?.usedPercent ?? null : Math.max(0, Math.min(100, Math.round(used))),
    windowDurationMins: duration,
    resetsAt: raw.resetsAt ?? previous?.resetsAt ?? null,
  };
}

function codexBucket(response: RateLimitResponse): RawRateLimit | null {
  const legacy = response.rateLimits
  return response.rateLimitsByLimitId?.codex
    ?? (legacy && (!legacy.limitId || legacy.limitId === 'codex') ? legacy : null)
}

export function orderQuotaWindows(first: QuotaWindow | null, second: QuotaWindow | null): Pick<QuotaSnapshot, 'primary' | 'secondary'> {
  if (!first) return { primary: second, secondary: null }
  if (first.windowDurationMins != null && second?.windowDurationMins != null) {
    if (first.windowDurationMins === second.windowDurationMins) return { primary: first, secondary: null }
    if (first.windowDurationMins > second.windowDurationMins) return { primary: second, secondary: first }
  }
  return { primary: first, secondary: second }
}

export function mapRateLimitResponse(
  account: AccountResponse,
  response: RateLimitResponse,
  previous?: QuotaSnapshot,
): QuotaSnapshot {
  const bucket = codexBucket(response)
  const available = response.rateLimitResetCredits?.availableCount;
  return {
    accountEmail: account.account?.email ?? previous?.accountEmail ?? null,
    planType: account.account?.planType ?? previous?.planType ?? null,
    ...orderQuotaWindows(toWindow(bucket?.primary), toWindow(bucket?.secondary)),
    availableResets: typeof available === 'number' ? available : previous?.availableResets ?? null,
    updatedAt: Date.now(),
    source: 'app-server',
    state: 'connected',
    deepseek: previous?.deepseek ?? null,
  };
}

export function mergeRateLimitUpdate(previous: QuotaSnapshot, update: RateLimitResponse): QuotaSnapshot {
  const bucket = codexBucket(update)
  const prior = [previous.primary, previous.secondary]
  // A null window does not clear a rolling update. Without a duration, wait for the full read.
  const incoming = [bucket?.primary, bucket?.secondary].filter(
    (raw): raw is RawWindow => raw?.windowDurationMins != null,
  )
  if (incoming.length === 0) return previous
  const windows = incoming.length === 2 ? [null, null] as (QuotaWindow | null)[] : [...prior]
  for (const [index, raw] of incoming.entries()) {
    const match = prior.findIndex(window => window?.windowDurationMins === raw.windowDurationMins)
    const open = windows.indexOf(null)
    const target = incoming.length === 2 ? index : match >= 0 ? match : open >= 0 ? open : index
    windows[target] = toWindow(raw, match >= 0 ? prior[match] : null)
  }
  return {
    ...previous,
    ...orderQuotaWindows(windows[0], windows[1]),
    availableResets: typeof update.rateLimitResetCredits?.availableCount === 'number'
      ? update.rateLimitResetCredits.availableCount
      : previous.availableResets,
    updatedAt: Date.now(),
    source: 'app-server',
    state: 'connected',
    deepseek: previous.deepseek ?? null,
    error: undefined,
  };
}

export function formatCountdown(resetsAt: number | null, now = Date.now()): string {
  if (!resetsAt) return '重置时间未知';
  const seconds = Math.max(0, Math.floor(resetsAt - now / 1000));
  if (seconds <= 0) return '即将重置';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 0) return `${hours}小时${minutes}分后重置`;
  return `${Math.max(1, minutes)}分后重置`;
}

export function staleSnapshot(previous: QuotaSnapshot | null, state: QuotaSnapshot['state'], error: string): QuotaSnapshot {
  return {
    accountEmail: previous?.accountEmail ?? null,
    planType: previous?.planType ?? null,
    primary: previous?.primary ?? null,
    secondary: previous?.secondary ?? null,
    availableResets: previous?.availableResets ?? null,
    updatedAt: previous?.updatedAt ?? null,
    source: previous ? 'cache' : 'none',
    state,
    deepseek: previous?.deepseek ?? null,
    error,
  };
}

function parseBalanceAmount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function parseDeepSeekBalance(response: DeepSeekBalanceResponse): DeepSeekBalance {
  const info = response.balance_infos?.find((item) => item.currency === 'CNY') ?? response.balance_infos?.[0];
  const isAvailable = response.is_available === true;
  if (!isAvailable) {
    return {
      isAvailable,
      currency: info?.currency ?? 'CNY',
      totalBalance: parseBalanceAmount(info?.total_balance),
      grantedBalance: parseBalanceAmount(info?.granted_balance),
      toppedUpBalance: parseBalanceAmount(info?.topped_up_balance),
      updatedAt: Date.now(),
      state: 'unavailable',
      error: 'DeepSeek 余额暂不可用',
    };
  }
  return {
    isAvailable,
    currency: info?.currency ?? 'CNY',
    totalBalance: parseBalanceAmount(info?.total_balance),
    grantedBalance: parseBalanceAmount(info?.granted_balance),
    toppedUpBalance: parseBalanceAmount(info?.topped_up_balance),
    updatedAt: Date.now(),
    state: 'connected',
  };
}

export function staleDeepSeekBalance(
  previous: DeepSeekBalance | null,
  state: DeepSeekBalance['state'],
  error: string,
): DeepSeekBalance {
  return {
    isAvailable: previous?.isAvailable ?? null,
    currency: previous?.currency ?? 'CNY',
    totalBalance: previous?.totalBalance ?? null,
    grantedBalance: previous?.grantedBalance ?? null,
    toppedUpBalance: previous?.toppedUpBalance ?? null,
    updatedAt: previous?.updatedAt ?? null,
    state,
    error,
  };
}
