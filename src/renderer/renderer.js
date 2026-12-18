const api = window.codexQuota;
const $ = (id) => document.getElementById(id);
let settings;
let snapshot;
let currentView = 'compact';
let resizeState = null;
let dockDrag = null
let suppressDockClick = false
let viewTouched = false;

const compactView = $('compact-view');
const dockedView = $('docked-view')
const expandedView = $('expanded-view');
const settingsView = $('settings-view');
const RING_CIRCUMFERENCE = 2 * Math.PI * 18;
const compactAmount = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })

function updateCompactScale() {
  const scale = Math.max(0.75, Math.min(1.75, settings?.compactScale ?? 1))
  compactView.style.setProperty('--compact-scale', scale.toFixed(3))
  const narrowAt = settings?.quotaSource === 'codex' ? 1 : 0.94
  compactView.dataset.narrow = String((settings?.compactWidthFactor ?? 1) < narrowAt)
}

updateCompactScale();

function renderView(view) {
  const wasDocked = currentView === 'docked'
  const keyboardFocus = document.activeElement?.matches(':focus-visible')
  if (wasDocked && view !== 'docked') clearDockDrag()
  currentView = view;
  compactView.classList.toggle('hidden', view !== 'compact');
  dockedView.classList.toggle('hidden', view !== 'docked')
  expandedView.classList.toggle('hidden', view !== 'expanded');
  settingsView.classList.toggle('hidden', view !== 'settings');
  if (keyboardFocus && view === 'docked') dockedView.focus({ preventScroll: true })
  if (keyboardFocus && wasDocked && view === 'compact') $('expand-button').focus({ preventScroll: true })
}

async function showView(view) {
  viewTouched = true
  renderView(view)
  await api.setView(view);
}

function percent(window) { return window?.remainingPercent == null ? '--' : `${window.remainingPercent}%`; }

function resetText(window) {
  if (!window?.resetsAt) return '重置时间未知';
  const seconds = Math.max(0, Math.floor(window.resetsAt - Date.now() / 1000));
  if (!seconds) return '等待额度更新';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours ? `${hours}小时${minutes}分后重置` : `${Math.max(1, minutes)}分后重置`;
}

function setProgress(id, value) {
  const node = $(id);
  const pct = value == null ? null : Math.max(0, Math.min(100, Math.round(value)));
  node.style.width = `${pct ?? 0}%`;
  node.dataset.level = ringLevel(pct);
}

function ringLevel(value) {
  if (value == null) return 'empty';
  const pct = Math.max(0, Math.min(100, Math.round(value)));
  if (pct === 0) return 'empty';
  if (pct >= 51) return 'green';
  if (pct >= 11) return 'yellow';
  return 'red';
}

function renderRing(ringId, valueId, labelId, window) {
  const ring = $(ringId);
  const valueNode = $(valueId);
  const pct = window?.remainingPercent == null ? null : Math.max(0, Math.min(100, Math.round(window.remainingPercent)));
  valueNode.textContent = pct == null ? '--' : `${pct}%`;
  ring.dataset.level = ringLevel(pct);
  ring.style.strokeDasharray = `${RING_CIRCUMFERENCE}`;
  ring.style.strokeDashoffset = `${pct == null || pct === 0 ? RING_CIRCUMFERENCE : RING_CIRCUMFERENCE * (1 - pct / 100)}`;
  const label = window?.label ?? (labelId.includes('secondary') ? '1周' : '5小时')
  $(labelId).textContent = label
  if (labelId.startsWith('compact-')) valueNode.parentElement.setAttribute('aria-label', `${label}额度`)
}

function stateText(state) {
  if (settings?.quotaSource === 'deepseek') return deepSeekText(snapshot?.deepseek);
  if (state === 'connected') return snapshot?.updatedAt ? `${Math.max(0, Math.floor((Date.now() - snapshot.updatedAt) / 60000))} 分钟前更新` : '刚刚更新';
  if (state === 'refreshing') return '正在刷新';
  if (state === 'unauthenticated') return snapshot?.error ?? '请先登录 Codex';
  if (state === 'cli_missing') return '未找到 Codex CLI，请确认已安装并登录';
  return snapshot?.error || (snapshot?.updatedAt ? `连接异常 · ${new Date(snapshot.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '等待连接');
}

function deepSeekText(balance) {
  if (!balance) return '未配置 DeepSeek API Key';
  if (balance.state === 'missing_key') return '请在偏好设置中填写 API Key';
  if (balance.state === 'unavailable') return balance.error || '余额不可用';
  if (balance.state === 'error') return balance.error || '连接异常，保留最近数据';
  return balance.updatedAt ? `${Math.max(0, Math.floor((Date.now() - balance.updatedAt) / 60000))} 分钟前更新` : '刚刚更新';
}

function deepSeekAmount(balance) {
  if (!balance || balance.totalBalance == null) return '¥ --';
  return `¥ ${balance.totalBalance.toFixed(2)}`;
}

function renderDocked(next) {
  const deepseekOnly = settings?.quotaSource === 'deepseek'
  $('docked-codex').classList.toggle('hidden', deepseekOnly)
  $('docked-deepseek').classList.toggle('hidden', !deepseekOnly)

  let details
  let cached
  if (deepseekOnly) {
    const balance = next?.deepseek
    const fullAmount = deepSeekAmount(balance)
    cached = balance?.totalBalance != null && (balance.state === 'error' || balance.state === 'missing_key')
    $('docked-amount').textContent = Math.abs(balance?.totalBalance ?? 0) >= 1000
      ? `¥ ${compactAmount.format(balance.totalBalance)}`
      : fullAmount
    details = `DeepSeek 余额 ${fullAmount} · ${deepSeekText(balance)}`
  } else {
    const quota = [next?.primary, next?.secondary].find(window => window?.windowDurationMins === 300 || window?.label === '5小时')
    cached = quota?.remainingPercent != null && (next?.source === 'cache' || !['connected', 'refreshing'].includes(next?.state))
    renderRing('docked-ring', 'docked-percent', 'docked-label', quota)
    details = !quota && next?.state === 'connected'
      ? '当前账号未返回 Codex 5 小时额度'
      : `Codex 5 小时额度 ${$('docked-percent').textContent} · ${stateText(next?.state)}`
  }

  dockedView.toggleAttribute('data-cached', cached)
  dockedView.setAttribute('aria-label', `${details}${cached ? ' · 上次已知用量' : ''} · 展开迷你条`)
}

function effectiveState(next) {
  const source = settings?.quotaSource ?? 'codex';
  if (source === 'deepseek') {
    return next?.deepseek?.state === 'connected' ? 'connected' : 'error';
  }
  return next?.state;
}

function applyTheme(theme) {
  document.body.classList.toggle('theme-light', theme === 'light');
  document.body.classList.toggle('theme-dark', theme === 'dark');
}

function applyQuotaSource() {
  const source = settings?.quotaSource ?? 'codex';
  compactView.dataset.source = source
  expandedView.dataset.source = source
  const showCodex = source === 'codex' || source === 'both';
  const showDeepSeek = source === 'deepseek' || source === 'both';
  $('compact-codex').classList.toggle('hidden', !showCodex);
  $('compact-provider-separator').classList.toggle('hidden', !(showCodex && showDeepSeek));
  $('compact-deepseek').classList.toggle('hidden', !showDeepSeek);
  $('expanded-codex-content').classList.toggle('hidden', !showCodex);
  $('expanded-deepseek-card').classList.toggle('hidden', !showDeepSeek);
  updateCompactScale()
}

function render(next) {
  snapshot = next;
  const primary = next?.primary;
  const secondary = next?.secondary;
  const deepseek = next?.deepseek;
  const showPrimary = Boolean(primary || !secondary)
  const showSecondary = Boolean(secondary || !primary)
  $('compact-primary-window').classList.toggle('hidden', !showPrimary)
  $('compact-secondary-window').classList.toggle('hidden', !showSecondary)
  $('primary-window').classList.toggle('hidden', !showPrimary)
  $('secondary-window').classList.toggle('hidden', !showSecondary)
  $('quota-divider').classList.toggle('hidden', !showPrimary || !showSecondary)
  renderRing('compact-primary-ring', 'compact-primary-value', 'compact-primary-label', primary);
  renderRing('compact-secondary-ring', 'compact-secondary-value', 'compact-secondary-label', secondary);
  $('primary-label').textContent = primary?.label ?? '5小时';
  $('secondary-label').textContent = secondary?.label ?? '1周';
  $('primary-percent').textContent = percent(primary);
  $('secondary-percent').textContent = percent(secondary);
  setProgress('primary-progress', primary?.remainingPercent);
  setProgress('secondary-progress', secondary?.remainingPercent);
  $('primary-reset').textContent = resetText(primary);
  $('secondary-reset').textContent = resetText(secondary);
  const resets = next?.availableResets
  $('reset-count').textContent = resets == null ? '暂无可用重置' : `${resets} 次可用重置`
  const status = stateText(effectiveState(next))
  $('updated-line').textContent = status
  $('compact-status').title = status
  $('compact-status').dataset.state = effectiveState(next) || 'error';
  $('footer-status').dataset.state = effectiveState(next) || 'error';
  const plan = next?.planType ? next.planType[0].toUpperCase() + next.planType.slice(1) : 'Codex'
  const cached = next?.state !== 'connected' && next?.updatedAt != null
  $('account-line').textContent = `${plan} · ${cached ? '上次已知用量' : '剩余用量'}`
  $('settings-account').textContent = next?.accountEmail ?? '未连接 Codex';
  $('compact-deepseek-balance').textContent = deepSeekAmount(deepseek);
  $('compact-deepseek-balance').title = deepSeekAmount(deepseek)
  $('deepseek-balance').textContent = deepSeekAmount(deepseek);
  $('deepseek-status').textContent = deepSeekText(deepseek);
  renderDocked(next)
  applyQuotaSource();
}

function renderSettings(next) {
  settings = next;
  $('startup-toggle').checked = next.launchAtStartup;
  $('compact-toggle').checked = next.compact;
  $('interval-select').value = String(next.refreshIntervalSec);
  $('theme-select').value = next.theme;
  $('quota-source-select').value = next.quotaSource || 'codex';
  $('deepseek-key-status').textContent = next.deepseekApiKeySet ? '已保存到本机' : '未设置';
  $('pin-toggle').checked = next.pinMode === 'always';
  applyTheme(next.theme);
  render(snapshot)
}

async function save(patch) {
  const next = await api.updateSettings(patch);
  renderSettings(next);
  return next;
}

async function returnToCompact() {
  if (settings?.compact === false) await save({ compact: true });
  await showView('compact');
}

function beginResize(event, mode = 'scale') {
  if (currentView !== 'compact' || event.button !== 0 || resizeState) return
  event.preventDefault();
  resizeState = { mode, pointerId: event.pointerId, target: event.currentTarget, startX: event.screenX, startWidth: window.outerWidth || 360, lastWidth: window.outerWidth || 360, frame: 0, inFlight: false, ending: false }
  // Capture keeps the drag active even when a shrinking edge passes the pointer.
  if (event.isTrusted) event.currentTarget.setPointerCapture(event.pointerId)
  window.addEventListener('pointermove', resizeMove)
  window.addEventListener('pointerup', endResize)
  window.addEventListener('pointercancel', endResize)
  event.currentTarget.addEventListener('lostpointercapture', endResize)
}

function resizeMove(event) {
  if (!resizeState || event.pointerId !== resizeState.pointerId || resizeState.ending) return
  const requestedWidth = resizeState.startWidth + (event.screenX - resizeState.startX);
  resizeState.lastWidth = requestedWidth;
  scheduleResize()
}

function scheduleResize() {
  if (!resizeState || resizeState.frame || resizeState.inFlight) return
  resizeState.frame = requestAnimationFrame(flushResize)
}

async function flushResize() {
  const active = resizeState
  if (!active) return
  active.frame = 0
  active.inFlight = true
  const width = active.lastWidth
  const persist = active.ending
  try {
    const size = await api.resizeCompact(width, persist, active.mode)
    if (currentView === 'compact') {
      settings.compactScale = size.scale
      settings.compactWidthFactor = size.widthFactor
      updateCompactScale()
    }
  } finally {
    active.inFlight = false
    if (resizeState === active) {
      if (persist) resizeState = null
      else if (active.ending || active.lastWidth !== width) scheduleResize()
    }
  }
}

function endResize(event) {
  if (!resizeState || event.pointerId !== resizeState.pointerId || resizeState.ending) return
  window.removeEventListener('pointermove', resizeMove)
  window.removeEventListener('pointerup', endResize)
  window.removeEventListener('pointercancel', endResize)
  resizeState.target.removeEventListener('lostpointercapture', endResize)
  resizeState.ending = true
  if (resizeState.target.hasPointerCapture(resizeState.pointerId)) resizeState.target.releasePointerCapture(resizeState.pointerId)
  scheduleResize()
}

function beginDockDrag(event) {
  if (currentView !== 'docked' || event.button !== 0 || !event.isPrimary || dockDrag) return

  suppressDockClick = false
  dockDrag = {
    id: event.pointerId,
    startX: event.screenX,
    startY: event.screenY,
    windowY: window.screenY,
    targetY: window.screenY,
    sentY: window.screenY,
    frame: 0,
  }
  dockedView.setPointerCapture(event.pointerId)
}

function trackDockDrag(event) {
  const drag = dockDrag
  if (!drag || event.pointerId !== drag.id) return
  const dx = event.screenX - drag.startX
  const dy = event.screenY - drag.startY
  if (!suppressDockClick && Math.hypot(dx, dy) < 5) return

  suppressDockClick = true
  dockedView.setAttribute('data-dragging', '')
  drag.targetY = drag.windowY + dy
  if (!drag.frame) {
    drag.frame = requestAnimationFrame(() => {
      drag.frame = 0
      sendDockPosition(drag)
    })
  }
}

function sendDockPosition(drag) {
  if (drag.targetY === drag.sentY) return
  drag.sentY = drag.targetY
  api.moveDocked(drag.targetY)
}

function clearDockDrag() {
  if (!dockDrag) return
  const { id, frame } = dockDrag
  dockDrag = null
  cancelAnimationFrame(frame)
  dockedView.removeAttribute('data-dragging')
  if (dockedView.hasPointerCapture(id)) dockedView.releasePointerCapture(id)
}

function endDockDrag(event) {
  if (event.pointerId !== dockDrag?.id) return
  if (event.type === 'pointerup') {
    trackDockDrag(event)
    sendDockPosition(dockDrag)
  }
  clearDockDrag()
}

$('expand-button').onclick = () => { void showView('expanded'); };
$('dock-button').onclick = () => { void api.dock() }
dockedView.onclick = (event) => {
  if (event.detail === 0 || !suppressDockClick) void showView('compact')
}
dockedView.addEventListener('pointerdown', beginDockDrag)
dockedView.addEventListener('pointermove', trackDockDrag)
dockedView.addEventListener('pointerup', endDockDrag)
dockedView.addEventListener('pointercancel', endDockDrag)
dockedView.addEventListener('lostpointercapture', endDockDrag)
$('compact-settings-button').onclick = () => { void showView('settings'); }
$('expanded-compact-button').onclick = () => { void returnToCompact(); };
$('minimize-button').onclick = () => api.minimize();
$('close-button').onclick = () => api.hide();
$('settings-close-button').onclick = () => api.hide();
$('settings-minimize-button').onclick = () => api.minimize();
$('settings-compact-button').onclick = () => { void returnToCompact(); };
$('expanded-settings-button').onclick = () => { void showView('settings'); };
$('back-button').onclick = () => { void returnToCompact(); };
$('refresh-button').onclick = async () => {
  const next = await api.refresh();
  // Keep the last provider value if an older main-process build (or a
  // transient race) returns a Codex-only snapshot. The provider event will
  // still replace it with the newest value as soon as it arrives.
  if (next) render({ ...next, deepseek: next.deepseek ?? snapshot?.deepseek ?? null });
};
$('quit-button').onclick = () => api.quit();
$('startup-toggle').onchange = (event) => save({ launchAtStartup: event.target.checked });
$('compact-toggle').onchange = async (event) => {
  const next = await save({ compact: event.target.checked });
  await showView(next.compact ? 'compact' : 'expanded');
};
$('pin-toggle').onchange = (event) => save({ pinMode: event.target.checked ? 'always' : 'off' });
$('interval-select').onchange = (event) => save({ refreshIntervalSec: Number(event.target.value) });
$('theme-select').onchange = (event) => save({ theme: event.target.value });
$('quota-source-select').onchange = (event) => save({ quotaSource: event.target.value });
$('deepseek-save-button').onclick = async () => {
  const key = $('deepseek-key-input').value.trim();
  if (!key) return;
  const saved = await api.setDeepSeekApiKey(key);
  $('deepseek-key-input').value = '';
  $('deepseek-key-status').textContent = saved ? '已保存到本机' : '未设置';
};
$('deepseek-clear-button').onclick = async () => {
  await api.clearDeepSeekApiKey();
  $('deepseek-key-input').value = '';
  $('deepseek-key-status').textContent = '未设置';
};
$('compact-resize-handle').addEventListener('pointerdown', (event) => beginResize(event))
$('compact-width-handle').addEventListener('pointerdown', (event) => beginResize(event, 'horizontal'))

api.onSnapshot(render);
api.onSettings(renderSettings);
api.onViewRequest((view) => {
  viewTouched = true
  renderView(view)
})
Promise.all([api.getSnapshot(), api.getSettings(), api.getDeepSeekKeyStatus()]).then(([initial, initialSettings]) => {
  render(initial);
  renderSettings(initialSettings);
  if (!viewTouched) renderView(initialSettings.compact ? 'compact' : 'expanded')
});
setInterval(() => { if (snapshot) render(snapshot); }, 30_000);
