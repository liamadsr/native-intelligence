/*
 * The one line a business puts on its website:
 *   <script async src="https://nativeintelligence.dev/site.js" data-key="…"></script>
 * It does two things, each only where the owner has it on:
 *
 *   the chat      asks us for its button once the page has loaded, draws it,
 *                 and opens the chat in a frame of its own, so the website's
 *                 styles can't break it and it can't read the page.
 *   the visitors  says which page is open, for how long it is on screen, which
 *                 website sent them, and that they tapped a phone number or
 *                 sent a form. Never what they type, and nothing is stored in
 *                 their browser.
 *
 * It sets no cookie. If we don't answer, nothing shows and the page never
 * waited.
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
    count()
  }

  // ── The visitors ──

  var VISIT = 1800000
  var page = null, visit = null, off = false, from = null, tags = null, tick = 0, did = {}

  function random() {
    var b = crypto.getRandomValues(new Uint8Array(9))
    return btoa(String.fromCharCode.apply(null, b)).replace(/\+/g, '-').replace(/\//g, '_')
  }
  function count() {
    try {
      // The owner's own device, marked when they open their website from our app.
      if (location.hash === '#ni-own') {
        localStorage.setItem('ni-own', '1')
        history.replaceState(history.state, '', location.pathname + location.search)
      }
      if (localStorage.getItem('ni-own')) return
    } catch (e) {}
    try { from = document.referrer ? new URL(document.referrer).host : '' } catch (e) { from = '' }
    var q = new URLSearchParams(location.search)
    tags = ['utm_source', 'utm_medium', 'utm_campaign'].map(function (k) { return (q.get(k) || '').slice(0, 120) })
    if (!document.hidden) opened()
    document.addEventListener('visibilitychange', seen)
    window.addEventListener('pagehide', left)
    document.addEventListener('click', function (e) {
      var a = e.target && e.target.closest && e.target.closest('a[href^="tel:"]')
      if (a) say('called')
    }, true)
    document.addEventListener('submit', function (e) { sent(e.target) }, true)
    // A website that changes its page without loading one, and the time on this one.
    setInterval(function () {
      if (beat()) return
      if (off || document.hidden || !page) return
      if (page.path !== location.pathname) { left(); from = location.host; tags = null; return opened() }
      var s = spent()
      if (s >= page.next) { page.next = s < 30 ? 30 : page.next + 30; say() }
    }, 1000)
  }
  // Every second. A longer gap is a computer that slept with the page open: no time of anybody's.
  function beat() {
    var now = Date.now(), gap = now - tick
    tick = now
    if (off || !page || !page.since || gap < 10000) return false
    page.since = Math.min(now, page.since + gap)
    if (gap < VISIT) return false
    again()
    return true
  }
  // Another visit, from a tab they had left open.
  function again() { visit = null; did = {}; from = location.host; tags = null; opened() }
  function opened() {
    tick = Date.now()

    page = { id: random(), path: location.pathname, title: null, spent: 0, since: Date.now(), next: 5, first: true }
    say()
  }
  function spent() { return Math.round((page.spent + (page.since ? Date.now() - page.since : 0)) / 1000) }
  function seen() {
    if (off) return
    if (document.hidden) return left()
    if (!page) return opened()
    if (page.since) return
    if (Date.now() - page.away > VISIT) return again()
    page.since = tick = Date.now()
    say()
  }
  function left() {
    if (off || !page || !page.since || beat()) return
    page.spent += Date.now() - page.since
    page.since = 0
    page.away = Date.now()
    say(null, true)
  }
  function say(act, last) {
    if (off || !page) return
    // Once a visit: three taps on a number are one person who got in touch.
    if (act && did[act]) return
    if (act) did[act] = 1
    // The title while this page is the one showing: a page that has just changed already has the next one's.
    if (page.path === location.pathname) page.title = document.title.slice(0, 200)
    var body = { k: page.id, p: page.path, t: page.title, s: spent(), v: visit || undefined }
    if (page.first) { page.first = false; body.n = 1; body.r = from; body.u = tags || undefined }
    if (act) body.a = act
    if (navigator.globalPrivacyControl) body.g = 1
    if (navigator.webdriver) body.w = 1
    var to = base + '/api/site-visit/' + encodeURIComponent(key), text = JSON.stringify(body)
    if (last && navigator.sendBeacon) { navigator.sendBeacon(to, text); return }
    fetch(to, { method: 'POST', body: text, credentials: 'omit', mode: 'cors', keepalive: true })
      .then(function (r) { return r.ok ? r.json() : r.status < 500 && r.status !== 429 ? { stop: 1 } : null })
      .then(function (d) {
        if (!d) return
        if (d.stop) off = true
        else visit = d.only ? 'only' : d.v || visit
      })
      .catch(function () {})
  }
  // A form somebody writes to the business with: not a search, a sign-in or a newsletter.
  function sent(form) {
    if (!form || !form.querySelector || form.querySelector('input[type="password"]')) return
    if (!form.querySelector('textarea,input[type="tel"]') && !(form.querySelector('input[type="email"]') && form.querySelector('input[type="text"],input:not([type])'))) return
    // A form that sends to us says which visit it was, and is counted when it is there.
    if (String(form.getAttribute('action') || '').indexOf(base + '/in/') !== 0) say('form')
    else if (visit) {
      var i = form.querySelector('input[name="_visit"]') || document.createElement('input')
      i.type = 'hidden'
      i.name = '_visit'
      i.value = visit
      form.appendChild(i)
    }
  }

  // ── The chat ──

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

  function where() { return { page: location.origin + location.pathname, title: document.title, visit: visit } }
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
