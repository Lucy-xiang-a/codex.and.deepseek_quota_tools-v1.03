import { app, BrowserWindow, Menu, Tray, nativeImage, ipcMain, powerMonitor, screen, shell } from 'electron';
import { join } from 'node:path';
import { LocalState } from './main/settings';
import { CodexClient } from './main/codex-client';
import { DeepSeekClient } from './main/deepseek-client';
import {
  compactDockEdge, compactSize, compactSizeForWidth, compactSizeForHorizontalWidth, dockPositionFromBounds,
  edgeWindowBounds, fitWindowBounds, restoreDockPosition, startupBounds, viewSize,
} from './main/window-layout'
import type { DockEdge, DockPosition } from './main/window-layout'
import type { PinMode, QuotaSnapshot, ViewMode, WidgetSettings } from './shared/types';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let viewMode: ViewMode = 'compact';
let lastDockPosition: DockPosition | null = null
let settings: WidgetSettings;
let state: LocalState;
let client: CodexClient;
let deepSeekClient: DeepSeekClient;
let latestSnapshot: QuotaSnapshot | null = null;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

if (gotLock) {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
  app.whenReady().then(async () => {
    app.setAppUserModelId('com.local.codexquotawidget')
    state = new LocalState(app.getPath('userData'));
    await state.load();
    settings = state.getSettings();
    viewMode = settings.compact ? 'compact' : 'expanded';
    latestSnapshot = state.getSnapshot();
    createWindow();
    createTray();
    applyStartupSetting();
    client = new CodexClient(latestSnapshot, settings.refreshIntervalSec * 1000);
    deepSeekClient = new DeepSeekClient(state.getDeepSeekApiKey(), latestSnapshot?.deepseek ?? null, settings.refreshIntervalSec * 1000);
    client.on('snapshot', (snapshot) => publishSnapshot(snapshot));
    deepSeekClient.on('balance', (balance) => publishSnapshot({ ...(latestSnapshot ?? client.getSnapshot()), deepseek: balance }));
    await Promise.all([client.start(), deepSeekClient.start()]);
    publishSnapshot(client.getSnapshot());
  });
  app.on('before-quit', () => { isQuitting = true; client?.stop(); deepSeekClient?.stop(); });
}

function createWindow(): void {
  const size = viewSize(viewMode, settings.quotaSource, settings.compactScale, settings.compactWidthFactor)
  const window = new BrowserWindow({
    ...startupBounds(size, screen.getPrimaryDisplay().workArea),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    roundedCorners: false,
    resizable: false,
    icon: iconPath(),
    show: false,
    skipTaskbar: false,
    webPreferences: { preload: join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  mainWindow = window
  window.setMenuBarVisibility(false);
  window.webContents.on('did-finish-load', () => window.webContents.send('view:request', viewMode))
  window.loadFile(join(__dirname, 'renderer', 'index.html'));
  window.once('ready-to-show', () => { applyWindowSize(); window.show(); });
  window.on('close', (event) => {
    if (isQuitting) return
    event.preventDefault()
    hideOrReturnToDock(window)
  })
  window.webContents.setWindowOpenHandler(({ url }) => { void shell.openExternal(url); return { action: 'deny' }; });

  let recoveryQueued = false
  const recoverDockedWindow = () => {
    if (viewMode !== 'docked' || isQuitting || recoveryQueued) return
    recoveryQueued = true
    // Wait for Windows to complete its hide or minimize before restoring.
    setImmediate(() => {
      recoveryQueued = false
      keepDockedVisible(window, true)
    })
  }
  window.on('hide', recoverDockedWindow)
  window.on('minimize', recoverDockedWindow)
  window.on('restore', recoverDockedWindow)
  window.on('blur', recoverDockedWindow)
  window.on('always-on-top-changed', (_event, onTop) => { if (!onTop) recoverDockedWindow() })
  powerMonitor.on('resume', recoverDockedWindow)
  // The shell can change window state without first emitting a window event.
  const visibilityCheck = setInterval(() => keepDockedVisible(window), 2_000).unref()

  let manualCompactMove = false
  // will-move only fires for manual moves. On Windows, moved marks the end.
  window.on('will-move', () => { manualCompactMove = viewMode === 'compact' })
  window.on('moved', () => {
    if (!manualCompactMove) return
    manualCompactMove = false
    if (viewMode !== 'compact' || !window.isVisible() || window.isMinimized()) return

    const bounds = window.getBounds()
    const display = screen.getDisplayMatching(bounds)
    const edge = compactDockEdge(bounds, display.workArea)
    if (!edge) return

    showDocked(window, dockPositionFromBounds(bounds, viewSize('docked', settings.quotaSource), display, edge))
  })

  const repositionDocked = () => {
    if (viewMode === 'docked') applyWindowSize()
  }
  screen.on('display-metrics-changed', repositionDocked)
  screen.on('display-removed', repositionDocked)
  window.once('closed', () => {
    clearInterval(visibilityCheck)
    powerMonitor.removeListener('resume', recoverDockedWindow)
    screen.removeListener('display-metrics-changed', repositionDocked)
    screen.removeListener('display-removed', repositionDocked)
  })
}

function createTray(): void {
  const trayPath = app.isPackaged ? join(process.resourcesPath, 'tray.png') : join(app.getAppPath(), 'assets', 'tray.png');
  const trayIcon = nativeImage.createFromPath(trayPath);
  const trayHiDpiPath = app.isPackaged ? join(process.resourcesPath, 'tray@2x.png') : join(app.getAppPath(), 'assets', 'tray@2x.png');
  const trayHiDpi = nativeImage.createFromPath(trayHiDpiPath);
  if (!trayHiDpi.isEmpty()) trayIcon.addRepresentation({ scaleFactor: 2, buffer: trayHiDpi.toPNG() });
  tray = new Tray(trayIcon);
  tray.setToolTip('Codex 额度');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '显示额度', click: () => { mainWindow?.show(); mainWindow?.focus(); } },
    { label: '刷新额度', click: () => void client?.refresh() },
    { label: '偏好设置', click: () => {
      if (!mainWindow) return
      if (mainWindow.isMinimized()) mainWindow.restore()
      changeView('settings')
      mainWindow.webContents.send('view:request', 'settings')
      mainWindow.show()
      mainWindow.focus()
    } },
    { type: 'separator' },
    { label: '退出组件', click: () => app.quit() },
  ]));
  tray.on('click', () => {
    if (!mainWindow) return;
    if (viewMode === 'docked') { keepDockedVisible(mainWindow, true); return }
    if (mainWindow.isMinimized()) { mainWindow.restore(); mainWindow.show(); mainWindow.focus(); return; }
    if (mainWindow.isVisible()) hideOrReturnToDock(mainWindow)
    else { mainWindow.show(); mainWindow.focus(); }
  });
}

function iconPath(): string {
  return app.isPackaged ? join(process.resourcesPath, 'icon-white.png') : join(app.getAppPath(), 'assets', 'codex.png')
}

function publishSnapshot(snapshot: QuotaSnapshot): void {
  // The Codex client keeps the last snapshot it received from app-server. It
  // does not know about a newer DeepSeek response, so prefer the provider
  // client's current balance when combining the two streams. Otherwise the
  // next Codex poll can accidentally put an older (or empty) DeepSeek value
  // back into the published snapshot.
  latestSnapshot = {
    ...snapshot,
    deepseek: deepSeekClient?.getBalance() ?? snapshot.deepseek ?? latestSnapshot?.deepseek ?? null,
  };
  void state?.saveSnapshot(latestSnapshot);
  mainWindow?.webContents.send('quota:update', latestSnapshot);
}

function applyStartupSetting(): void {
  app.setLoginItemSettings({ openAtLogin: settings.launchAtStartup, args: ['--autostart'] });
}

function changeView(view: Exclude<ViewMode, 'docked'>): void {
  const previousEdge = viewMode === 'docked' ? lastDockPosition?.edge : undefined
  viewMode = view
  applyWindowSize(previousEdge)
}

function showDocked(window: BrowserWindow, position: DockPosition): void {
  lastDockPosition = position
  viewMode = 'docked'
  applyWindowSize()
  keepDockedVisible(window, true)
  window.webContents.send('view:request', viewMode)
}

function keepDockedVisible(window: BrowserWindow, raise = false): void {
  if (isQuitting || viewMode !== 'docked' || window.isDestroyed()) return

  const wasHidden = !window.isVisible() || window.isMinimized()
  if (!window.isAlwaysOnTop()) window.setAlwaysOnTop(true, 'screen-saver')
  if (wasHidden) window.showInactive()
  if (window.isMinimized()) window.restore()
  if (lastDockPosition && (wasHidden || raise)) {
    const bounds = window.getBounds()
    const next = dockedBounds(lastDockPosition, window)
    if (Math.abs(bounds.x - next.x) > 1 || Math.abs(bounds.y - next.y) > 1
      || Math.abs(bounds.width - next.width) > 1 || Math.abs(bounds.height - next.height) > 1) {
      window.setBounds(next, false)
    }
  }
  if (raise) window.moveTop()
}

function hideOrReturnToDock(window: BrowserWindow): void {
  if (viewMode === 'docked') keepDockedVisible(window, true)
  else if (lastDockPosition) showDocked(window, lastDockPosition)
  else window.hide()
}

function dockedBounds(position: DockPosition, window: BrowserWindow) {
  const size = viewSize('docked', settings.quotaSource)
  const currentDisplay = screen.getDisplayMatching(window.getBounds())
  const restored = restoreDockPosition(position, size, screen.getAllDisplays(), currentDisplay)
  lastDockPosition = restored.position
  return restored.bounds
}

function applyWindowSize(edge?: DockEdge): void {
  if (!mainWindow) return;
  const docked = viewMode === 'docked'
  mainWindow.setSkipTaskbar(docked)
  mainWindow.setMinimizable(!docked)
  mainWindow.setResizable(false)
  const nextSize = viewSize(viewMode, settings.quotaSource, settings.compactScale, settings.compactWidthFactor)
  const bounds = mainWindow.getBounds();
  const area = screen.getDisplayMatching(bounds).workArea
  let nextBounds
  if (viewMode === 'docked' && lastDockPosition) nextBounds = dockedBounds(lastDockPosition, mainWindow)
  else if (edge) nextBounds = edgeWindowBounds(bounds, nextSize, area, edge, false)
  else nextBounds = fitWindowBounds({ ...bounds, width: nextSize.width, height: nextSize.height }, area)
  if (bounds.width !== nextBounds.width || bounds.height !== nextBounds.height || bounds.x !== nextBounds.x || bounds.y !== nextBounds.y) {
    mainWindow.setBounds(nextBounds, false)
  }
  if (docked) mainWindow.setAlwaysOnTop(true, 'screen-saver')
  else if (viewMode === 'compact') mainWindow.setAlwaysOnTop(true, 'floating');
  else applyPinMode(settings.pinMode);
}

function applyPinMode(mode: PinMode): void {
  if (!mainWindow) return;
  mainWindow.setAlwaysOnTop(mode === 'always', 'floating');
}

ipcMain.handle('quota:get', () => {
  const current = latestSnapshot ?? client?.getSnapshot() ?? state?.getSnapshot();
  if (!current) return current;
  return {
    ...current,
    deepseek: deepSeekClient?.getBalance() ?? current.deepseek ?? null,
  };
});
ipcMain.handle('quota:refresh', async () => {
  const [codexSnapshot] = await Promise.all([
    client?.refresh() ?? Promise.resolve(latestSnapshot ?? state?.getSnapshot()),
    deepSeekClient?.refresh(),
  ]);
  // Both refreshes emit their own updates. Publish one final merged snapshot
  // as well so the invoke caller never renders a Codex-only response while
  // the DeepSeek request is finishing.
  const current = latestSnapshot ?? codexSnapshot ?? state?.getSnapshot();
  if (current) publishSnapshot(current);
  return latestSnapshot ?? current;
});
ipcMain.handle('settings:get', () => settings);
ipcMain.handle('settings:update', async (_event, patch: Partial<WidgetSettings>) => {
  settings = await state.updateSettings(patch);
  client?.setIntervalMs(settings.refreshIntervalSec * 1000);
  deepSeekClient?.setIntervalMs(settings.refreshIntervalSec * 1000);
  applyStartupSetting();
  applyWindowSize();
  mainWindow?.webContents.send('settings:update', settings);
  return settings;
});
ipcMain.handle('view:set', (_event, view: Exclude<ViewMode, 'docked'>) => {
  if (view === 'compact' || view === 'expanded' || view === 'settings') changeView(view)
})
ipcMain.handle('window:dock', (event) => {
  const window = mainWindow
  if (!window || viewMode !== 'compact' || event.sender !== window.webContents) return

  const bounds = window.getBounds()
  const display = screen.getDisplayMatching(bounds)
  const size = viewSize('docked', settings.quotaSource)
  showDocked(window, lastDockPosition ?? dockPositionFromBounds(bounds, size, display, 'left'))
})
ipcMain.on('window:move-docked', (event, requestedY: number) => {
  const window = mainWindow
  if (!window || viewMode !== 'docked' || !lastDockPosition || event.sender !== window.webContents || !Number.isFinite(requestedY)) return

  const bounds = window.getBounds()
  const area = screen.getDisplayMatching(bounds).workArea
  // Reuse the nominal ball size on each move to avoid accumulating DPI rounding.
  const next = dockedBounds({ ...lastDockPosition, offsetY: Math.round(requestedY) - area.y }, window)
  if (next.y !== bounds.y || next.x !== bounds.x) window.setBounds(next, false)
})
ipcMain.handle('window:resize-compact', async (_event, requestedWidth: number, persist = false, mode = 'scale') => {
  if (!mainWindow || viewMode !== 'compact') return compactSize(settings.quotaSource, settings.compactScale, settings.compactWidthFactor)
  const size = mode === 'horizontal'
    ? compactSizeForHorizontalWidth(settings.quotaSource, requestedWidth, settings.compactScale)
    : compactSizeForWidth(settings.quotaSource, requestedWidth, settings.compactWidthFactor)
  const { width, height, scale, widthFactor } = size
  const bounds = mainWindow.getBounds()
  mainWindow.setBounds(fitWindowBounds({ ...bounds, width, height }, screen.getDisplayMatching(bounds).workArea), false)
  settings = { ...settings, compactScale: scale, compactWidthFactor: widthFactor }
  if (persist) {
    settings = await state.updateSettings({ compactScale: scale, compactWidthFactor: widthFactor })
    mainWindow.webContents.send('settings:update', settings)
  }
  return size
});
ipcMain.handle('deepseek:key:status', () => Boolean(state?.getDeepSeekApiKey()));
ipcMain.handle('deepseek:key:set', async (_event, key: string) => {
  const configured = await state.setDeepSeekApiKey(typeof key === 'string' ? key : '');
  deepSeekClient?.setApiKey(state.getDeepSeekApiKey());
  settings = await state.updateSettings({ deepseekApiKeySet: configured });
  deepSeekClient?.refresh();
  mainWindow?.webContents.send('settings:update', settings);
  return configured;
});
ipcMain.handle('deepseek:key:clear', async () => {
  await state.clearDeepSeekApiKey();
  deepSeekClient?.setApiKey(null);
  settings = await state.updateSettings({ deepseekApiKeySet: false });
  mainWindow?.webContents.send('settings:update', settings);
});
ipcMain.handle('window:minimize', () => { if (viewMode !== 'docked') mainWindow?.minimize() })
ipcMain.handle('window:hide', () => { if (mainWindow) hideOrReturnToDock(mainWindow) })
ipcMain.handle('app:quit', () => { isQuitting = true; app.quit(); });
