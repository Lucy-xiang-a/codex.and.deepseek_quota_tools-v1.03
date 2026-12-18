import { describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { formatCountdown, labelForDuration, mapRateLimitResponse, mergeRateLimitUpdate, parseDeepSeekBalance, quotaRingLevel } from '../src/main/data';
import { CodexClient, commandForCliPath } from '../src/main/codex-client';
import { LocalState } from '../src/main/settings';

describe('quota mapping', () => {
  it('maps used percent to remaining percent and labels known windows', () => {
    const snapshot = mapRateLimitResponse({ account: { type: 'chatgpt', email: 'a@b.com', planType: 'plus' } }, {
      rateLimitsByLimitId: { codex: { primary: { usedPercent: 1, windowDurationMins: 300, resetsAt: 2000 }, secondary: { usedPercent: 38, windowDurationMins: 10080, resetsAt: 3000 } } },
      rateLimitResetCredits: { availableCount: 3 },
    });
    expect(snapshot.primary?.remainingPercent).toBe(99);
    expect(snapshot.primary?.label).toBe('5小时');
    expect(snapshot.secondary?.remainingPercent).toBe(62);
    expect(snapshot.secondary?.label).toBe('1周');
    expect(snapshot.availableResets).toBe(3);
  });

  it('merges sparse updates without clearing old fields', () => {
    const previous = mapRateLimitResponse({ account: { type: 'chatgpt', email: null, planType: 'plus' } }, { rateLimits: { primary: { usedPercent: 10, windowDurationMins: 300, resetsAt: 2000 }, secondary: { usedPercent: 20, windowDurationMins: 10080, resetsAt: 3000 } } });
    const next = mergeRateLimitUpdate(previous, { rateLimits: { primary: { usedPercent: 30, windowDurationMins: 300, resetsAt: 4000 } } });
    expect(next.primary?.remainingPercent).toBe(70);
    expect(next.secondary?.remainingPercent).toBe(80);
  });

  it('orders 5 hour and weekly windows by duration, including reversed API slots', () => {
    const weekly = { usedPercent: 100, windowDurationMins: 10080, resetsAt: 8000 }
    const fiveHours = { usedPercent: 12, windowDurationMins: 300, resetsAt: 2000 }
    const snapshot = mapRateLimitResponse({}, {
      rateLimitsByLimitId: { codex: { primary: weekly, secondary: fiveHours } },
    })
    expect(snapshot.primary).toMatchObject({ label: '5小时', remainingPercent: 88, resetsAt: 2000 })
    expect(snapshot.secondary).toMatchObject({ label: '1周', remainingPercent: 0, resetsAt: 8000 })

    const next = mergeRateLimitUpdate(snapshot, {
      rateLimits: { limitId: 'codex', primary: { ...weekly, usedPercent: 90, resetsAt: null }, secondary: null },
    })
    expect(next.primary).toEqual(snapshot.primary)
    expect(next.secondary).toMatchObject({ label: '1周', remainingPercent: 10, resetsAt: 8000 })
  })

  it('ignores unrelated model buckets and retains the actual period for a monthly-only account', () => {
    const monthly = { usedPercent: 30, windowDurationMins: 43200 }
    const modelOnly = { rateLimits: { limitId: 'codex-model', primary: { usedPercent: 100, windowDurationMins: 300 } } }
    const snapshot = mapRateLimitResponse({}, {
      ...modelOnly,
      rateLimitsByLimitId: { codex: { primary: null, secondary: monthly } },
    })
    expect(snapshot.primary).toMatchObject({ label: '30天', remainingPercent: 70 })
    expect(snapshot.secondary).toBeNull()
    expect(mergeRateLimitUpdate(snapshot, modelOnly)).toBe(snapshot)
    expect(mapRateLimitResponse({}, modelOnly).primary).toBeNull()
  })

  it('refreshes a rejected Codex token once and shares the retry across concurrent reads', async () => {
    const account = { account: { type: 'chatgpt', planType: 'plus' } }
    const request = vi.fn()
      .mockResolvedValueOnce(account)
      .mockRejectedValueOnce(new Error('401 Unauthorized: token_expired'))
      .mockResolvedValueOnce(account)
      .mockResolvedValueOnce({ rateLimits: { primary: { usedPercent: 20, windowDurationMins: 300 } } })
    const client = Object.assign(new CodexClient(null), { ensureStarted: async () => {}, request })
    const [first, second] = await Promise.all([client.refresh(), client.refresh()])
    expect(first).toBe(second)
    expect(first.primary?.remainingPercent).toBe(80)
    expect(first.state).toBe('connected')
    expect(request.mock.calls).toEqual([
      ['account/read', { refreshToken: false }],
      ['account/rateLimits/read', { excludeResetCreditDetails: false }],
      ['account/read', { refreshToken: true }],
      ['account/rateLimits/read', { excludeResetCreditDetails: false }],
    ])
  })

  it('marks cached quota as requiring sign-in if the refreshed Codex token is also rejected', async () => {
    const account = { account: { type: 'chatgpt' } }
    const cached = mapRateLimitResponse(account, { rateLimits: { primary: { usedPercent: 20, windowDurationMins: 300 } } })
    const request = vi.fn()
      .mockResolvedValueOnce(account)
      .mockRejectedValueOnce(new Error('401 Unauthorized'))
      .mockResolvedValueOnce(account)
      .mockRejectedValueOnce(new Error('401 Unauthorized'))
    const client = Object.assign(new CodexClient(cached), { ensureStarted: async () => {}, request })
    const result = await client.refresh()
    expect(result).toMatchObject({ source: 'cache', state: 'unauthenticated', error: 'Codex 登录已过期，请重新登录' })
    expect(result.primary).toEqual(cached.primary)
    expect(result.updatedAt).toBe(cached.updatedAt)
    expect(request).toHaveBeenCalledTimes(4)
  })

  it('formats countdowns', () => {
    expect(formatCountdown(1000, 0)).toBe('16分后重置');
    expect(formatCountdown(0, 0)).toBe('重置时间未知');
    expect(labelForDuration(1440)).toBe('1天');
  });

  it('builds Windows commands for executable and shim based CLIs', () => {
    const exists = () => true;
    expect(commandForCliPath('C:\\Tools\\codex.exe', exists)).toEqual({ command: 'C:\\Tools\\codex.exe', args: [] });
    expect(commandForCliPath('C:\\Users\\test\\AppData\\Roaming\\npm\\codex.cmd', exists)).toEqual({ command: 'C:\\Users\\test\\AppData\\Roaming\\npm\\codex.cmd', args: [], shell: true });
    expect(commandForCliPath('C:\\Tools\\codex.ps1', exists)?.command).toBe('powershell.exe');
    expect(commandForCliPath('C:\\missing\\codex.exe', () => false)).toBeNull();
  });

  it('assigns ring colors at every remaining-percent boundary', () => {
    expect(quotaRingLevel(null)).toBe('empty');
    expect(quotaRingLevel(0)).toBe('empty');
    expect(quotaRingLevel(1)).toBe('red');
    expect(quotaRingLevel(10)).toBe('red');
    expect(quotaRingLevel(11)).toBe('yellow');
    expect(quotaRingLevel(50)).toBe('yellow');
    expect(quotaRingLevel(51)).toBe('green');
    expect(quotaRingLevel(100)).toBe('green');
  });

  it('parses DeepSeek CNY balance fields', () => {
    const balance = parseDeepSeekBalance({
      is_available: true,
      balance_infos: [{ currency: 'CNY', total_balance: '12.50', granted_balance: '2', topped_up_balance: 10.5 }],
    });
    expect(balance.state).toBe('connected');
    expect(balance.currency).toBe('CNY');
    expect(balance.totalBalance).toBe(12.5);
    expect(balance.grantedBalance).toBe(2);
    expect(balance.toppedUpBalance).toBe(10.5);
  });

  it('migrates compact scale and old pin settings without retaining follow mode', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'codex-quota-test-'));
    await writeFile(join(directory, 'state.json'), JSON.stringify({ settings: { pinMode: 'follow', compactScale: 2.5 } }), 'utf8');
    const state = new LocalState(directory);
    await state.load();
    expect(state.getSettings().pinMode).toBe('off');
    expect(state.getSettings().compactScale).toBe(1.75);
    expect(state.getSettings().compactWidthFactor).toBe(1)
    await state.updateSettings({ compactScale: 0.8, compactWidthFactor: 0.78 });
    const saved = JSON.parse(await readFile(join(directory, 'state.json'), 'utf8'));
    expect(saved.settings.compactScale).toBe(0.8);
    const restored = new LocalState(directory)
    await restored.load()
    expect(restored.getSettings().compactScale).toBe(0.8)
    expect(restored.getSettings().compactWidthFactor).toBe(0.78)
  });

  it('marks previously saved readings as cached when the app starts', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'codex-quota-test-'))
    const saved = mapRateLimitResponse({}, { rateLimits: { primary: { usedPercent: 16, windowDurationMins: 300 } } })
    const deepseek = parseDeepSeekBalance({
      is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '3.85' }],
    })
    await new LocalState(directory).saveSnapshot({ ...saved, deepseek })
    const restored = new LocalState(directory)
    await restored.load()
    expect(restored.getSnapshot()).toMatchObject({
      source: 'cache', state: 'stale', primary: { remainingPercent: 84 },
      deepseek: { state: 'error', totalBalance: 3.85 },
    })
  })
});
