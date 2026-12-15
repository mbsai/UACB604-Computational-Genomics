/* UACB-604 live classroom client (runs inside every lecture deck).
 * Solo mode (no ?role=...): does nothing and loads nothing extra; slides work offline / on GitHub Pages.
 * ?role=teacher : broadcasts the current slide, shows results with names when you leave a slide.
 * ?role=student : follows the teacher's slide, sends answers to games and quizzes, and reports
 *                 when the student leaves the slides (tab hidden or another window in front).
 * The connection itself (Firebase cloud or the laptop server) lives in live-backend.js.
 */
(function (global) {
  'use strict';
  var params = new URLSearchParams(location.search);
  var inFrame = window.top !== window.self || params.has('receiver');   // speaker-view previews must stay passive
  var role = inFrame ? null : params.get('role');
  var B = null, me = null, sent = {}, queued = [];

  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  function esc(s) { var d = document.createElement('div'); d.textContent = s; return d.innerHTML; }
  var chip;
  function setChip(html) { if (!chip) { chip = el('div', null); chip.id = 'live-chip'; document.body.appendChild(chip); } chip.innerHTML = html; }

  // load firebase-config.js + live-backend.js only in live mode
  function loadBackend() {
    if (global.LiveBackend) return Promise.resolve(global.LiveBackend);
    var me = document.querySelector('script[src*="live.js"]');
    var dir = me ? me.src.replace(/live\.js.*$/, '') : '../assets/js/';
    function s(src) { return new Promise(function (res, rej) { var x = document.createElement('script'); x.src = src; x.onload = res; x.onerror = rej; document.head.appendChild(x); }); }
    return s(dir + 'firebase-config.js').then(function () { return s(dir + 'live-backend.js'); }).then(function () { return global.LiveBackend; });
  }

  // ------------------------------------------------------------ student
  function initStudent() {
    document.documentElement.classList.add('live-student');
    Reveal.configure({ controls: false, keyboard: false, touch: false, overview: false, hash: false, help: false });
    var t = document.getElementById('timer-chip'); if (t) t.style.display = 'none';
    setChip('connecting…');
    B.me().then(function (who) {
      if (!who) { go(B.joinUrl()); return; }
      me = who;
      queued.splice(0).forEach(function (a) { send(a); });
      setChip('👤 ' + esc(me.name) + ' · connecting…');
      var lastSession = null, down = false;
      function liveChip() {
        if (ended) { setChip('👤 ' + esc(me.name) + ' · class ended. You can keep reading these slides'); return; }
        setChip('👤 ' + esc(me.name) + ' <a href="#" class="live-notme">(not you?)</a> · ' + (down ? 'reconnecting…' : '<span class="live-dot"></span> live'));
        var a = chip.querySelector('.live-notme');
        if (a) a.onclick = function (e) {
          e.preventDefault();
          if (confirm('Leave the class as ' + me.name + ' and join under another name?')) B.changeName().then(function () { go(B.joinUrl()); });
        };
      }
      B.onState(function (s) {
        // the teacher ended the class: stop following and stop counting time away
        if (!s) {   // (the cloud backend sends null when no class is running; the laptop server never does)
          if (lastSession && !ended) { ended = true; Reveal.configure({ controls: true, keyboard: true, touch: true, overview: true }); liveChip(); }
          return;
        }
        // a new class started (after an end, or another teacher's): re-join under the same name, no retyping
        if (lastSession && (s.session !== lastSession || ended)) {
          lastSession = s.session;
          B.join(me.name).then(function (who) {
            me = who; sent = {};
            if (ended) { ended = false; Reveal.configure({ controls: false, keyboard: false, touch: false, overview: false }); }
            liveChip(); trackFocusRestart();
          }).catch(function () { go(B.joinUrl()); });
        }
        if (s && s.session) lastSession = s.session;
        if (!s || !s.deck) return;
        if (s.deck !== B.DECK) { go(B.studentDeckUrl(s.deck)); return; }
        var cur = Reveal.getIndices();
        if (cur.h !== s.h || (cur.v || 0) !== s.v || (cur.f == null ? -1 : cur.f) !== s.f) Reveal.slide(s.h, s.v, s.f);
      }, function (isDown) { down = isDown; liveChip(); });
      trackFocus();
    }).catch(function (e) { setChip('⚠ ' + esc(e.message || 'cannot reach the class')); });
  }

  // "left the slides": the tab is hidden, or another window stays in front for more than GRACE ms.
  // Only increments are sent (the backend keeps the totals), so reloading never resets a student's record,
  // and moving to another page (the teacher changes lecture) is never counted.
  var unloading = false;
  function go(href) { unloading = true; location.href = href; }
  window.addEventListener('beforeunload', function () { unloading = true; });
  window.addEventListener('pagehide', function () { unloading = true; });
  var ended = false;   // the teacher ended the class (student side)
  function trackFocusRestart() { if (B && me) B.focus(me, { away: 0, awayMs: 0, now: false }); }
  function trackFocus() {
    var GRACE = 3000, since = null, timer = null;
    function leave() { if (since || unloading || ended) return; since = Date.now(); B.focus(me, { away: 1, awayMs: 0, now: true }); }
    function back() {
      clearTimeout(timer); timer = null;
      if (!since) return;
      var ms = Date.now() - since; since = null;
      B.focus(me, { away: 0, awayMs: ms, now: false });
    }
    document.addEventListener('visibilitychange', function () { if (document.hidden) leave(); else back(); });
    window.addEventListener('blur', function () {
      clearTimeout(timer);
      timer = setTimeout(function () { if (!document.hasFocus()) leave(); }, GRACE);
    });
    window.addEventListener('focus', back);
    B.focus(me, { away: 0, awayMs: 0, now: false });   // "I'm here" (creates the record, keeps earlier totals)
  }

  function send(a) {
    a.deck = a.deck || B.DECK;
    B.answer(me, a).catch(function (e) {
      if (e && e.message === 'not-joined') { go(B.joinUrl()); return; }
      sent[a.qid] = false;          // network hiccup: allow a retry
    });
  }

  // ------------------------------------------------------------ teacher
  var overlay = null;
  function closeOverlay() { if (overlay) { overlay.remove(); overlay = null; } }
  function showOverlay(title, res, forceBoard) {
    closeOverlay();
    overlay = el('div'); overlay.id = 'live-overlay';
    var card = el('div', 'live-card');
    card.appendChild(el('div', 'kicker', 'Results'));
    card.appendChild(el('h2', null, esc(title)));
    var qs = res.questions;
    if (!forceBoard && qs.length && qs.length <= 4) {
      qs.forEach(function (q) {
        var box = el('div', 'live-q');
        var n = q.right.length + q.wrong.length;
        box.appendChild(el('div', 'live-qlabel', esc(q.label) + ' <span class="muted">· ' + q.right.length + ' of ' + n + ' correct</span>'));
        var chips = el('div', 'live-chips');
        q.right.forEach(function (name) { chips.appendChild(el('span', 'live-name ok', '✓ ' + esc(name))); });
        if (!q.right.length) chips.appendChild(el('span', 'muted', 'Nobody yet!'));
        box.appendChild(chips);
        card.appendChild(box);
      });
    } else {
      var ol = el('ol', 'live-board');
      var medals = ['🥇', '🥈', '🥉'];
      res.board.slice(0, 12).forEach(function (b, i) {
        ol.appendChild(el('li', i < 3 ? 'top' : '',
          '<b>' + (medals[i] ? medals[i] + ' ' : '') + esc(b.name) + '</b><span>' + b.correct + ' / ' + b.attempted + ' correct</span>'));
      });
      card.appendChild(ol);
      if (res.board.length > 12) card.appendChild(el('p', 'muted', '+ ' + (res.board.length - 12) + ' more'));
    }
    card.appendChild(el('p', 'tiny', res.board.length + ' of ' + res.students + ' students answered · press any key or click to continue'));
    overlay.appendChild(card);
    overlay.addEventListener('click', closeOverlay);
    document.body.appendChild(overlay);
  }
  function slideTitle(h) {
    var s = Reveal.getSlide(h); var t = s && s.querySelector('h2');
    return t ? t.textContent : 'Slide ' + (h + 1);
  }

  function initTeacher() {
    document.documentElement.classList.add('live-teacher');
    setChip('connecting…');
    B.teacher(false).then(function (t) {
      if (B.kind === 'cloud') {
        if (t.role !== 'admin' && t.role !== 'teacher') throw new Error('this Google account is not an approved teacher (see the teacher page)');
        if (!t.mine) throw new Error('start your class on the teacher page first' + (t.current ? ' (the current class belongs to ' + t.current.ownerName + ')' : ''));
      }
      var over = false;
      function broadcast() {
        if (over) return;
        var i = Reveal.getIndices();
        B.setState({ deck: B.DECK, h: i.h, v: i.v || 0, f: i.f == null ? -1 : i.f }).catch(function (e) { setChip('⚠ ' + esc(e.message)); });
      }
      Reveal.on('slidechanged', function (e) {
        broadcast();
        if (e.previousSlide) {
          var prevH = Reveal.getIndices(e.previousSlide).h;
          if (prevH === e.indexh) return;
          var board = e.previousSlide.getAttribute('data-results') === 'board';
          B.results(B.DECK, prevH).then(function (res) { if (res.questions && res.questions.length) showOverlay(slideTitle(prevH), res, board); });
        }
      });
      Reveal.on('fragmentshown', broadcast);
      Reveal.on('fragmenthidden', broadcast);
      broadcast();
      Reveal.addKeyBinding({ keyCode: 76, key: 'L', description: 'Class leaderboard (whole lecture)' }, function () {
        B.results(B.DECK, null).then(function (res) { showOverlay('Leaderboard: this lecture', res, true); });
      });
      B.onCounts(function (c) {
        if (over) return;
        setChip('<span class="live-dot"></span> live · 👥 ' + c.joined + ' joined · ✍ ' + c.answered + ' answered this slide' +
          (c.away ? ' · <b class="live-away">👀 ' + c.away + ' away now</b>' : ''));
      }, function () { setChip('⚠ connection lost, retrying…'); });
      awayBubbles();
      // any teacher may end a class that looks forgotten: say so here if this one was still being taught
      if (B.watchCurrent) {
        var mySession = t.current && t.current.session;
        B.watchCurrent(function (c) {
          if (!mySession || (c && c.session === mySession)) return;
          over = true;
          setChip('⚠ ' + (c ? esc(c.ownerName) + ' started another class' : 'this class was ended') + ': students no longer follow. Start a class on the teacher page to go on');
        });
      }
    }).catch(function (e) { setChip('⚠ ' + esc(e.message)); });

    // Any key closes the results overlay instead of moving the slides
    document.addEventListener('keydown', function (e) {
      if (!overlay) return;
      e.preventDefault(); e.stopImmediatePropagation(); closeOverlay();
    }, true);
  }

  /* Teacher screen: when a student has been away from the slides for a while,
   * a bubble with their name rises from the bottom and fades (once per time away).
   * The student's page reports leaving after 0-3 s; the bubble waits AWAY_BUBBLE_MS more.
   * Switched off from the teacher page (stored in this browser). */
  var AWAY_BUBBLE_MS = 5000;
  function bubblesOn() { try { return localStorage.getItem('uacb.awayBubbles') !== 'off'; } catch (e) { return true; } }
  function awayBubbles() {
    if (!B.roster) return;
    var since = {}, shown = {};
    B.roster(function (people) {
      var away = {};
      (people || []).forEach(function (p) { if (p.now) away[p.name] = true; });
      Object.keys(away).forEach(function (n) { if (!since[n]) since[n] = Date.now(); });
      Object.keys(since).forEach(function (n) { if (!away[n]) { delete since[n]; delete shown[n]; } });
    });
    setInterval(function () {
      if (!bubblesOn()) return;
      var t = Date.now();
      Object.keys(since).forEach(function (n) {
        if (!shown[n] && t - since[n] >= AWAY_BUBBLE_MS) { shown[n] = true; bubble(n); }
      });
    }, 500);
  }
  function bubble(name) {
    var b = el('div', 'live-bubble', '👀 ' + esc(name));
    b.style.left = (12 + Math.random() * 70) + '%';
    document.body.appendChild(b);
    setTimeout(function () { b.remove(); }, 6500);
  }

  // ------------------------------------------------------------ public API
  var Live = {
    role: role,
    isStudent: role === 'student',
    init: function () {
      if (role !== 'student' && role !== 'teacher') return;
      loadBackend().then(function (b) {
        B = b;
        if (role === 'student') initStudent(); else initTeacher();
      }).catch(function () { setChip('⚠ could not load the live classroom'); });
    },
    /* report(el, qid, label, correct, answer): first answer per question counts */
    report: function (elm, qid, label, correct, answer) {
      if (role !== 'student' || sent[qid]) return;
      sent[qid] = true;
      var sec = elm && elm.closest ? elm.closest('section') : null;
      var slide = sec ? Reveal.getIndices(sec).h : Reveal.getIndices().h;
      var a = { deck: B ? B.DECK : '', slide: slide, qid: qid, label: label, correct: !!correct, answer: String(answer == null ? '' : answer) };
      if (!me) { queued.push(a); return; }
      send(a);
    }
  };
  global.Live = Live;
})(window);
