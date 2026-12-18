const { app, BrowserWindow, ipcMain, screen } = require('electron')
const assert = require('node:assert/strict')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')
const runtime = process.argv[2] ? resolve(process.argv[2]) : join(__dirname, '..', 'dist')
const { viewSize, compactSizeForWidth, compactSizeForHorizontalWidth, fitWindowBounds } = require(join(runtime, 'main', 'window-layout'))
const { mapRateLimitResponse, staleSnapshot } = require(join(runtime, 'main', 'data'))
const { defaultSettings } = require(join(runtime, 'main', 'settings'))

const output = join(__dirname, '..', 'output', 'ui-check')
mkdirSync(output, { recursive: true })
app.setPath('userData', join(output, 'profile'))
app.setPath('sessionData', join(output, 'profile'))
app.setPath('crashDumps', join(output, 'crashes'))
app.disableHardwareAcceleration()

let window
let settings = { ...defaultSettings, quotaSource: 'both' }
let view = 'compact'
let resizeCalls = 0
let savedResize = false
const snapshot = {
  primary: { label: '5小时', remainingPercent: 100 },
  secondary: { label: '1周', remainingPercent: 89 },
  state: 'connected', updatedAt: Date.now(), planType: 'plus',
  deepseek: { totalBalance: 3.85, state: 'connected', updatedAt: Date.now() },
}

function resize() {
  const size = viewSize(view, settings.quotaSource, settings.compactScale, settings.compactWidthFactor)
  window.setContentSize(size.width, size.height, false)
}

ipcMain.handle('quota:get', () => snapshot)
ipcMain.handle('settings:get', () => settings)
ipcMain.handle('deepseek:key:status', () => false)
ipcMain.handle('view:set', (_event, next) => { view = next; resize() })
ipcMain.handle('window:dock', () => {
  view = 'docked'
  resize()
  window.webContents.send('view:request', view)
})
ipcMain.on('window:move-docked', (_event, requestedY) => {
  if (view !== 'docked') return
  const bounds = window.getBounds()
  const area = screen.getDisplayMatching(bounds).workArea
  const size = viewSize('docked', settings.quotaSource)
  window.setBounds(fitWindowBounds({ ...bounds, ...size, y: Math.round(requestedY) }, area), false)
})
ipcMain.handle('window:resize-compact', (_event, width, persist, mode) => {
  resizeCalls += 1
  const size = mode === 'horizontal'
    ? compactSizeForHorizontalWidth(settings.quotaSource, width, settings.compactScale)
    : compactSizeForWidth(settings.quotaSource, width, settings.compactWidthFactor)
  settings = { ...settings, compactScale: size.scale, compactWidthFactor: size.widthFactor }
  resize()
  if (persist) {
    savedResize = true
    window.webContents.send('settings:update', settings)
  }
  return size
})
ipcMain.handle('settings:update', (_event, patch) => {
  settings = { ...settings, ...patch }
  resize()
  window.webContents.send('settings:update', settings)
  return settings
})

const pause = () => new Promise((resolve) => setTimeout(resolve, 80))
const evaluate = (code) => window.webContents.executeJavaScript(code)
const sendPointer = (event) => {
  const origin = window.getContentBounds()
  window.webContents.sendInputEvent({ ...event, globalX: origin.x + event.x, globalY: origin.y + event.y })
}

app.whenReady().then(async () => {
  window = new BrowserWindow({
    width: 420, height: 88, frame: false, show: false,
    transparent: true, backgroundColor: '#00000000', hasShadow: false, roundedCorners: false,
    webPreferences: {
      preload: join(runtime, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
    },
  })
  await window.loadFile(join(runtime, 'renderer', 'index.html'))
  await pause()
  for (const source of ['codex', 'deepseek', 'both']) {
    for (const theme of ['light', 'dark']) {
      const cases = [0.75, 1, 1.75].flatMap(scale =>
        [1, 0.94, 0.939, 0.85, source === 'deepseek' ? 0.85 : 0.72].map(widthFactor => ({ scale, widthFactor })))
      for (const { scale, widthFactor } of cases) {
        settings = { ...settings, quotaSource: source, theme, compactScale: scale, compactWidthFactor: widthFactor }
        view = 'compact'
        resize()
        window.webContents.send('settings:update', settings)
        window.webContents.send('view:request', 'compact')
        await pause()
        const result = await evaluate(`(() => {
          const root = document.getElementById('compact-view')
          const ids = ['dock-button', 'compact-settings-button', 'expand-button', 'compact-status',
            ...(root.dataset.source !== 'deepseek' ? ['compact-primary-value', 'compact-secondary-value', 'compact-primary-label', 'compact-secondary-label'] : []),
            ...(root.dataset.source !== 'codex' ? ['compact-deepseek-balance'] : [])]
          const rect = root.getBoundingClientRect()
          const errors = ids.filter(id => {
            const el = document.getElementById(id)
            const r = el.getBoundingClientRect()
            return !r.width || !r.height || r.left < 0 || r.top < 0 || r.right > rect.right || r.bottom > rect.bottom || el.scrollWidth > el.clientWidth + 1
          })
          const providers = document.querySelector('.compact-providers').getBoundingClientRect()
          const controls = document.querySelector('.compact-actions').getBoundingClientRect()
          if (providers.right > controls.left) errors.push('overlapping controls')
          if ([...root.querySelectorAll('.compact-ring-item > span')].some(el => el.getBoundingClientRect().right > controls.left)) errors.push('quota label reaches controls')
          if (root.dataset.source === 'both') {
            const labels = [...document.querySelectorAll('.compact-provider-label')].map(el => el.getBoundingClientRect().top)
            if (Math.abs(labels[0] - labels[1]) > 1) errors.push('unaligned labels')
          }
          return { errors, source: root.dataset.source }
        })()`)
        assert.deepEqual(result.errors, [], `${source}/${theme}/${scale}/${widthFactor}: clipped or overlapping elements`)
        assert.equal(result.source, source)
        const shot = await window.webContents.capturePage()
        const bitmap = shot.toBitmap()
        const { width, height } = shot.getSize()
        for (const pixel of [0, width - 1, width * (height - 1), width * height - 1]) {
          assert.equal(bitmap[pixel * 4 + 3], 0, `${source}/${theme}/${scale}: corner must be transparent`)
        }
        writeFileSync(join(output, `${source}-${theme}-${scale}-${widthFactor}.png`), shot.toPNG())
      }
    }
    await evaluate(`document.getElementById('compact-settings-button').click()`)
    await pause()
    assert.equal(view, 'settings', `${source}: settings button must remain usable`)
    await evaluate(`document.getElementById('settings-compact-button').click()`)
    await pause()
    assert.equal(view, 'compact')
    assert.equal(settings.quotaSource, source)
    assert.equal((await evaluate(`document.getElementById('compact-view').dataset.source`)), source)
    await evaluate(`document.getElementById('expand-button').click()`)
    await pause()
    assert.equal(view, 'expanded')
    const footerFits = await evaluate(`(() => {
      const footer = document.querySelector('.panel-footer').getBoundingClientRect()
      const settings = document.getElementById('expanded-settings-button').getBoundingClientRect()
      return footer.bottom <= innerHeight && footer.height >= 52 && settings.right <= innerWidth
    })()`)
    assert.ok(footerFits, `${source}: panel footer and settings must fit`)
    await evaluate(`document.getElementById('expanded-compact-button').click()`)
    await pause()
  }
  for (const source of ['deepseek', 'codex', 'both']) {
    await evaluate(`document.getElementById('compact-settings-button').click()`)
    await pause()
    await evaluate(`(() => {
      const select = document.getElementById('quota-source-select')
      select.value = ${JSON.stringify(source)}
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })()`)
    await pause()
    assert.equal(settings.quotaSource, source)
    await evaluate(`document.getElementById('back-button').click()`)
    await pause()
    assert.equal(view, 'compact')
    const size = viewSize('compact', source, settings.compactScale, settings.compactWidthFactor)
    const [width, height] = window.getContentSize()
    // Windows can round a DIP by one pixel at fractional display scaling.
    assert.ok(Math.abs(width - size.width) <= 1 && Math.abs(height - size.height) <= 1, `${source}: source switch must resize the window`)
  }
  settings.compactScale = 1
  settings.compactWidthFactor = 1
  resize()
  window.showInactive()
  window.webContents.send('settings:update', settings)
  await pause()
  await evaluate(`(() => {
    document.getElementById('compact-resize-handle').dispatchEvent(new PointerEvent('pointerdown', { screenX: 100 }))
    for (let x = 101; x <= 150; x++) window.dispatchEvent(new PointerEvent('pointermove', { screenX: x }))
    window.dispatchEvent(new PointerEvent('pointerup', { screenX: 150 }))
  })()`)
  await new Promise(resolve => setTimeout(resolve, 300))
  assert.ok(resizeCalls > 0 && resizeCalls <= 3, 'rapid pointer events must be coalesced')
  assert.ok(savedResize, 'final resize must be saved')
  assert.ok(settings.compactScale > 1, 'drag must resize rather than just drop pointer events')
  const heightBefore = window.getContentSize()[1]
  const scaleBefore = settings.compactScale
  const widthBefore = window.getContentSize()[0]
  savedResize = false
  resizeCalls = 0
  await evaluate(`(() => {
    document.getElementById('compact-width-handle').dispatchEvent(new PointerEvent('pointerdown', { screenX: 200 }))
    for (let x = 199; x >= 100; x--) window.dispatchEvent(new PointerEvent('pointermove', { screenX: x }))
    window.dispatchEvent(new PointerEvent('pointerup', { screenX: 100 }))
  })()`)
  await new Promise(resolve => setTimeout(resolve, 300))
  assert.ok(resizeCalls > 0 && resizeCalls <= 3, 'horizontal resize events must be coalesced')
  assert.ok(savedResize, 'horizontal width must be saved')
  assert.equal(settings.compactScale, scaleBefore)
  assert.ok(Math.abs(window.getContentSize()[1] - heightBefore) <= 1, 'horizontal resize must retain height')
  assert.ok(window.getContentSize()[0] < widthBefore, 'right edge must shorten the bar')
  assert.equal(await evaluate(`document.getElementById('compact-view').dataset.narrow`), 'true')
  const handle = await evaluate(`(() => {
    const r = document.getElementById('compact-width-handle').getBoundingClientRect()
    return { x: Math.floor(r.left + r.width / 2), y: Math.floor(r.top + r.height / 2) }
  })()`)
  sendPointer({ type: 'mouseMove', ...handle })
  sendPointer({ type: 'mouseDown', button: 'left', clickCount: 1, ...handle })
  await pause()
  assert.ok(await evaluate(`Boolean(resizeState && resizeState.target.hasPointerCapture(resizeState.pointerId))`), 'native pointer must be captured at the resize edge')
  const capturedWidth = window.getContentSize()[0]
  const moved = { x: handle.x - 12, y: handle.y }
  sendPointer({ type: 'mouseMove', ...moved })
  await pause()
  sendPointer({ type: 'mouseUp', button: 'left', clickCount: 1, ...moved })
  await new Promise(resolve => setTimeout(resolve, 300))
  assert.ok(window.getContentSize()[0] < capturedWidth, 'native pointer drag must change width')
  assert.ok(Math.abs(window.getContentSize()[1] - heightBefore) <= 1)
  assert.equal(await evaluate(`resizeState`), null, 'release must end and save the drag')

  const savedScale = settings.compactScale
  const savedWidth = settings.compactWidthFactor
  const keyboard = window.webContents.debugger
  keyboard.attach('1.3')
  for (const [source, theme] of [['codex', 'light'], ['both', 'dark'], ['deepseek', 'dark']]) {
    settings = { ...settings, quotaSource: source, theme }
    window.webContents.send('settings:update', settings)
    await evaluate("document.getElementById('dock-button').click()")
    await pause()

    assert.equal(view, 'docked', 'compact view can dock with its new button')
    assert.ok(Math.abs(window.getContentSize()[0] - 64) <= 1 && Math.abs(window.getContentSize()[1] - 64) <= 1)
    assert.equal(await evaluate(`document.getElementById('compact-view').classList.contains('hidden')`), true)
    assert.equal(await evaluate(`document.getElementById('docked-codex').classList.contains('hidden')`), source === 'deepseek')
    assert.equal(await evaluate(`document.getElementById('docked-deepseek').classList.contains('hidden')`), source !== 'deepseek')
    const arrowOpacity = () => evaluate("getComputedStyle(document.querySelector('.docked-arrow')).opacity")
    await evaluate('document.activeElement.blur()')
    sendPointer({ type: 'mouseMove', x: 2, y: 2 })
    await pause()
    assert.equal(await arrowOpacity(), '0', 'idle arrow should be hidden')
    sendPointer({ type: 'mouseMove', x: 32, y: 32 })
    await pause()
    assert.equal(await arrowOpacity(), '1', 'hover should show the arrow')
    assert.equal(await evaluate("dockedView.hasAttribute('title')"), false, 'hover should not pop up a native tooltip')
    sendPointer({ type: 'mouseMove', x: 2, y: 2 })

    const dockedSnapshot = source === 'deepseek'
      ? { ...snapshot, deepseek: { ...snapshot.deepseek, totalBalance: 12345.67 } }
      : { ...snapshot, primary: snapshot.secondary, secondary: { ...snapshot.primary, remainingPercent: 10 } }
    window.webContents.send('quota:update', dockedSnapshot)
    await pause()
    if (source === 'deepseek') {
      assert.equal(await evaluate(`document.getElementById('docked-amount').textContent`), '¥ 12.3K')
      assert.match(await evaluate(`document.getElementById('docked-view').getAttribute('aria-label')`), /¥ 12345\.67/)
    } else {
      assert.equal(await evaluate(`document.getElementById('docked-percent').textContent`), '10%')
      assert.equal(await evaluate(`document.getElementById('docked-ring').dataset.level`), 'red')
    }

    const aligned = await evaluate(`(() => {
      const center = (r) => r.left + r.width / 2
      const ball = document.getElementById('docked-view').getBoundingClientRect()
      const arrow = document.querySelector('.docked-arrow').getBoundingClientRect()
      const readout = document.querySelector('.docked-readout:not(.hidden)')
      const label = readout.querySelector('.docked-label').getBoundingClientRect()
      const value = readout.querySelector('strong').getBoundingClientRect()
      const ring = readout.querySelector('.docked-ring')?.getBoundingClientRect()
      return [arrow, label, value].every(r => Math.abs(center(r) - center(ball)) < 0.5)
        && value.bottom <= label.top && label.bottom <= arrow.top
        && (!ring || (Math.abs(center(ring) - center(ball)) < 0.5 && Math.abs(ring.top - ball.top - (ball.bottom - ring.bottom)) < 0.5))
    })()`)
    assert.ok(aligned, `${source}: ball content must be centered and spaced in reading order`)

    const image = await window.webContents.capturePage()
    assert.equal(image.toBitmap()[3], 0, 'docked corners must be transparent')
    writeFileSync(join(output, `docked-${source}-${theme}.png`), image.toPNG())
    const stale = source === 'deepseek'
      ? { ...dockedSnapshot, deepseek: { ...dockedSnapshot.deepseek, state: 'error' } }
      : staleSnapshot(dockedSnapshot, 'unauthenticated', 'Codex 登录已过期，请重新登录')
    window.webContents.send('quota:update', stale)
    await pause()
    assert.ok(await evaluate("dockedView.hasAttribute('data-cached')"))
    assert.ok(await evaluate("dockedView.querySelector('.docked-readout:not(.hidden) .docked-cache').getBoundingClientRect().width > 0"))
    assert.match(await evaluate("dockedView.getAttribute('aria-label')"), /上次已知用量/)
    writeFileSync(join(output, `docked-cached-${source}-${theme}.png`), (await window.webContents.capturePage()).toPNG())
    if (source !== 'deepseek') {
      window.webContents.send('quota:update', { ...snapshot, primary: { ...snapshot.primary, remainingPercent: 0 } })
      await pause()
      assert.equal(await evaluate("document.getElementById('docked-percent').textContent"), '0%')
      assert.equal(await evaluate("dockedView.hasAttribute('data-cached')"), false)
    }
    window.webContents.send('quota:update', { ...snapshot, primary: null, secondary: snapshot.secondary, deepseek: null })
    await pause()
    if (source === 'deepseek') {
      assert.equal(await evaluate(`document.getElementById('docked-amount').textContent`), '¥ --')
    } else {
      assert.equal(await evaluate(`document.getElementById('docked-percent').textContent`), '--')
      assert.equal(await evaluate(`document.getElementById('docked-ring').dataset.level`), 'empty')
    }

    if (source === 'both') {
      const area = screen.getDisplayMatching(window.getBounds()).workArea
      window.setPosition(area.x + 8, area.y + 80)
      await pause()
      const start = window.getBounds()
      const center = { x: start.x + 32, y: start.y + 32 }
      const send = (type, point) => {
        const origin = window.getContentBounds()
        const modifiers = type === 'mouseMove' ? ['leftButtonDown'] : []
        sendPointer({ type, x: point.x - origin.x, y: point.y - origin.y, button: 'left', clickCount: 1, modifiers })
      }
      send('mouseDown', center)
      const down = { x: center.x + 12, y: center.y + 72 }
      send('mouseMove', down)
      await pause()
      assert.ok(Math.abs(window.getBounds().y - start.y - 72) <= 1, 'ball must follow vertical dragging before release')
      assert.equal(window.getBounds().x, start.x, 'dragging must keep the ball on its edge')
      const up = { x: center.x + 12, y: area.y + 10 }
      send('mouseMove', up)
      await pause()
      send('mouseUp', up)
      await pause()
      assert.ok(Math.abs(window.getBounds().y - area.y) <= 1, `ball must stop at the top of the work area, got ${window.getBounds().y}`)
      assert.equal(view, 'docked', 'releasing a drag must not expand the ball')
      const result = window.getBounds()
      const hit = { x: result.x + 32, y: result.y + 32 }
      send('mouseDown', hit)
      send('mouseUp', hit)
    } else {
      const tab = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }
      await keyboard.sendCommand('Input.dispatchKeyEvent', { ...tab, type: 'rawKeyDown' })
      await keyboard.sendCommand('Input.dispatchKeyEvent', { ...tab, type: 'keyUp' })
      assert.equal(await evaluate("document.activeElement.id"), 'docked-view')
      assert.equal(await arrowOpacity(), '1', 'keyboard focus should show the arrow')
      const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }
      await keyboard.sendCommand('Input.dispatchKeyEvent', { ...enter, type: 'keyDown', text: '\r' })
      await keyboard.sendCommand('Input.dispatchKeyEvent', { ...enter, type: 'keyUp' })
    }
    await pause()
    assert.equal(view, 'compact', 'click or Enter on the ball must restore the compact view')
    assert.equal(settings.compactScale, savedScale)
    assert.equal(settings.compactWidthFactor, savedWidth)
  }
  keyboard.detach()

  settings = { ...settings, quotaSource: 'both' }
  window.webContents.send('settings:update', settings)
  const monthly = mapRateLimitResponse({ account: { planType: 'free' } }, {
    rateLimits: { primary: { usedPercent: 0, windowDurationMins: 43200 } },
  })
  const expired = { ...staleSnapshot(monthly, 'unauthenticated', 'Codex 登录已过期，请重新登录'), deepseek: snapshot.deepseek }
  window.webContents.send('quota:update', expired)
  await pause()
  assert.equal(await evaluate(`document.getElementById('compact-primary-label').textContent`), '30天')
  assert.equal(await evaluate(`document.getElementById('compact-secondary-window').classList.contains('hidden')`), true)
  assert.equal(await evaluate(`document.getElementById('compact-status').dataset.state`), 'unauthenticated')
  assert.equal(await evaluate(`document.getElementById('updated-line').textContent`), expired.error)
  assert.match(await evaluate(`document.getElementById('account-line').textContent`), /上次已知用量/)

  const recovered = mapRateLimitResponse({ account: { planType: 'plus' } }, {
    rateLimitsByLimitId: { codex: {
      primary: { usedPercent: 100, windowDurationMins: 10080 },
      secondary: { usedPercent: 30, windowDurationMins: 300 },
    } },
  }, expired)
  window.webContents.send('quota:update', recovered)
  await pause()
  for (const [id, label, percent] of [['primary', '5小时', '70%'], ['secondary', '1周', '0%']]) {
    assert.equal(await evaluate(`document.getElementById('compact-${id}-label').textContent`), label)
    assert.equal(await evaluate(`document.getElementById('compact-${id}-value').textContent`), percent)
    assert.equal(await evaluate(`document.getElementById('${id}-percent').textContent`), percent)
    assert.equal(await evaluate(`document.getElementById('${id}-window').classList.contains('hidden')`), false)
  }
  console.log('PASS: compact layouts, edge dragging, quota periods, expired account status and recovery')
  app.exit(0)
}).catch((error) => {
  console.error(error)
  app.exit(1)
})
