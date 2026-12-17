/* UACB-604 live classroom: connection layer shared by the slides, the join page and the teacher page.
 *
 * Two interchangeable backends:
 *   'cloud'  : Firebase Realtime Database (used on GitHub Pages). Every device connects out to Google,
 *              so it works on campus Wi-Fi that blocks device-to-device traffic.
 *   'server' : classroom/server.py on the teacher's laptop (the offline backup).
 * Chosen by ?backend=cloud|server, otherwise by host: *.github.io → cloud, anything else → server.
 * ?emulator=1 points the cloud backend at a local Firebase emulator (for testing only).
 */
(function (global) {
  'use strict';
  var SDK = 'https://www.gstatic.com/firebasejs/13.3.0/';
  var params = new URLSearchParams(location.search);
  var STORE = 'uacb604-student', MODE = 'uacb604-backend';

  // ---------------------------------------------------------------- where am I?
  // BASE = the site root that holds index.html, unitNN/ and classroom/ (e.g. /UACB604-Computational-Genomics/ on Pages)
  var path = location.pathname;
  var m = path.match(/^(.*?\/)(unit\d+\/|classroom\/|slides\/)/);
  var BASE = m ? m[1] : path.replace(/[^\/]*$/, '');
  var DECK = (path.match(/(unit\d+\/[^\/]+\.html)$/) || [])[1] || null;
  // slides uploaded as PDF by a teacher: slides/view.html?deck=ID is the lecture "slides/ID"
  if (/slides\/view\.html$/.test(path) && /^[a-z0-9]{6,24}$/.test(params.get('deck') || '')) DECK = 'slides/' + params.get('deck');

  var backend = params.get('backend');
  try { if (!backend) backend = sessionStorage.getItem(MODE); } catch (e) {}
  if (!backend) backend = /\.github\.io$/.test(location.hostname) ? 'cloud' : 'server';
  var emulator = params.get('emulator') === '1';
  try { if (!emulator) emulator = sessionStorage.getItem(MODE + '-emu') === '1'; } catch (e) {}
  try { sessionStorage.setItem(MODE, backend); if (emulator) sessionStorage.setItem(MODE + '-emu', '1'); } catch (e) {}

  function extra() { return emulator ? '&emulator=1' : ''; }
  function url(rel, query) {
    var d = /^slides\/([a-z0-9]{6,24})$/.exec(rel);
    if (d) return BASE + 'slides/view.html?deck=' + d[1] + (query ? '&' + query : '');
    return BASE + rel + (query ? '?' + query : '');
  }
  // Firebase keys cannot contain . # $ [ ] / : encode reversibly ( . -> ,  / -> |  others -> _ )
  function key(s) { return String(s).replace(/\./g, ',').replace(/\//g, '|').replace(/[#$\[\]]/g, '_'); }
  function unkey(s) { return String(s).replace(/,/g, '.').replace(/\|/g, '/'); }
  function loadMe() { try { return JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) { return null; } }
  function saveMe(v) { try { localStorage.setItem(STORE, JSON.stringify(v)); } catch (e) {} }
  function forgetMe() { try { localStorage.removeItem(STORE); } catch (e) {} }
  function script(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = function () { rej(new Error('Could not load ' + src)); };
      document.head.appendChild(s);
    });
  }

  // Build the results the projector shows (same shape as server.py's results_for)
  function summarise(students, answers, deck, slide) {
    var questions = {}, order = [], board = {};
    answers.filter(function (a) { return a.deck === deck && (slide == null || a.slide === slide); })
      .sort(function (a, b) { return a.time - b.time; })
      .forEach(function (a) {
        if (!questions[a.qid]) { questions[a.qid] = { qid: a.qid, label: a.label, right: [], wrong: [] }; order.push(a.qid); }
        (a.correct ? questions[a.qid].right : questions[a.qid].wrong).push(a.name);
        var b = board[a.sid] || (board[a.sid] = { name: a.name, correct: 0, attempted: 0 });
        b.attempted++; if (a.correct) b.correct++;
      });
    var ranked = Object.keys(board).map(function (k) { return board[k]; })
      .sort(function (x, y) { return y.correct - x.correct || x.attempted - y.attempted || x.name.toLowerCase().localeCompare(y.name.toLowerCase()); });
    return { students: students, questions: order.map(function (q) { return questions[q]; }), board: ranked };
  }

  // ================================================================ server backend (classroom/server.py)
  function ServerBackend() {
    var teacherKey = params.get('key') || '';
    function post(p, body) {
      return fetch(url(p), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        .then(function (r) { return r.json().then(function (j) { j._status = r.status; return j; }); });
    }
    function get(p) { return fetch(url(p)).then(function (r) { return r.json(); }); }
    function events(cb, onerr) {
      var es = new EventSource(url('api/events'));
      es.onopen = function () { onerr && onerr(false); };
      es.onerror = function () { onerr && onerr(true); };
      es.onmessage = function (ev) { cb(JSON.parse(ev.data)); };
      return function () { es.close(); };
    }
    return {
      kind: 'server', BASE: BASE, DECK: DECK,
      // --- student
      me: function () {
        var me = loadMe();
        if (!me || !me.id) return Promise.resolve(null);
        return get('api/whoami?id=' + encodeURIComponent(me.id)).then(function (r) { return r.ok ? me : null; });
      },
      savedName: function () { var me = loadMe(); return me && me.name || ''; },
      join: function (name) {
        return post('api/join', { name: name }).then(function (r) {
          if (r.error) throw new Error(r.error);
          var me = { id: r.id, name: r.name }; saveMe(me); return me;
        });
      },
      changeName: function () { forgetMe(); return Promise.resolve(); },
      onState: function (cb, onerr) { return events(function (s) { cb(s.deck ? s : null); }, onerr); },
      answer: function (me, rec) {
        return post('api/answer', Object.assign({ id: me.id }, rec)).then(function (r) {
          if (r._status === 401) throw new Error('not-joined');
        });
      },
      focus: function (me, f) { return post('api/focus', Object.assign({ id: me.id }, f)).catch(function () {}); },
      // --- teacher
      teacher: function () {
        return get('api/info?key=' + encodeURIComponent(teacherKey)).then(function (info) {
          if (info.error) throw new Error('Wrong or missing teacher key. Use the teacher link printed by the server.');
          return { name: 'teacher', joinUrl: info.url + '/', dataNote: 'Saved automatically to ' + info.data_file };
        });
      },
      teacherQuery: function () { return 'role=teacher&key=' + encodeURIComponent(teacherKey); },
      setState: function (s) {
        return post('api/state', Object.assign({ key: teacherKey }, s)).then(function (r) { if (r._status === 403) throw new Error('wrong teacher key'); });
      },
      onCounts: function (cb, onerr) { return events(function (s) { cb({ joined: s.joined, answered: s.answered, away: s.away || 0 }); }, onerr); },
      results: function (deck, slide) {
        return get('api/results?key=' + encodeURIComponent(teacherKey) + '&deck=' + encodeURIComponent(deck) + (slide == null ? '' : '&slide=' + slide));
      },
      roster: function (cb) {
        function pull() { get('api/roster?key=' + encodeURIComponent(teacherKey)).then(function (r) { if (r.people) cb(r.people); }).catch(function () {}); }
        pull(); var t = setInterval(pull, 3000); return function () { clearInterval(t); };
      },
      exportUrl: function (what) { return url('api/export' + (what === 'attendance' ? '_attendance' : '') + '.csv?key=' + encodeURIComponent(teacherKey)); },
      clear: function () { return post('api/clear', { key: teacherKey }); }
    };
  }

  // ================================================================ cloud backend (Firebase)
  function CloudBackend() {
    var app, auth, db, sv, ready, session = null;
    function init() {
      if (ready) return ready;
      var cfg = global.UACB_FIREBASE || {};
      if (emulator) cfg = { apiKey: 'demo-key', authDomain: 'localhost', projectId: 'demo-uacb604', databaseURL: 'http://127.0.0.1:9000?ns=demo-uacb604' };
      if (!cfg.apiKey) return (ready = Promise.reject(new Error('The cloud classroom is not set up yet (assets/js/firebase-config.js).')));
      ready = script(SDK + 'firebase-app-compat.js')
        .then(function () { return Promise.all([script(SDK + 'firebase-auth-compat.js'), script(SDK + 'firebase-database-compat.js')]); })
        .then(function () {
          app = global.firebase.initializeApp(cfg);
          auth = app.auth(); db = app.database();
          if (emulator) { auth.useEmulator('http://127.0.0.1:9099', { disableWarnings: true }); db.useEmulator('127.0.0.1', 9000); }
          sv = global.firebase.database.ServerValue.TIMESTAMP;
          return new Promise(function (res) { var off = auth.onAuthStateChanged(function (u) { off(); res(u); }); });
        });
      return ready;
    }
    var currentInfo = null;
    function currentSession() {
      return db.ref('current').get().then(function (s) { currentInfo = s.exists() ? s.val() : null; session = currentInfo ? currentInfo.session : null; return session; });
    }
    function denied(e) { return /permission/i.test(e && e.message || ''); }
    // admin = may read the teacher list; teacher = has an entry in it; otherwise ask for access
    function roleOf(u) {
      return db.ref('teachers').get().then(function () { return 'admin'; }, function () {
        return db.ref('teachers/' + u.uid).get().then(function (s) { return s.exists() ? 'teacher' : null; }, function () { return null; });
      }).then(function (role) {
        if (role) return role;
        return db.ref('requests/' + u.uid).set({ name: (u.displayName || u.email || 'Teacher').slice(0, 80), email: (u.email || '').slice(0, 120), at: sv })
          .then(function () { return 'pending'; }, function (e) { if (denied(e)) return 'setup'; throw e; });
      });
    }
    function anon() { return auth.currentUser ? Promise.resolve(auth.currentUser) : auth.signInAnonymously().then(function (c) { return c.user; }); }
    function S(p) { return db.ref('sessions/' + session + (p ? '/' + p : '')); }

    return {
      kind: 'cloud', BASE: BASE, DECK: DECK,
      // --- student
      me: function () {
        return init().then(anon).then(currentSession).then(function (sid) {
          if (!sid) return null;
          return S('students/' + auth.currentUser.uid).get().then(function (s) {
            return s.exists() ? { id: auth.currentUser.uid, name: s.val().name } : null;
          });
        });
      },
      savedName: function () { var me = loadMe(); return me && me.name || ''; },
      join: function (name) {
        name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
        if (name.length < 2) return Promise.reject(new Error('Please enter your name'));
        return init().then(anon).then(currentSession).then(function (sid) {
          if (!sid) throw new Error('Your teacher has not started the class yet. Wait a moment and try again.');
          return S('students/' + auth.currentUser.uid).set({ name: name, joined: sv });
        }).then(function () { var me = { id: auth.currentUser.uid, name: name }; saveMe(me); return me; });
      },
      changeName: function () {   // shared lab computers: a fresh identity for the next student
        forgetMe();
        return init().then(function () { return auth.signOut(); });
      },
      onState: function (cb, onerr) {
        var off = function () {};
        init().then(anon).then(function () {
          var cur = db.ref('current'), stateRef = null, stateCb = null;
          var curCb = cur.on('value', function (s) {
            var sid = s.exists() ? s.val().session : null;
            if (stateRef) stateRef.off('value', stateCb);
            session = sid;
            if (!sid) { cb(null); return; }
            stateRef = S('state');
            stateCb = stateRef.on('value', function (st) { cb(st.exists() ? Object.assign({ session: sid }, st.val()) : { session: sid }); }, function () { onerr && onerr(true); });
          }, function () { onerr && onerr(true); });
          db.ref('.info/connected').on('value', function (c) { onerr && onerr(!c.val()); });
          off = function () { cur.off('value', curCb); if (stateRef) stateRef.off('value', stateCb); };
        }).catch(function () { onerr && onerr(true); });
        return function () { off(); };
      },
      answer: function (me, rec) {
        return init().then(function () {
          return S('answers/' + me.id + '/' + key(rec.deck) + '/' + key(rec.qid)).set({
            slide: rec.slide, label: String(rec.label).slice(0, 200), correct: !!rec.correct, answer: String(rec.answer).slice(0, 200), time: sv
          });
        }).catch(function (e) {
          if (/permission/i.test(e && e.message)) return;   // already answered (first answer is locked by the rules)
          throw e;
        });
      },
      focus: function (me, f) {   // f = increments: { away: 0|1, awayMs: ms to add, now: away right now }
        return init().then(function () {
          var inc = global.firebase.database.ServerValue.increment;
          return S('focus/' + me.id).update({ away: inc(f.away), awayMs: inc(Math.round(f.awayMs)), now: !!f.now });
        }).catch(function () {});
      },
      // --- teacher
      teacher: function (interactive) {
        return init().then(function (u) {
          if (u && !u.isAnonymous) return u;
          if (!interactive) throw new Error('Sign in as the teacher on the teacher page first.');
          if (emulator) {
            var who = params.get('as') || 'teacher';
            var tok = JSON.stringify({ sub: 'emulator-' + who, email: who + '@example.com', email_verified: true, name: who.charAt(0).toUpperCase() + who.slice(1) });
            return auth.signInWithCredential(global.firebase.auth.GoogleAuthProvider.credential(tok)).then(function (c) { return c.user; });
          }
          return auth.signInWithPopup(new global.firebase.auth.GoogleAuthProvider()).then(function (c) { return c.user; });
        }).then(function (u) {
          var role;
          return roleOf(u).then(function (r) {
            role = r;
            if (role === 'setup') { session = null; currentInfo = null; return; }   // fresh project: rules not installed yet
            return currentSession();
          }).then(function () {
            return { name: u.displayName || u.email || 'teacher', email: u.email || '', uid: u.uid, role: role,
              joinUrl: location.origin + BASE + 'classroom/join.html', session: session, current: currentInfo,
              mine: !!(currentInfo && currentInfo.owner === u.uid) };
          });
        });
      },
      signOutTeacher: function () { return init().then(function () { return auth.signOut(); }); },
      startSession: function () {   // the signed-in teacher becomes the owner of a new class session
        var d = new Date(), p = function (n) { return String(n).padStart(2, '0'); };
        var u = auth.currentUser;
        var sid = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '_' + u.uid.slice(0, 6);
        var nm = (u.displayName || u.email || 'Teacher').slice(0, 80);
        return init().then(function () { return db.ref('sessions/' + sid + '/owner').set(u.uid); })
          .then(function () { return db.ref('classes/' + u.uid + '/' + sid).set({ started: sv, name: nm }); })
          .then(function () { return db.ref('current').set({ session: sid, started: sv, owner: u.uid, ownerName: (u.displayName || u.email || 'Teacher').slice(0, 80) }); })
          .then(function () { session = sid; return currentSession(); }).then(function () { return sid; });
      },
      current: function () { return currentInfo; },
      // end the running class: students stop following; its records stay. Any approved teacher may, because
      // teachers often close the tab without ending. `expected` = the class shown on screen when they clicked.
      endSession: function (expected) {
        return init().then(currentSession).then(function () {
          var c = currentInfo; if (!c) return null;
          if (expected && c.session !== expected) throw new Error('Another class has started in the meantime (' + c.ownerName + '). Nothing was ended');
          return db.ref('classes/' + c.owner + '/' + c.session + '/ended').set(sv).catch(function () {})   // first: allowed only while it is current
            .then(function () { return db.ref('current').remove(); })
            .then(function () { currentInfo = null; session = null; return c.session; });
        });
      },
      // keep the teacher page up to date when a class starts or ends elsewhere
      watchCurrent: function (cb) {
        var r = db.ref('current'), h = r.on('value', function (s) { currentInfo = s.exists() ? s.val() : null; session = currentInfo ? currentInfo.session : null; cb(currentInfo); });
        return function () { r.off('value', h); };
      },
      // my classes (admin: everyone's), newest first: [{sid, started, name, owner}]
      classes: function (all) {
        var u = auth.currentUser, ref = db.ref(all ? 'classes' : 'classes/' + u.uid);
        return ref.get().then(function (s) {
          var v = s.val() || {}, out = [];
          var add = function (owner, m) { Object.keys(m || {}).forEach(function (sid) { out.push({ sid: sid, started: m[sid].started, ended: m[sid].ended || null, name: m[sid].name, owner: owner }); }); };
          if (all) Object.keys(v).forEach(function (o) { add(o, v[o]); }); else add(u.uid, v);
          return out.sort(function (a, b) { return b.started - a.started; });
        });
      },
      // --- admin: approve and remove teachers
      watchTeachers: function (cb) {
        var t = db.ref('teachers'), r = db.ref('requests'), data = { teachers: {}, requests: {} };
        var h1 = t.on('value', function (s) { data.teachers = s.val() || {}; cb(data); });
        var h2 = r.on('value', function (s) { data.requests = s.val() || {}; cb(data); });
        return function () { t.off('value', h1); r.off('value', h2); };
      },
      approve: function (uid, name, email) {
        return db.ref('teachers/' + uid).set({ name: String(name).slice(0, 80), email: String(email || '').slice(0, 120), added: sv })
          .then(function () { return db.ref('requests/' + uid).remove(); });
      },
      dismiss: function (uid) { return db.ref('requests/' + uid).remove(); },
      removeTeacher: function (uid) { return db.ref('teachers/' + uid).remove(); },
      // which lectures the course home page shows: key "1,1" for lecture 1.1, "d-ID" for an uploaded deck
      watchVisible: function (cb) {
        var r = db.ref('visible'), h = r.on('value', function (s) { cb(s.val() || {}); });
        return function () { r.off('value', h); };
      },
      setVisible: function (k, on) { return db.ref('visible/' + k).set(!!on); },
      // slides uploaded as PDF: details under decks/ID, one image per slide under deckSlides/ID/i
      watchDecks: function (cb) {
        var r = db.ref('decks'), h = r.on('value', function (s) { cb(s.val() || {}); });
        return function () { r.off('value', h); };
      },
      uploadDeck: function (meta, images, progress) {
        var u = auth.currentUser, id = (Date.now().toString(36) + Math.random().toString(36).slice(2, 6)).slice(0, 12);
        var d = { title: meta.title, unit: +meta.unit, num: meta.num || '', owner: u.uid, ownerName: (u.displayName || u.email || 'Teacher').slice(0, 80), n: images.length, created: sv };
        var chain = db.ref('decks/' + id).set(d);
        images.forEach(function (img, i) {
          chain = chain.then(function () { return db.ref('deckSlides/' + id + '/' + i).set(img); }).then(function () { progress && progress(i + 1, images.length); });
        });
        return chain.then(function () { return id; }, function (e) {   // undo a half upload
          return db.ref('deckSlides/' + id).remove().catch(function () {}).then(function () { return db.ref('decks/' + id).remove().catch(function () {}); }).then(function () { throw e; });
        });
      },
      // corrected slides: upload the new PDF first, keep title, unit and visibility, then remove the old one
      replaceDeck: function (id, old, wasVisible, images, progress) {
        var self = this;
        return this.uploadDeck({ title: old.title, unit: old.unit, num: old.num }, images, progress).then(function (nid) {
          return (wasVisible ? self.setVisible('d-' + nid, true) : Promise.resolve()).then(function () { return self.deleteDeck(id); }).then(function () { return nid; });
        });
      },
      deckImages: function (id, n) {   // all slides of an uploaded deck, in order
        return db.ref('deckSlides/' + id).get().then(function (s) {
          var m = s.val() || {}, out = []; for (var i = 0; i < n; i++) out.push(m[i]); return out;
        });
      },
      deleteDeck: function (id) {
        return db.ref('visible/d-' + id).remove().catch(function () {})
          .then(function () { return db.ref('deckSlides/' + id).remove(); })
          .then(function () { return db.ref('decks/' + id).remove(); });
      },
      session: function () { return session; },
      teacherQuery: function () { return 'role=teacher' + extra(); },
      setState: function (s) {
        return init().then(function () { if (!session) return currentSession(); }).then(function () {
          if (!session) throw new Error('no class session: start one on the teacher page');
          return S('state').set({ deck: s.deck, h: s.h, v: s.v || 0, f: s.f == null ? -1 : s.f, at: sv });
        });
      },
      // one listener on the whole session feeds the chip, the roster and the results
      _snap: null,
      watch: function (cb, onerr) {
        var self = this, ref = null, h = null;
        init().then(function () { return session ? session : currentSession(); }).then(function () {
          if (!session) { cb(null); return; }
          ref = S(); h = ref.on('value', function (s) { self._snap = s.val() || {}; cb(self._snap); }, function (e) { onerr && onerr(e); });
        });
        return function () { if (ref) ref.off('value', h); };
      },
      flatten: function (snap) {
        var students = snap.students || {}, out = [];
        Object.keys(snap.answers || {}).forEach(function (uid) {
          var decks = snap.answers[uid];
          Object.keys(decks).forEach(function (dk) {
            Object.keys(decks[dk]).forEach(function (qk) {
              var a = decks[dk][qk];
              out.push({ sid: uid, name: (students[uid] || {}).name || '?', deck: unkey(dk),
                qid: unkey(qk), slide: a.slide, label: a.label, correct: a.correct, answer: a.answer, time: a.time });
            });
          });
        });
        return out;
      },
      counts: function (snap, deck, h) {
        var students = snap.students || {}, focus = snap.focus || {}, answered = 0;
        Object.keys(snap.answers || {}).forEach(function (uid) {
          var d = (snap.answers[uid] || {})[key(deck)] || {};
          if (Object.keys(d).some(function (q) { return d[q].slide === h; })) answered++;
        });
        return { joined: Object.keys(students).length, answered: answered,
          away: Object.keys(focus).filter(function (u) { return focus[u].now; }).length };
      },
      onCounts: function (cb, onerr) {
        var self = this;
        return this.watch(function (snap) {
          if (!snap) return;
          var st = snap.state || {};
          cb(self.counts(snap, st.deck || DECK, st.h || 0));
        }, onerr);
      },
      results: function (deck, slide) {
        var self = this;
        return init().then(function () { return S().get(); }).then(function (s) {
          var snap = s.val() || {};
          return summarise(Object.keys(snap.students || {}).length, self.flatten(snap), deck, slide);
        });
      },
      roster: function (cb) {
        return this.watch(function (snap) {
          if (!snap) { cb([]); return; }
          var st = snap.students || {}, fo = snap.focus || {};
          cb(Object.keys(st).map(function (u) {
            var f = fo[u] || {};
            return { name: st[u].name, away: f.away || 0, awayMs: f.awayMs || 0, now: !!f.now };
          }).sort(function (a, b) { return a.name.toLowerCase().localeCompare(b.name.toLowerCase()); }));
        });
      },
      exportRows: function (what, sid) {
        var self = this;
        return init().then(function () { return db.ref('sessions/' + (sid || session)).get(); }).then(function (s) {
          var snap = s.val() || {};
          if (what === 'attendance') {
            var st = snap.students || {}, fo = snap.focus || {};
            return [['name', 'joined', 'times_left_slides', 'seconds_away']].concat(Object.keys(st).map(function (u) {
              var f = fo[u] || {};
              return [st[u].name, new Date(st[u].joined).toISOString(), f.away || 0, Math.round((f.awayMs || 0) / 1000)];
            }));
          }
          return [['time', 'name', 'lecture', 'slide', 'question', 'label', 'correct', 'answer']].concat(
            self.flatten(snap).sort(function (a, b) { return a.time - b.time; }).map(function (a) {
              return [new Date(a.time).toISOString(), a.name, a.deck, a.slide + 1, a.qid, a.label, a.correct ? 1 : 0, a.answer];
            }));
        });
      },
      clear: function () { return this.startSession(); },
      deleteSession: function (sid, owner) {   // remove a class's names, answers and away times from Firebase
        sid = sid || session; owner = owner || auth.currentUser.uid;
        return init().then(function () { return db.ref('sessions/' + sid).remove(); })
          .then(function () { return db.ref('classes/' + owner + '/' + sid).remove(); }).then(function () { return sid; });
      }
    };
  }

  var B = backend === 'cloud' ? CloudBackend() : ServerBackend();
  B.url = url; B.extra = extra; B.emulator = emulator; B.summarise = summarise;
  B.studentDeckUrl = function (deck) { return url(deck, 'role=student' + extra()); };
  B.joinUrl = function () { return url('classroom/join.html', emulator ? 'emulator=1' : ''); };
  global.LiveBackend = B;
})(window);
