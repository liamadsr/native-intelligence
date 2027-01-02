/*
 * The one line a business puts on its website:
 *   <script async src="https://nativeintelligence.dev/site.js" data-key="…"></script>
 * Today it is the chat. It asks us for the chat's button once the page has
 * loaded, draws it, and opens the chat in a frame of its own, so the website's
 * styles can't break it and it can't read the page. It sets no cookie. If we
 * don't answer, nothing shows and the page never waited. (Named for the
 * website, not the chat: what else the line may do later goes below `start`.)
 */
(function () {
  'use strict'
  var tag = document.currentScript || document.querySelector('script[data-key][src*="/site.js"]')
  var key = tag && tag.getAttribute('data-key')
  if (!key || window.__niSite) return
  window.__niSite = key
  var base
  try { base = new URL(tag.src).origin } catch (e) { return }
  var PHONE = window.matchMedia('(max-width: 640px)')
  var boot = null, root = null, button = null, badge = null, box = null, frame = null, ready = false, open = false, last = null, timer = 0

  function start() {
    chat()
  }

  function ask(then) {
    fetch(base + '/api/site-chat/' + encodeURIComponent(key), { credentials: 'omit', mode: 'cors', cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null })
      .then(function (d) { if (d && d.pass) then(d) })
      .catch(function () {})
  }

  function chat() {
    ask(function (d) {
      boot = d
      draw()
    })
  }

  var STYLE =
    ':host{all:initial}*{box-sizing:border-box}' +
    '.b{position:fixed;right:24px;bottom:24px;z-index:2147483000;display:inline-flex;align-items:center;gap:10px;height:58px;padding:0 24px 0 20px;border:0;border-radius:29px;cursor:pointer;' +
    'font:600 17px/24px Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;box-shadow:0 10px 30px -8px rgb(29 42 34/.5)}' +
    '.b:focus-visible{outline:3px solid currentColor;outline-offset:-6px}.b[hidden],.w[hidden]{display:none}.b svg{flex:none}' +
    '.n{position:absolute;top:-4px;right:-2px;min-width:22px;height:22px;padding:0 6px;border-radius:11px;background:#c0311f;color:#fff;font-size:13px;line-height:22px;text-align:center}.n[hidden]{display:none}' +
    '.w{position:fixed;right:24px;bottom:24px;z-index:2147483001;width:384px;height:min(660px,calc(100vh - 48px));border-radius:22px;overflow:hidden;background:#fff;box-shadow:0 18px 60px -12px rgb(29 42 34/.38),0 0 0 1px rgb(29 42 34/.08)}' +
    '.w iframe{display:block;width:100%;height:100%;border:0;background:#fff;color-scheme:light}' +
    '@media (max-width:640px){.b{right:16px;bottom:calc(16px + env(safe-area-inset-bottom));width:58px;padding:0;justify-content:center}.b .l{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}.w{inset:0;width:100%;height:100%;height:100dvh;border-radius:0;box-shadow:none}}' +
    '@media (prefers-reduced-motion:no-preference){.w{animation:i .18s ease-out}@keyframes i{from{opacity:0;transform:translateY(10px)}}}'

  function draw() {
    var host = document.createElement('div')
    host.setAttribute('data-ni-site', '')
    root = host.attachShadow({ mode: 'open' })
    var style = document.createElement('style')
    style.textContent = STYLE
    button = document.createElement('button')
    button.type = 'button'
    button.className = 'b'
    button.style.background = boot.color
    button.style.color = boot.ink
    button.setAttribute('aria-haspopup', 'dialog')
    button.innerHTML = '<svg aria-hidden="true" width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg>'
    var label = document.createElement('span')
    label.className = 'l'
    label.textContent = boot.label
    button.appendChild(label)
    badge = document.createElement('span')
    badge.className = 'n'
    badge.hidden = true
    button.appendChild(badge)
    button.addEventListener('click', function () { show(button) })
    root.appendChild(style)
    root.appendChild(button)
    document.body.appendChild(host)
    place()
    if (PHONE.addEventListener) PHONE.addEventListener('change', place)
  }

  // A website that has its own way into the chat needs no second one on a phone.
  function place() {
    if (button) button.hidden = open || (PHONE.matches && !!document.querySelector('[data-ni-chat]'))
  }

  document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest && e.target.closest('[data-ni-chat]')
    if (!el || !boot) return
    e.preventDefault()
    show(el)
  })

  function where() { return { page: location.origin + location.pathname, title: document.title } }
  function tell(m) { if (frame && ready) frame.contentWindow.postMessage(m, base) }

  function show(from) {
    if (open) return
    open = true
    last = from || null
    if (!box) {
      box = document.createElement('div')
      box.className = 'w'
      frame = document.createElement('iframe')
      frame.title = 'Chat with ' + boot.name
      frame.src = base + '/site-chat/' + encodeURIComponent(key)
      box.appendChild(frame)
      root.appendChild(box)
    }
    box.hidden = false
    badge.hidden = true
    place()
    tell({ ni: 'shown', at: where() })
    frame.focus()
    // A website that changes its page without loading one: the next message says where they are.
    timer = setInterval(function () { tell({ ni: 'page', at: where() }) }, 3000)
  }
  function hide() {
    if (!open) return
    open = false
    clearInterval(timer)
    box.hidden = true
    place()
    tell({ ni: 'hidden' })
    if (last && last.focus) last.focus()
  }

  window.addEventListener('message', function (e) {
    if (!frame || e.source !== frame.contentWindow || e.origin !== base || !e.data) return
    var what = e.data.ni
    if (what === 'ready') {
      ready = true
      tell({ ni: 'start', pass: boot.pass, at: where(), shown: open })
    } else if (what === 'close') hide()
    else if (what === 'pass') ask(function (d) { boot = d; tell({ ni: 'pass', pass: d.pass }) })
    else if (what === 'unread' && !open) {
      var n = Math.min(99, Number(e.data.count) || 0)
      badge.textContent = String(n)
      badge.setAttribute('aria-label', n + (n === 1 ? ' new message' : ' new messages'))
      badge.hidden = !n
    }
  })

  // After the page, never before it.
  function later() {
    if (window.requestIdleCallback) window.requestIdleCallback(start, { timeout: 3000 })
    else setTimeout(start, 300)
  }
  if (document.readyState === 'complete') later()
  else window.addEventListener('load', later)
})()
