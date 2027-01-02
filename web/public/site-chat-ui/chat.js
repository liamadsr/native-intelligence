/*
 * The chat inside its frame (src/app/site-chat/[key]/route.ts). It knows the
 * page it is on only from what /site.js tells it: the address and the title.
 * Everything a person or the agent wrote is put on the page as text, never as
 * HTML. One random id in this browser's own storage keeps a returning
 * visitor's chat; there is no cookie.
 */
(function () {
  'use strict'
  var key = document.body.getAttribute('data-key')
  var api = '/api/site-chat/' + key
  var el = document.getElementById('chat')
  var TEXT = 2000, PHOTO = 10 * 1024 * 1024, PHOTOS = 4
  var pass = null, at = { page: null, title: null }, shown = true, openedAt = Date.now()
  var head = null, state = null, list = [], pending = [], photos = [], waitHere = false, picking = null, error = '', seen = 0, unread = 0, polling = 0, busy = false, trial = false, typed = 0, known = false, loaded = false
  var visitor = (function () {
    var k = 'ni-chat-' + key
    try {
      var v = localStorage.getItem(k)
      if (v && /^[A-Za-z0-9_-]{32,64}$/.test(v)) return v
      v = random(24)
      localStorage.setItem(k, v)
      return v
    } catch (e) { return random(24) }
  })()

  function random(n) {
    var b = crypto.getRandomValues(new Uint8Array(n))
    return btoa(String.fromCharCode.apply(null, b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
  }
  function h(name, attrs, kids) {
    var n = document.createElement(name)
    for (var k in attrs || {}) {
      if (k === 'text') n.textContent = attrs[k]
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), attrs[k])
      else if (attrs[k] === true) n.setAttribute(k, '')
      else if (attrs[k] !== false && attrs[k] != null) n.setAttribute(k, attrs[k])
    }
    ;(kids || []).forEach(function (c) { if (c) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c) })
    return n
  }
  function icon(d, size, w) {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    var a = { 'aria-hidden': 'true', width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': w || 1.9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }
    for (var k in a) s.setAttribute(k, a[k])
    var p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    p.setAttribute('d', d)
    s.appendChild(p)
    return s
  }
  var X = 'M18 6 6 18M6 6l12 12', UP = 'm5 12 7-7 7 7M12 19V5', PIC = 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM9 7a2 2 0 1 1 0 4 2 2 0 0 1 0-4Zm12 8-3.1-3.1a2 2 0 0 0-2.8 0L6 21'

  // ── Talking to us ──────────────────────────────────────────────────────────

  /** A little work before a first message, so that thousands of them cost a script something. */
  function check(id) {
    if (known) return Promise.resolve(null)
    var salt
    try { salt = JSON.parse(atob(pass.split('.')[0].replace(/-/g, '+').replace(/_/g, '/'))).salt } catch (e) { return Promise.resolve(null) }
    var enc = new TextEncoder()
    function from(n) {
      var tries = []
      for (var i = 0; i < 256; i++) tries.push(crypto.subtle.digest('SHA-256', enc.encode(salt + ':' + id + ':' + (n + i))))
      return Promise.all(tries).then(function (all) {
        for (var i = 0; i < all.length; i++) {
          var b = new Uint8Array(all[i])
          if (b[0] === 0 && b[1] < 8) return String(n + i)
        }
        return from(n + 256)
      })
    }
    return from(0)
  }
  function call(body, again) {
    body.pass = pass
    body.visitor = visitor
    body.page = at.page
    body.title = at.title
    // Which visit to the website this is, where its owner counts them.
    if (at.visit) body.visit = at.visit
    return fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'omit' }).then(function (r) {
      return r.json().catch(function () { return {} }).then(function (d) {
        if (r.ok) return d
        if (r.status === 401 && !again) return freshPass().then(function () { return call(body, true) })
        var e = new Error(d.error || 'That didn’t work just now.')
        e.status = r.status
        e.code = d.code
        throw e
      })
    })
  }
  var passWaiters = []
  function freshPass() {
    return new Promise(function (ok, no) {
      passWaiters.push(ok)
      parent.postMessage({ ni: 'pass' }, '*')
      setTimeout(function () { no(new Error('offline')) }, 8000)
    })
  }

  function take(d) {
    if (!d || !d.messages) return
    if (d.name) head = d
    state = d
    var had = list.length
    d.messages.forEach(function (m) {
      if (!list.some(function (o) { return o.id === m.id })) {
        list.push(m)
        if (m.by !== 'visitor' && m.by !== 'note' && (!shown || document.hidden) && loaded) unread++
      }
    })
    list.sort(function (a, b) { return a.id - b.id })
    if (list.length) { seen = list[list.length - 1].id; known = true }
    // Ours came back: what was waiting under it is no longer needed.
    pending = pending.filter(function (p) { return !p.done })
    if (!shown && unread) parent.postMessage({ ni: 'unread', count: unread }, '*')
    // The owner trying it, on our own page: what it answered, and what it would have asked them.
    if (trial) parent.postMessage({ ni: 'tried', messages: list.map(function (m) { return { id: m.id, by: m.by, text: m.text, source: m.source, asked: m.asked } }) }, location.origin)
    draw(list.length !== had)
  }

  function look(whole) {
    clearTimeout(polling)
    if (!pass) return
    var typing = !!typed && Date.now() - typed < 4000
    call({ do: whole ? 'open' : 'look', after: whole ? 0 : seen, typing: typing })
      .then(function (d) { take(d); loaded = true })
      .catch(function (e) { if (e.code === 'CLOSED') closed() })
      .then(function () { clearTimeout(polling); polling = setTimeout(look, pace()) })
  }
  /** Fast while somebody is answering, slow when nothing is going on. */
  function pace() {
    if (!known) return 30000
    if (!shown || document.hidden) return 15000
    var s = state && state.state
    return s === 'person' || state.typing || (list.length && list[list.length - 1].by === 'visitor') || s === 'waiting' ? 1300 : 4000
  }
  function closed() {
    clearTimeout(polling)
    pass = null
    el.replaceChildren(top(head ? head.name : 'Chat', 'Closed'), h('div', { class: 'log' }, [h('p', { class: 'mid', text: 'This chat isn’t open. You can still call or email.' })]))
  }

  function send(text, with_) {
    text = text.trim()
    if (!text && !with_.length) return
    var p = { id: random(12), text: text, photos: with_, bad: false }
    pending.push(p)
    go(p)
  }
  function go(p) {
    p.bad = false
    draw(true)
    check(p.id)
      // A quick press right after opening waits out the time a first message takes at least.
      .then(function (answer) { return known ? answer : new Promise(function (ok) { setTimeout(ok, Math.max(0, 900 - (Date.now() - openedAt)), answer) }) })
      .then(function (answer) { return call({ do: 'send', id: p.id, text: p.text, check: answer, after: Date.now() - openedAt, seen: seen, website: trap(), photos: p.photos.map(function (f) { return f.photo }) }) })
      .then(function (d) { p.done = true; take(d); draw(true); look() })
      .catch(function (e) {
        // Their older chat is gone: this is a first message again.
        if (e.code === 'CHECK' && !p.tried) { p.tried = true; known = false; return go(p) }
        p.bad = e.status ? e.message : 'Not sent. You may be offline.'; p.again = !e.status || e.status >= 500 || e.status === 428
        draw(true)
      })
  }
  function trap() { var t = document.getElementById('website'); return t ? t.value : '' }

  function addPhoto(file) {
    if (!file) return
    error = ''
    if (photos.length >= PHOTOS) { error = '4 photos at most in one message.'; return draw() }
    if (!/^image\//.test(file.type) && !/\.(heic|heif)$/i.test(file.name)) { error = 'Only photos can be sent here.'; return draw() }
    if (file.size > PHOTO) { error = 'That photo is over 10 MB. Try a smaller one.'; return draw() }
    var f = { url: URL.createObjectURL(file), photo: null }
    photos.push(f)
    draw()
    var id = random(12)
    function up(again) {
      return check(id).then(function (answer) {
        var d = new FormData()
        d.append('pass', pass); d.append('visitor', visitor); d.append('id', id); d.append('check', answer || ''); d.append('page', at.page || ''); d.append('title', at.title || ''); d.append('photo', file)
        return fetch(api, { method: 'POST', body: d, credentials: 'omit' })
      }).then(function (r) {
        if (r.status === 401 && !again) return freshPass().then(function () { return up(true) })
        return r.json().catch(function () { return {} }).then(function (d) { if (!r.ok) throw Object.assign(new Error(d.error || 'That photo didn’t go. Try again.'), { ours: true }); return d })
      })
    }
    up().then(function (d) { f.photo = d.photo; known = true; draw() })
      .catch(function (e) { photos = photos.filter(function (o) { return o !== f }); error = e.ours ? e.message : 'That photo didn’t go. You may be offline.'; draw() })
  }

  // ── What is on the screen ──────────────────────────────────────────────────

  var log, inside, box, sendButton, got, foot, sub, title, live
  function top(name, line) {
    title = h('h1', { text: name })
    sub = h('p', { text: line })
    return h('header', {}, [h('div', {}, [title, sub]), h('button', { class: 'icon', type: 'button', 'aria-label': 'Close the chat', onclick: close }, [icon(X, 22)])])
  }
  function close() { parent.postMessage({ ni: 'close' }, '*') }

  function build() {
    inside = h('div', { class: 'in' })
    log = h('div', { class: 'log', tabindex: '-1' }, [inside])
    // What is new is said once, by itself: the whole list is never read out again.
    live = h('div', { class: 'hid', role: 'log', 'aria-live': 'polite', 'aria-label': 'New messages' })
    box = h('textarea', { 'aria-label': 'Write a message', placeholder: 'Write a message', rows: '1', maxlength: String(TEXT), enterkeyhint: 'send' })
    box.addEventListener('input', function () { typed = Date.now(); grow(); ready() })
    box.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit() } })
    var file = h('input', { type: 'file', accept: 'image/*', hidden: true, tabindex: '-1', onchange: function () { addPhoto(file.files[0]); file.value = '' } })
    sendButton = h('button', { class: 'icon send', type: 'button', 'aria-label': 'Send', onclick: submit }, [icon(UP, 20, 2.2)])
    got = h('div')
    foot = h('footer', {}, [
      got,
      h('div', { class: 'bar' }, [h('button', { class: 'icon', type: 'button', 'aria-label': 'Add a photo', onclick: function () { file.click() } }, [icon(PIC, 21)]), file, box, sendButton]),
      saved('Your chat is saved so we can answer.'),
    ])
    // Nobody sees this one: what fills it in is a script.
    var hidden = h('div', { class: 'hid', 'aria-hidden': 'true' }, [h('input', { id: 'website', name: 'website', tabindex: '-1', autocomplete: 'off' })])
    el.replaceChildren(top(head.name, ''), log, live, foot, hidden)
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close() })
  }
  function saved(words) { return h('p', { class: 'note' }, [words + (head.privacy ? ' ' : ''), head.privacy ? h('a', { href: head.privacy, target: '_blank', rel: 'noopener', text: 'Privacy' }) : null]) }
  function grow() { box.style.height = '42px'; box.style.height = Math.min(120, box.scrollHeight) + 'px' }
  function ready() { sendButton.disabled = (!box.value.trim() && !photos.length) || photos.some(function (f) { return !f.photo }) }
  function submit() {
    if (sendButton.disabled) return
    send(box.value, photos)
    photos = []
    error = ''
    box.value = ''
    typed = 0
    grow()
    draw(true)
    box.focus()
  }

  function line() {
    if (isForm()) return 'A person answers'
    if (state.state === 'person') return 'You’re talking to ' + state.person
    if (state.state === 'waiting') return 'Waiting for ' + state.person
    return state.opens ? 'AI assistant. We open ' + state.opens + '.' : 'AI assistant. Ask for a person any time.'
  }
  /** Nobody but people answers, and nothing has been said yet. */
  function isForm() { return head.people && !list.length && !pending.length }

  function dayOf(iso) {
    var d = new Date(iso), now = new Date(), a = new Date(d.getFullYear(), d.getMonth(), d.getDate()), b = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    var n = Math.round((b - a) / 86400000)
    return n <= 0 ? 'Today' : n === 1 ? 'Yesterday' : d.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })
  }
  var NUM = ['', 'One minute', 'Two minutes', 'Three minutes', 'Four minutes', 'Five minutes', 'Six minutes', 'Seven minutes', 'Eight minutes', 'Nine minutes', 'Ten minutes']
  function waited() {
    var n = Math.floor((Date.now() - Date.parse(state.since)) / 60000)
    return n < 1 ? 'Asking ' + state.person + '.' : n <= 10 ? 'Asking ' + state.person + '. ' + NUM[n] + ' so far.' : state.person + ' hasn’t answered yet.'
  }

  function bubble(m, who) {
    var mine = m.by === 'visitor'
    return h('div', { class: 'm' + (mine ? ' me' : '') }, [
      mine ? null : h('p', { class: 'who', text: who || (m.by === 'agent' ? 'AI assistant' : m.name + ', ' + head.name) }),
    ].concat((m.photos || []).map(function (p) { return h('img', { class: 'ph', src: p.url, width: p.width, height: p.height, style: 'height:auto', alt: 'Photo ' + (mine ? 'you sent' : 'from ' + head.name) }) })).concat([
      m.text ? h('div', { class: 't', text: m.text }) : null,
      m.source ? h('p', { class: 'src' }, ['From ', h('a', { href: m.source.url, target: '_top', text: m.source.title })]) : null,
    ]))
  }

  function details(opts) {
    var name = h('input', { name: 'name', autocomplete: 'name', maxlength: '120', required: true })
    var reach = h('input', { name: 'reach', autocomplete: 'email', maxlength: '320', required: true })
    var words = opts.whole ? h('textarea', { name: 'text', maxlength: String(TEXT), required: true }) : null
    var bad = h('p', { class: 'err', role: 'alert' })
    var button = h('button', { class: 'go' + (opts.whole ? ' all' : ''), type: 'submit', text: 'Send' })
    var form = h('form', { class: opts.whole ? 'form' : 'card', novalidate: true, 'aria-label': opts.whole ? 'Write to us' : 'How to reach you' }, [
      opts.whole ? h('p', { text: 'Write to us and a person will answer. We’re here ' + head.hours + '.' }) : null,
      opts.whole ? h('label', {}, ['Your name', name]) : h('div', { class: 'two' }, [h('label', {}, ['Your name', name]), h('label', {}, ['Email or phone', reach])]),
      opts.whole ? h('label', {}, ['Phone or email', reach]) : null,
      words ? h('label', {}, ['Your message', words]) : null,
      bad,
      h('div', { class: 'row' }, [button, opts.whole ? null : h('button', { class: 'text', type: 'button', text: opts.start ? 'Not now' : 'I’ll wait here', onclick: function () { waitHere = true; picking = null; draw(); box.focus() } })]),
      opts.whole ? saved('Your message is saved so we can answer.') : null,
    ])
    form.addEventListener('submit', function (e) {
      e.preventDefault()
      if (button.disabled) return
      bad.textContent = ''
      var empty = [name, reach, words].filter(Boolean).find(function (f) { return !f.value.trim() })
      if (empty) { bad.textContent = empty === name ? 'Tell us your name.' : empty === reach ? 'Leave an email address or a phone number.' : 'Write a message first.'; return empty.focus() }
      button.disabled = true
      var id = random(12)
      check(id)
        .then(function (answer) { return call({ do: 'details', id: id, name: name.value, reach: reach.value, text: words ? words.value : undefined, start: opts.start || undefined, check: answer, seen: seen, website: trap() }) })
        .then(function (d) { picking = null; formKey = ''; take(d); draw(true); if (foot && !foot.hidden) box.focus(); look() })
        .catch(function (e2) { button.disabled = false; bad.textContent = e2.status ? e2.message : 'Not sent. You may be offline. Try again.'; (e2.code === 'NAME' ? name : e2.code === 'REACH' ? reach : button).focus() })
    })
    return form
  }

  var formKey = '', formNode = null, said = 0
  /** Forms are kept while they are on the screen: what is typed in them is never lost to a redraw. */
  function keep(k, make) { if (formKey !== k) { formKey = k; formNode = make() } return formNode }

  function draw(moved) {
    if (!state || !head) return
    if (!log) build()
    sub.textContent = line()
    var down = moved || log.scrollHeight - log.scrollTop - log.clientHeight < 80
    var out = []
    foot.hidden = isForm()
    if (isForm()) {
      var f = keep('whole', function () { return details({ whole: true }) })
      if (f.parentNode !== inside) inside.replaceChildren(f)
      inside.style.justifyContent = 'flex-start'
      return
    }
    inside.style.justifyContent = ''
    if (!list.length) {
      out.push(bubble({ by: 'agent', text: head.greeting }))
      if (!pending.length) {
        ;(head.suggestions || []).forEach(function (s) { out.push(h('button', { class: 'pill', type: 'button', text: s, onclick: function () { send(s, []) } })) })
        out.push(h('button', { class: 'pill', type: 'button', text: 'Talk to a person', onclick: function () { send('I’d like to talk to a person.', []) } }))
      }
    }
    var day = null, many = list.length && dayOf(list[0].at) !== 'Today'
    list.forEach(function (m) {
      var d = dayOf(m.at)
      if (many && d !== day) out.push(h('p', { class: 'mid', text: d }))
      day = d
      if (m.by === 'note') {
        if (m.note === 'joined') out.push(h('p', { class: 'mid', text: m.name + ' is here now' }))
        return
      }
      out.push(bubble(m))
      if (m.times && !list.some(function (o) { return o.id > m.id && o.by === 'visitor' }))
        out.push(h('div', { class: 'times' }, m.times.map(function (t) { return h('button', { class: 'pill', type: 'button', text: t.label, onclick: function () { time(t) } }) })))
    })
    if (many && day !== 'Today' && !pending.length && state.state !== 'waiting') {
      out.push(h('p', { class: 'mid', text: 'Today' }))
      out.push(bubble({ by: 'agent', text: 'Welcome back. What can I help you with?' }))
    }
    pending.forEach(function (p) {
      var b = bubble({ by: 'visitor', text: p.text, photos: p.photos.map(function (f) { return { url: f.url, width: 190, height: 128 } }) })
      b.className += ' wait'
      out.push(b)
      if (p.bad) out.push(h('p', { class: 'bad', role: 'alert' }, [p.bad + ' ', p.again ? h('button', { type: 'button', text: 'Try again', onclick: function () { go(p) } }) : null]))
    })
    var asked = list.filter(function (m) { return m.by === 'agent' && m.form }).pop()
    if (picking) out.push(keep('time:' + picking.start, function () { return details({ start: picking.start }) }))
    else if (asked && !state.known && !waitHere && state.state !== 'person' && !pending.some(function (p) { return !p.bad })) out.push(keep('who', function () { return details({}) }))
    if (state.typing) out.push(h('div', { class: 'm' }, [h('p', { class: 'who', text: state.state === 'person' ? state.person + ' is writing' : 'AI assistant is writing' }), h('div', { class: 't dots', 'aria-hidden': 'true' }, [h('i'), h('i'), h('i')])]))
    else if (state.state === 'waiting' && state.since && !(asked && !state.known && !waitHere)) out.push(h('p', { class: 'mid', text: waited() }))

    var focus = document.activeElement, kept = formNode && formNode.contains(focus)
    inside.replaceChildren.apply(inside, out)
    if (kept && focus !== document.activeElement && inside.contains(focus)) focus.focus()
    got.replaceChildren(
      photos.length ? h('div', { class: 'got' }, photos.map(function (f) { return h('span', {}, [h('img', { src: f.url, alt: 'Photo to send', class: f.photo ? '' : 'busy' }), h('button', { class: 'off', type: 'button', 'aria-label': 'Take this photo out', onclick: function () { photos = photos.filter(function (o) { return o !== f }); draw() } }, [icon(X, 14, 2.4)])]) })) : '',
      error ? h('p', { class: 'err', role: 'alert', style: 'padding:0 8px 8px', text: error }) : '')
    ready()
    if (down) log.scrollTop = log.scrollHeight
    list.forEach(function (m) {
      if (m.id <= said) return
      if (loaded && m.by !== 'visitor') live.appendChild(h('p', { text: m.by === 'note' ? (m.note === 'joined' ? m.name + ' is here now' : '') : (m.by === 'agent' ? 'AI assistant' : m.name) + ': ' + m.text }))
      said = m.id
    })
  }

  function time(t) {
    if (busy) return
    busy = true
    call({ do: 'time', start: t.start, id: random(12), seen: seen })
      .then(function (d) { if (d.needs) { picking = t; draw(true) } else take(d) })
      .catch(function (e) { error = e.status ? e.message : 'Not sent. You may be offline.'; draw() })
      .then(function () { busy = false })
  }

  window.addEventListener('message', function (e) {
    if (e.source !== parent || !e.data) return
    var d = e.data
    if (d.at) at = d.at
    if (d.ni === 'start') {
      pass = d.pass
      trial = d.trial === true && e.origin === location.origin
      shown = d.shown !== false
      openedAt = Date.now()
      call({ do: 'open', after: 0 })
        .then(function (v) { take(v); loaded = true; if (box && !foot.hidden && shown && !trial) box.focus(); polling = setTimeout(look, pace()) })
        .catch(function (err) { if (err.code === 'CLOSED') closed(); else { el.replaceChildren(top('Chat', ''), h('div', { class: 'log' }, [h('p', { class: 'mid', role: 'alert', text: 'The chat didn’t open just now. Close it and try again in a minute.' })])) } })
    } else if (d.ni === 'pass') { pass = d.pass; passWaiters.splice(0).forEach(function (ok) { ok() }) }
    else if (d.ni === 'shown') { shown = true; unread = 0; look(); if (box && foot && !foot.hidden) box.focus() }
    else if (d.ni === 'hidden') { shown = false }
    else if (d.ni === 'fresh') { call({ do: 'fresh' }).then(function (v) { list = []; pending = []; seen = 0; said = 0; known = false; waitHere = false; picking = null; formKey = ''; take(v) }) }
    else if (d.ni === 'say' && typeof d.text === 'string') send(d.text.slice(0, TEXT), [])
  })
  document.addEventListener('visibilitychange', function () { if (!document.hidden && shown) { unread = 0; look() } })
  window.addEventListener('online', function () { pending.filter(function (p) { return p.bad && p.again }).forEach(go); look() })
  window.addEventListener('pagehide', function () {
    if (pass && known && navigator.sendBeacon) navigator.sendBeacon(api, JSON.stringify({ do: 'leave', pass: pass, visitor: visitor }))
  })
  parent.postMessage({ ni: 'ready' }, '*')
})()
