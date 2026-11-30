/* UACB-604 MiniShell: a small, safe Linux-like terminal that runs in the browser.
 *
 * Supports: pwd ls cd mkdir touch cp mv rm cat less head tail wc grep cut sort uniq
 *           echo tr rev awk(subset) chmod history clear help, ./script and bash script,
 *           pipes |, redirection > >>, globbing * ? [..], ~, . and ..
 * Everything happens in a virtual file system in memory: nothing touches the real computer.
 *
 * Core:  var sh = new MiniShell.Shell({ files: {'data/a.txt': '...'}, home: '/home/student', cwd: '~/project' });
 *        sh.run('ls -l | wc -l')  ->  { out: '...', err: '...', code: 0 }
 * UI:    MiniShell.mount(el, { files, cwd, tree: true, missions: [...], id, label, height })
 */
(function (global) {
  'use strict';

  // ---------- Virtual file system ----------
  function Dir() { return { type: 'dir', children: {}, mode: 0o755, mtime: Date.now() }; }
  function File(content) { return { type: 'file', content: content || '', mode: 0o644, mtime: Date.now() }; }

  function Shell(opts) {
    opts = opts || {};
    this.home = opts.home || '/home/student';
    this.user = opts.user || 'student';
    this.root = Dir();
    this.mkdirp('/tmp'); this.mkdirp('/usr/bin'); this.mkdirp(this.home);
    var base = opts.base || this.home + '/project';
    this.mkdirp(base);
    var files = opts.files || {};
    for (var p in files) {
      var abs = this.abs(p.charAt(0) === '/' ? p : base + '/' + p);
      if (p.slice(-1) === '/') { this.mkdirp(abs); continue; }
      this.mkdirp(dirname(abs));
      var f = File(files[p]);
      if (/\.sh$/.test(p)) f.mode = 0o644;
      this.lookup(dirname(abs)).children[basename(abs)] = f;
    }
    (opts.dirs || []).forEach(function (d) { this.mkdirp(this.abs(d.charAt(0) === '/' ? d : base + '/' + d)); }, this);
    this.cwd = this.abs(opts.cwd ? opts.cwd.replace(/^~/, this.home) : base);
    this.history = [];
    this.env = { HOME: this.home, USER: this.user, PATH: '/usr/local/bin:/usr/bin:/bin' };
  }

  function dirname(p) { var i = p.lastIndexOf('/'); return i <= 0 ? '/' : p.slice(0, i); }
  function basename(p) { return p.slice(p.lastIndexOf('/') + 1); }

  Shell.prototype.abs = function (p, from) {
    if (p === undefined || p === '') p = '.';
    p = p.replace(/^~(?=\/|$)/, this.home);
    var parts = (p.charAt(0) === '/' ? '' : (from || this.cwd) + '/') + p;
    var out = [];
    parts.split('/').forEach(function (s) {
      if (!s || s === '.') return;
      if (s === '..') out.pop(); else out.push(s);
    });
    return '/' + out.join('/');
  };
  Shell.prototype.lookup = function (abs) {
    var node = this.root;
    if (abs === '/') return node;
    var parts = abs.split('/').slice(1);
    for (var i = 0; i < parts.length; i++) {
      if (!node || node.type !== 'dir') return null;
      node = node.children[parts[i]];
    }
    return node || null;
  };
  Shell.prototype.mkdirp = function (abs) {
    var node = this.root;
    abs.split('/').slice(1).forEach(function (s) {
      if (!s) return;
      if (!node.children[s]) node.children[s] = Dir();
      node = node.children[s];
    });
    return node;
  };
  Shell.prototype.pretty = function (abs) {
    if (abs === this.home) return '~';
    if (abs.indexOf(this.home + '/') === 0) return '~' + abs.slice(this.home.length);
    return abs;
  };
  Shell.prototype.prompt = function () { return this.user + '@uacb604:' + this.pretty(this.cwd) + '$'; };

  // ---------- Tokenising ----------
  // Returns tokens with flags: {v: value, q: quoted?}. Operators | > >> are separate tokens.
  function tokenize(line) {
    var toks = [], cur = '', q = null, quoted = false, has = false;
    function push() { if (has) toks.push({ v: cur, q: quoted }); cur = ''; quoted = false; has = false; }
    for (var i = 0; i < line.length; i++) {
      var c = line[i];
      if (q) {
        if (c === q) { q = null; continue; }
        if (c === '\\' && q === '"' && i + 1 < line.length) { cur += line[++i]; continue; }
        cur += (q === "'" && c === '$') ? '\u0000' : c; continue;
      }
      if (c === "'" || c === '"') { q = c; quoted = true; has = true; continue; }
      if (c === '\\' && i + 1 < line.length) { cur += line[++i]; quoted = true; has = true; continue; }
      if (c === ' ' || c === '\t') { push(); continue; }
      if (c === '#' && !has) break;                                   // comment
      if (c === '|' && line[i + 1] === '|') { push(); toks.push({ op: '||' }); i++; continue; }
      if (c === '&' && line[i + 1] === '&') { push(); toks.push({ op: '&&' }); i++; continue; }
      if (c === '|' || c === ';') { push(); toks.push({ op: c }); continue; }
      if (c === '>') { push(); if (line[i + 1] === '>') { toks.push({ op: '>>' }); i++; } else toks.push({ op: '>' }); continue; }
      if (c === '<') { push(); toks.push({ op: '<' }); continue; }
      cur += c; has = true;
    }
    if (q) throw new Error('unexpected end of line: missing closing ' + q);
    push();
    return toks;
  }

  // Glob → RegExp for one path segment
  function globRe(seg) {
    var re = '';
    for (var i = 0; i < seg.length; i++) {
      var c = seg[i];
      if (c === '*') re += '[^/]*';
      else if (c === '?') re += '[^/]';
      else if (c === '[') {
        var j = seg.indexOf(']', i + 1);
        if (j < 0) { re += '\\['; continue; }
        var set = seg.slice(i + 1, j).replace(/^!/, '^');
        re += '[' + set.replace(/\\/g, '\\\\') + ']'; i = j;
      } else re += c.replace(/[.+^${}()|\\\/]/g, '\\$&');
    }
    return new RegExp('^' + re + '$');
  }
  function isGlob(s) { return /[*?[]/.test(s); }

  Shell.prototype.expand = function (tok) {
    var v = tok.v;
    if (!tok.q) v = v.replace(/^~(?=\/|$)/, this.home);
    v = v.replace(/\$(\w+)|\$\{(\w+)\}/g, function (m, a, b) { var k = a || b; return this.env[k] !== undefined ? this.env[k] : ''; }.bind(this));
    v = v.replace(/\u0000/g, '$');
    if (tok.q || !isGlob(v)) return [v];
    var absStart = v.charAt(0) === '/';
    var segs = v.split('/').filter(function (s, i) { return s !== '' || i === 0; });
    var results = [absStart ? '/' : ''];
    var self = this;
    segs.forEach(function (seg, k) {
      if (seg === '' && k === 0) return;
      var next = [];
      results.forEach(function (pre) {
        if (!isGlob(seg)) { next.push(pre + (pre && pre.slice(-1) !== '/' ? '/' : '') + seg); return; }
        var dirAbs = self.abs(pre || '.');
        var d = self.lookup(dirAbs);
        if (!d || d.type !== 'dir') return;
        var re = globRe(seg);
        Object.keys(d.children).sort().forEach(function (name) {
          if (name.charAt(0) === '.' && seg.charAt(0) !== '.') return;
          if (re.test(name)) next.push(pre + (pre && pre.slice(-1) !== '/' ? '/' : '') + name);
        });
      });
      results = next;
    });
    return results.length ? results : [v];   // bash leaves an unmatched glob as it is
  };

  // ---------- $( command ) and $(( arithmetic )) ----------
  Shell.prototype.substitute = function (line, depth) {
    var out = '', sq = false, i = 0, self = this;
    while (i < line.length) {
      var c = line[i];
      if (c === "'" ) { sq = !sq; out += c; i++; continue; }
      if (!sq && c === '$' && line[i + 1] === '(') {
        var arith = line[i + 2] === '(', start = i + (arith ? 3 : 2), d = arith ? 2 : 1, j = start;
        for (; j < line.length && d > 0; j++) { if (line[j] === '(') d++; else if (line[j] === ')') d--; }
        if (d > 0) throw new Error('unexpected end of line: missing )');
        var inner = line.slice(start, j - (arith ? 2 : 1));
        if (arith) {
          var expr = inner.replace(/\$?([A-Za-z_]\w*)/g, function (m, v) { var x = self.env[v]; return x === undefined || x === '' ? '0' : String(x).trim(); });
          if (!/^[\d\s+\-*\/%()]*$/.test(expr)) throw new Error('arithmetic: bad expression ' + inner);
          var val = Function('return (' + (expr.trim() || '0') + ')')();
          out += String(Math.trunc(val));
        } else {
          var r = self.run(inner, { noHistory: true, depth: (depth || 0) + 1 });
          out += r.out.replace(/\n+$/, '').replace(/\n/g, ' ');
        }
        i = j; continue;
      }
      out += c; i++;
    }
    return out;
  };

  // ---------- Running a line ----------
  Shell.prototype.run = function (line, opts) {
    opts = opts || {};
    line = (line || '').trim();
    if (!line) return { out: '', err: '', code: 0 };
    if (!opts.noHistory) this.history.push(line);
    if ((opts.depth || 0) > 8) return { out: '', err: 'bash: too deeply nested\n', code: 1 };
    // for VAR in WORDS; do BODY; done
    var fm = line.match(/^for\s+([A-Za-z_]\w*)\s+in\s+(.*?)\s*;\s*do\s+(.*?)\s*;?\s*done(?:\s*(>>?)\s*(\S+))?$/);
    if (fm) {
      var self0 = this, words = [], o = '', e = '', code0 = 0, n = 0;
      try { tokenize(this.substitute(fm[2], opts.depth)).forEach(function (t) { if (!t.op) words = words.concat(self0.expand(t)); }); }
      catch (ex) { return { out: '', err: 'bash: ' + ex.message + '\n', code: 2 }; }
      for (var w = 0; w < words.length; w++) {
        if (++n > 500) { e += 'bash: loop stopped after 500 rounds\n'; break; }
        this.env[fm[1]] = words[w];
        var rr = this.run(fm[3], { noHistory: true, depth: (opts.depth || 0) + 1 });
        o += rr.out; e += rr.err; code0 = rr.code;
      }
      if (fm[4]) {
        var abs = this.abs(this.expand({ v: fm[5] })[0]), par = this.lookup(dirname(abs));
        if (!par || par.type !== 'dir') return { out: '', err: e + 'bash: ' + fm[5] + ': No such file or directory\n', code: 1 };
        var ex = par.children[basename(abs)];
        if (fm[4] === '>>' && ex && ex.type === 'file') ex.content += o; else par.children[basename(abs)] = File(o);
        return { out: '', err: e, code: code0 };
      }
      return { out: o, err: e, code: code0 };
    }
    // NAME=value
    var am = line.match(/^([A-Za-z_]\w*)=(.*)$/);
    if (am && !/\s/.test(am[2].replace(/"[^"]*"|'[^']*'|\$\([^)]*\)+/g, ''))) {
      try {
        var v = am[2].charAt(0) === "'" ? am[2].slice(1, -1) : this.substitute(am[2], opts.depth).replace(/^"|"$/g, '');
        this.env[am[1]] = v;
      } catch (ex) { return { out: '', err: 'bash: ' + ex.message + '\n', code: 1 }; }
      return { out: '', err: '', code: 0 };
    }
    try { line = this.substitute(line, opts.depth); } catch (ex) { return { out: '', err: 'bash: ' + ex.message + '\n', code: 1 }; }
    var toks;
    try { toks = tokenize(line); } catch (e) { return { out: '', err: 'bash: ' + e.message, code: 2 }; }
    // split on ; && ||
    var chains = [], cur = [], ops = [];
    toks.forEach(function (t) {
      if (t.op === ';' || t.op === '&&' || t.op === '||') { chains.push(cur); ops.push(t.op); cur = []; }
      else cur.push(t);
    });
    chains.push(cur);
    var out = '', err = '', code = 0;
    for (var i = 0; i < chains.length; i++) {
      if (i > 0 && ((ops[i - 1] === '&&' && code !== 0) || (ops[i - 1] === '||' && code === 0))) continue;
      if (!chains[i].length) continue;
      var r = this.pipeline(chains[i], opts.depth || 0);
      out += r.out; err += r.err; code = r.code;
    }
    this.env['?'] = String(code);
    return { out: out, err: err, code: code };
  };

  Shell.prototype.pipeline = function (toks, depth) {
    var stages = [[]];
    toks.forEach(function (t) { if (t.op === '|') stages.push([]); else stages[stages.length - 1].push(t); });
    var input = null, err = '', code = 0, redir = null, inFile = null;
    // redirection on the last stage, input redirection on the first
    var last = stages[stages.length - 1];
    for (var i = 0; i < last.length; i++) {
      if (last[i].op === '>' || last[i].op === '>>') {
        if (!last[i + 1] || last[i + 1].op) return { out: '', err: 'bash: syntax error near unexpected token `newline\'\n', code: 2 };
        redir = { mode: last[i].op, path: this.expand(last[i + 1])[0] };
        last.splice(i, 2); i--;
      }
    }
    var first = stages[0];
    for (i = 0; i < first.length; i++) {
      if (first[i].op === '<') { inFile = first[i + 1] && this.expand(first[i + 1])[0]; first.splice(i, 2); i--; }
    }
    if (inFile) {
      var fr = this.readFile(inFile);
      if (fr.err) return { out: '', err: fr.err, code: 1 };
      input = fr.content;
    }
    for (var s = 0; s < stages.length; s++) {
      if (!stages[s].length) return { out: '', err: 'bash: syntax error near unexpected token `|\'\n', code: 2 };
      var args = [];
      var self = this;
      stages[s].forEach(function (t) { args = args.concat(self.expand(t)); });
      this.tty = s === stages.length - 1 && !redir;
      var r = this.exec(args, input, depth);
      this.tty = true;
      err += r.err || ''; code = r.code || 0; input = r.out || '';
    }
    if (redir) {
      var abs = this.abs(redir.path), par = this.lookup(dirname(abs));
      if (!par || par.type !== 'dir') return { out: '', err: err + 'bash: ' + redir.path + ': No such file or directory\n', code: 1 };
      var ex = par.children[basename(abs)];
      if (ex && ex.type === 'dir') return { out: '', err: err + 'bash: ' + redir.path + ': Is a directory\n', code: 1 };
      if (redir.mode === '>>' && ex) { ex.content += input; ex.mtime = Date.now(); }
      else { var nf = File(input); if (ex) nf.mode = ex.mode; par.children[basename(abs)] = nf; }
      return { out: '', err: err, code: code };
    }
    return { out: input || '', err: err, code: code };
  };

  Shell.prototype.readFile = function (p, cmd) {
    var n = this.lookup(this.abs(p));
    var who = (cmd ? cmd + ': ' : 'bash: ') + p;
    if (!n) return { err: who + ': No such file or directory\n' };
    if (n.type === 'dir') return { err: who + ': Is a directory\n' };
    return { content: n.content };
  };

  // Read files named in args, or stdin if none
  Shell.prototype.inputs = function (files, stdin, cmd) {
    var self = this, out = [], err = '';
    if (!files.length) return { texts: [stdin || ''], err: '' };
    files.forEach(function (f) {
      if (f === '-') { out.push(stdin || ''); return; }
      var r = self.readFile(f, cmd);
      if (r.err) err += r.err; else out.push(r.content);
    });
    return { texts: out, err: err };
  };

  function parseFlags(args, withValue) {
    // withValue: string of flag letters that take a value (e.g. 'nkdtf')
    var flags = {}, rest = [], i = 0;
    for (; i < args.length; i++) {
      var a = args[i];
      if (a === '--') { rest = rest.concat(args.slice(i + 1)); break; }
      if (/^-\d+$/.test(a)) { flags.n = a.slice(1); continue; }
      if (a.charAt(0) === '-' && a.length > 1 && !/^--/.test(a)) {
        for (var j = 1; j < a.length; j++) {
          var c = a[j];
          if (withValue && withValue.indexOf(c) >= 0) {
            flags[c] = a.slice(j + 1) || args[++i];
            break;
          }
          flags[c] = true;
        }
      } else if (/^--/.test(a)) { var kv = a.slice(2).split('='); flags[kv[0]] = kv.length > 1 ? kv[1] : true; }
      else rest.push(a);
    }
    return { f: flags, args: rest };
  }
  function lines(text) { if (!text) return []; var l = text.split('\n'); if (l[l.length - 1] === '') l.pop(); return l; }
  function join(ls) { return ls.length ? ls.join('\n') + '\n' : ''; }
  function modeStr(n) {
    var s = n.type === 'dir' ? 'd' : '-', m = n.mode;
    for (var k = 2; k >= 0; k--) {
      var b = (m >> (k * 3)) & 7;
      s += (b & 4 ? 'r' : '-') + (b & 2 ? 'w' : '-') + (b & 1 ? 'x' : '-');
    }
    return s;
  }
  function human(n) {
    if (n < 1024) return String(n);
    var u = ['K', 'M', 'G'], i = -1;
    do { n /= 1024; i++; } while (n >= 1024 && i < 2);
    return (n < 10 ? n.toFixed(1) : Math.round(n)) + u[i];
  }
  function sizeOf(n) {
    if (n.type === "file") return utf8len(n.content);
    return 4096;
  }
  function utf8len(s) { var b = 0; for (var i = 0; i < s.length; i++) { var c = s.charCodeAt(i); b += c < 128 ? 1 : c < 2048 ? 2 : 3; } return b; }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function dateStr(t) { var d = new Date(t); return MONTHS[d.getMonth()] + ' ' + String(d.getDate()).padStart(2, ' ') + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }

  // ---------- Commands ----------
  var CMDS = {};
  var HELP = {
    pwd: 'print working directory', ls: 'list files  (-l long, -a all, -h human sizes, -1 one per line)',
    cd: 'change directory  (cd .., cd ~, cd -)', mkdir: 'make directory  (-p: with parents)', touch: 'create an empty file',
    cp: 'copy  (-r for folders)', mv: 'move or rename', rm: 'remove  (-r folders)  — there is no recycle bin!',
    cat: 'print files', less: 'page through a file (here: same as cat)', head: 'first lines  (-n 5)', tail: 'last lines  (-n 5)',
    wc: 'count lines, words, characters  (-l -w -c)', grep: 'lines matching a pattern  (-c count, -v invert, -i ignore case, -n line numbers, -o only match)',
    cut: 'columns  (-f 1,3  -d ,  -c 1-10)', sort: 'sort lines  (-n numeric, -r reverse, -k 2 by column, -t sep, -u unique)',
    uniq: 'collapse repeated adjacent lines  (-c count)', echo: 'print text', tr: 'translate characters  (tr ACGT TGCA)',
    rev: 'reverse each line', awk: 'column programs, e.g. awk \'{print $1}\'  (a subset)', chmod: 'change permissions  (chmod 755 f, chmod +x f)',
    history: 'commands you typed', clear: 'clear the screen', bash: 'run a script: bash script.sh', help: 'this list'
  };

  CMDS.help = function () { return { out: Object.keys(HELP).map(function (k) { return ('  ' + k + '          ').slice(0, 10) + HELP[k]; }).join('\n') + '\n' }; };
  CMDS.man = function (args) { var k = args[0]; return HELP[k] ? { out: k + ': ' + HELP[k] + '\n' } : { err: 'No manual entry for ' + (k || '') + '\n', code: 16 }; };
  CMDS.pwd = function () { return { out: this.cwd + '\n' }; };
  CMDS.echo = function (args) { var n = args[0] === '-n'; if (n) args = args.slice(1); return { out: args.join(' ') + (n ? '' : '\n') }; };
  CMDS.clear = function () { return { out: '', clear: true }; };
  CMDS.history = function () { return { out: this.history.map(function (h, i) { return String(i + 1).padStart(5) + '  ' + h; }).join('\n') + '\n' }; };
  CMDS.whoami = function () { return { out: this.user + '\n' }; };
  CMDS.date = function () { return { out: new Date().toString() + '\n' }; };
  CMDS.which = function (args) {
    var out = '', code = 0;
    args.forEach(function (a) { if (CMDS[a]) out += '/usr/bin/' + a + '\n'; else code = 1; });
    return { out: out, code: code };
  };

  CMDS.cd = function (args) {
    var t = args[0];
    if (t === undefined) t = this.home;
    var dash = t === '-';
    if (dash) t = this.oldpwd || this.cwd;
    var abs = this.abs(t), n = this.lookup(abs);
    if (!n) return { err: 'bash: cd: ' + t + ': No such file or directory\n', code: 1 };
    if (n.type !== 'dir') return { err: 'bash: cd: ' + t + ': Not a directory\n', code: 1 };
    this.oldpwd = this.cwd; this.cwd = abs; return { out: dash ? abs + '\n' : '' };
  };
  CMDS.ls = function (args) {
    var p = parseFlags(args), self = this, out = [], err = '';
    var targets = p.args.length ? p.args : ['.'];
    var files = [], dirs = [];
    targets.forEach(function (t) {
      var n = self.lookup(self.abs(t));
      if (!n) { err += "ls: cannot access '" + t + "': No such file or directory\n"; return; }
      if (n.type === 'dir') dirs.push([t, n]); else files.push([t, n]);
    });
    function fmt(name, n) {
      var shown = name + (n.type === 'dir' && !p.f.l && self.tty !== false ? '/' : '');
      if (!p.f.l) return shown;
      var size = sizeOf(n);
      return modeStr(n) + ' 1 ' + self.user + ' ' + self.user + ' ' + (p.f.h ? human(size) : String(size)).padStart(6) + ' ' + dateStr(n.mtime) + ' ' + name;
    }
    function listing(n) {
      var names = Object.keys(n.children).sort(function (a, b) { return a.replace(/^\./, '').localeCompare(b.replace(/^\./, '')); });
      if (!p.f.a) names = names.filter(function (x) { return x.charAt(0) !== '.'; });
      var items = names.map(function (x) { return fmt(x, n.children[x]); });
      if (p.f.a) items = [fmt('.', n), fmt('..', n)].concat(items);
      if (p.f.l) { var tot = names.reduce(function (s, x) { return s + Math.ceil(sizeOf(n.children[x]) / 1024) * 4; }, 0); items.unshift('total ' + tot); }
      return items;
    }
    files.forEach(function (f) { out.push(fmt(f[0], f[1])); });
    dirs.forEach(function (d, i) {
      if (targets.length > 1) { if (out.length) out.push(''); out.push(d[0] + ':'); }
      out = out.concat(p.f.l || p.f['1'] || p.f.n === '1' || self.tty === false ? listing(d[1]) : [listing(d[1]).join('  ')].filter(function (x) { return x; }));
    });
    return { out: join(out), err: err, code: err ? 2 : 0 };
  };
  CMDS.mkdir = function (args) {
    var p = parseFlags(args), self = this, err = '';
    if (!p.args.length) return { err: 'mkdir: missing operand\n', code: 1 };
    p.args.forEach(function (d) {
      var abs = self.abs(d), par = self.lookup(dirname(abs));
      if (self.lookup(abs)) { if (!p.f.p) err += "mkdir: cannot create directory '" + d + "': File exists\n"; return; }
      if (!par) { if (p.f.p) { self.mkdirp(abs); return; } err += "mkdir: cannot create directory '" + d + "': No such file or directory\n"; return; }
      par.children[basename(abs)] = Dir();
    });
    return { err: err, code: err ? 1 : 0 };
  };
  CMDS.touch = function (args) {
    var self = this, err = '';
    args.forEach(function (f) {
      var abs = self.abs(f), par = self.lookup(dirname(abs));
      if (!par || par.type !== 'dir') { err += "touch: cannot touch '" + f + "': No such file or directory\n"; return; }
      var n = par.children[basename(abs)];
      if (n) n.mtime = Date.now(); else par.children[basename(abs)] = File('');
    });
    return { err: err, code: err ? 1 : 0 };
  };
  function clone(n) { var c = JSON.parse(JSON.stringify(n)); c.mtime = Date.now(); return c; }
  function cpmv(self, args, move) {
    var p = parseFlags(args), name = move ? 'mv' : 'cp';
    if (p.args.length < 2) return { err: name + ': missing file operand\n', code: 1 };
    var dest = p.args[p.args.length - 1], srcs = p.args.slice(0, -1), err = '';
    var dAbs = self.abs(dest), dNode = self.lookup(dAbs);
    if (srcs.length > 1 && (!dNode || dNode.type !== 'dir')) return { err: name + ": target '" + dest + "' is not a directory\n", code: 1 };
    srcs.forEach(function (s) {
      var sAbs = self.abs(s), sNode = self.lookup(sAbs);
      if (!sNode) { err += name + ": cannot stat '" + s + "': No such file or directory\n"; return; }
      if (sNode.type === 'dir' && !move && !p.f.r && !p.f.R) { err += "cp: -r not specified; omitting directory '" + s + "'\n"; return; }
      var tAbs = dNode && dNode.type === 'dir' ? dAbs + '/' + basename(sAbs) : dAbs;
      if ((tAbs + '/').indexOf(sAbs + '/') === 0) { err += name + ": cannot " + (move ? 'move' : 'copy') + " '" + s + "' into itself\n"; return; }
      var tPar = self.lookup(dirname(tAbs));
      if (!tPar || tPar.type !== 'dir') { err += name + ": cannot create '" + dest + "': No such file or directory\n"; return; }
      tPar.children[basename(tAbs)] = move ? sNode : clone(sNode);
      if (move) delete self.lookup(dirname(sAbs)).children[basename(sAbs)];
    });
    return { err: err, code: err ? 1 : 0 };
  }
  CMDS.cp = function (args) { return cpmv(this, args, false); };
  CMDS.mv = function (args) { return cpmv(this, args, true); };
  CMDS.rm = function (args) {
    var p = parseFlags(args), self = this, err = '';
    if (!p.args.length) return { err: 'rm: missing operand\n', code: 1 };
    p.args.forEach(function (f) {
      var abs = self.abs(f), n = self.lookup(abs);
      if (!n) { if (!p.f.f) err += "rm: cannot remove '" + f + "': No such file or directory\n"; return; }
      if (n.type === 'dir' && !p.f.r && !p.f.R) { err += "rm: cannot remove '" + f + "': Is a directory\n"; return; }
      if (abs === '/' || abs === self.home || (self.cwd + '/').indexOf(abs + '/') === 0) { err += "rm: refusing to remove '" + f + "' (you are inside it)\n"; return; }
      delete self.lookup(dirname(abs)).children[basename(abs)];
    });
    return { err: err, code: err ? 1 : 0 };
  };
  CMDS.rmdir = function (args) {
    var self = this, err = '';
    args.forEach(function (f) {
      var abs = self.abs(f), n = self.lookup(abs);
      if (!n || n.type !== 'dir') { err += "rmdir: failed to remove '" + f + "': No such directory\n"; return; }
      if (Object.keys(n.children).length) { err += "rmdir: failed to remove '" + f + "': Directory not empty\n"; return; }
      delete self.lookup(dirname(abs)).children[basename(abs)];
    });
    return { err: err, code: err ? 1 : 0 };
  };
  CMDS.cat = function (args, stdin) {
    var p = parseFlags(args), r = this.inputs(p.args, stdin, 'cat');
    var out = r.texts.join('');
    if (p.f.n) out = join(lines(out).map(function (l, i) { return String(i + 1).padStart(6) + '\t' + l; }));
    return { out: out, err: r.err, code: r.err ? 1 : 0 };
  };
  CMDS.less = CMDS.more = function (args, stdin) { return CMDS.cat.call(this, args, stdin); };
  function headTail(self, args, stdin, tail) {
    var p = parseFlags(args, 'nc'), n = p.f.n !== undefined ? String(p.f.n) : '10';
    var fromStart = tail && n.charAt(0) === '+';
    var k = parseInt(n.replace('+', ''), 10);
    if (isNaN(k)) return { err: (tail ? 'tail' : 'head') + ": invalid number of lines: '" + n + "'\n", code: 1 };
    var r = self.inputs(p.args, stdin, tail ? 'tail' : 'head'), out = '';
    r.texts.forEach(function (t, i) {
      if (p.args.length > 1) out += (i ? '\n' : '') + '==> ' + p.args[i] + ' <==\n';
      var ls = lines(t);
      out += join(tail ? (fromStart ? ls.slice(k - 1) : ls.slice(Math.max(0, ls.length - k))) : (k < 0 ? ls.slice(0, k) : ls.slice(0, k)));
    });
    return { out: out, err: r.err, code: r.err ? 1 : 0 };
  }
  CMDS.head = function (args, stdin) { return headTail(this, args, stdin, false); };
  CMDS.tail = function (args, stdin) { return headTail(this, args, stdin, true); };
  CMDS.wc = function (args, stdin) {
    var p = parseFlags(args), r = this.inputs(p.args, stdin, 'wc'), rows = [], tot = [0, 0, 0];
    var all = !p.f.l && !p.f.w && !p.f.c && !p.f.m;
    r.texts.forEach(function (t, i) {
      var l = (t.match(/\n/g) || []).length, w = (t.match(/\S+/g) || []).length, c = utf8len(t);
      tot[0] += l; tot[1] += w; tot[2] += c;
      rows.push([l, w, c, p.args[i] || '']);
    });
    if (p.args.length > 1) rows.push([tot[0], tot[1], tot[2], 'total']);
    var out = rows.map(function (x) {
      var cols = [];
      if (all || p.f.l) cols.push(x[0]); if (all || p.f.w) cols.push(x[1]); if (all || p.f.c || p.f.m) cols.push(x[2]);
      var nums = cols.map(function (v) { return cols.length > 1 || x[3] ? String(v).padStart(7) : String(v); }).join(' ');
      return (nums + (x[3] ? ' ' + x[3] : '')).replace(/^\s+(?=\d)/, cols.length === 1 && !x[3] ? '' : function (s) { return s; });
    });
    return { out: join(out), err: r.err, code: r.err ? 1 : 0 };
  };
  // Basic regex (grep default) → JS: + ? | ( ) { } are literal unless -E
  function toJsRegex(pat, extended) {
    if (extended) return pat;
    var out = '';
    for (var i = 0; i < pat.length; i++) {
      var c = pat[i];
      if (c === '\\' && i + 1 < pat.length) {
        var d = pat[i + 1];
        out += /[+?|(){}]/.test(d) ? d : '\\' + d; i++;
      } else if (/[+?|(){}]/.test(c)) out += '\\' + c;
      else out += c;
    }
    return out;
  }
  CMDS.grep = function (args, stdin) {
    var p = parseFlags(args, 'em');
    var pat = p.f.e !== undefined ? p.f.e : p.args.shift();
    if (pat === undefined) return { err: 'Usage: grep [OPTION]... PATTERNS [FILE]...\n', code: 2 };
    var re;
    try { re = new RegExp(p.f.F ? pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : toJsRegex(pat, p.f.E), (p.f.i ? 'i' : '') + (p.f.o ? 'g' : '')); }
    catch (e) { return { err: 'grep: invalid pattern\n', code: 2 }; }
    var r = this.inputs(p.args, stdin, 'grep'), out = [], count = 0, multi = p.args.length > 1;
    var max = p.f.m !== undefined ? parseInt(p.f.m, 10) : Infinity;
    r.texts.forEach(function (t, fi) {
      var c = 0;
      lines(t).some(function (l, li) {
        re.lastIndex = 0;
        var hit = re.test(l);
        if (hit === !!p.f.v) return false;
        c++; count++;
        if (!p.f.c) {
          var pre = (multi ? p.args[fi] + ':' : '') + (p.f.n ? (li + 1) + ':' : '');
          if (p.f.o && !p.f.v) { re.lastIndex = 0; (l.match(re) || []).forEach(function (m) { out.push(pre + m); }); }
          else out.push(pre + l);
        }
        return c >= max;
      });
      if (p.f.c) out.push((multi ? p.args[fi] + ':' : '') + c);
    });
    return { out: join(out), err: r.err, code: r.err ? 2 : (count ? 0 : 1) };
  };
  function parseList(spec) {   // "1,3-5,7-" → function(i) (1-based)
    var parts = String(spec).split(',').map(function (s) {
      var m = s.match(/^(\d*)-(\d*)$/);
      if (m) return [m[1] ? +m[1] : 1, m[2] ? +m[2] : Infinity];
      return [+s, +s];
    });
    return function (i) { return parts.some(function (r) { return i >= r[0] && i <= r[1]; }); };
  }
  CMDS.cut = function (args, stdin) {
    var p = parseFlags(args, 'fdc');
    if (p.f.f === undefined && p.f.c === undefined) return { err: 'cut: you must specify a list of bytes, characters, or fields\n', code: 1 };
    var d = p.f.d !== undefined ? p.f.d : '\t';
    if (d === '\\t') d = '\t';
    var r = this.inputs(p.args, stdin, 'cut'), out = [];
    r.texts.forEach(function (t) {
      lines(t).forEach(function (l) {
        if (p.f.c !== undefined) { var inC = parseList(p.f.c); out.push(l.split('').filter(function (ch, i) { return inC(i + 1); }).join('')); return; }
        var inF = parseList(p.f.f);
        if (l.indexOf(d) < 0) { if (!p.f.s) out.push(l); return; }
        out.push(l.split(d).filter(function (x, i) { return inF(i + 1); }).join(d));
      });
    });
    return { out: join(out), err: r.err, code: r.err ? 1 : 0 };
  };
  CMDS.sort = function (args, stdin) {
    var p = parseFlags(args, 'kto');
    var r = this.inputs(p.args, stdin, 'sort'), ls = [];
    r.texts.forEach(function (t) { ls = ls.concat(lines(t)); });
    var sep = p.f.t === '\\t' ? '\t' : p.f.t;
    var key = function (l) { return l; }, keyRev = false;
    if (p.f.k) {
      var k = parseInt(String(p.f.k), 10), ks = String(p.f.k).replace(/^[\d,.]+/, '').replace(/,\d+/, '');
      if (/n/.test(ks)) p.f.n = true;
      var keyRev = /r/.test(ks);
      key = function (l) {
        var f = sep !== undefined ? l.split(sep) : l.trim().split(/\s+/);
        return f[k - 1] !== undefined ? f[k - 1] : '';
      };
    }
    var num = function (s) { var m = String(s).trim().match(/^-?\d+(\.\d+)?/); return m ? parseFloat(m[0]) : 0; };
    var sg = keyRev ? -1 : 1;
    var cmp = p.f.n ? function (a, b) { return sg * (num(key(a)) - num(key(b))) || (a < b ? -1 : a > b ? 1 : 0); }
                    : function (a, b) { var x = key(a), y = key(b); return sg * (x < y ? -1 : x > y ? 1 : 0) || (a < b ? -1 : a > b ? 1 : 0); };
    ls.sort(cmp);
    if (p.f.r) ls.reverse();
    if (p.f.u) ls = ls.filter(function (l, i) { return i === 0 || cmp(l, ls[i - 1]) !== 0; });
    return { out: join(ls), err: r.err, code: r.err ? 2 : 0 };
  };
  CMDS.uniq = function (args, stdin) {
    var p = parseFlags(args), r = this.inputs(p.args.slice(0, 1), stdin, 'uniq'), out = [], prev = null, n = 0;
    function flush() {
      if (prev === null) return;
      if (p.f.d && n < 2) return; if (p.f.u && n > 1) return;
      out.push(p.f.c ? String(n).padStart(7) + ' ' + prev : prev);
    }
    lines(r.texts.join('')).forEach(function (l) { if (l === prev) n++; else { flush(); prev = l; n = 1; } });
    flush();
    return { out: join(out), err: r.err, code: r.err ? 1 : 0 };
  };
  CMDS.tr = function (args, stdin) {
    var p = parseFlags(args);
    function expandSet(s) { return s.replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/(.)-(.)/g, function (m, a, b) { var o = ''; for (var c = a.charCodeAt(0); c <= b.charCodeAt(0); c++) o += String.fromCharCode(c); return o; }); }
    var a = expandSet(p.args[0] || ''), b = expandSet(p.args[1] || '');
    var t = stdin || '';
    if (p.f.d) return { out: t.split('').filter(function (c) { return a.indexOf(c) < 0; }).join('') };
    if (!b) return { err: 'tr: missing operand\n', code: 1 };
    return { out: t.split('').map(function (c) { var i = a.indexOf(c); return i < 0 ? c : b[Math.min(i, b.length - 1)]; }).join('') };
  };
  CMDS.rev = function (args, stdin) { var r = this.inputs(args, stdin, 'rev'); return { out: join(lines(r.texts.join('')).map(function (l) { return l.split('').reverse().join(''); })), err: r.err }; };
  CMDS.seq = function (args) { var a = args.map(Number), lo = args.length > 1 ? a[0] : 1, hi = a[a.length - 1], o = []; for (var i = lo; i <= hi && o.length < 100000; i++) o.push(i); return { out: join(o.map(String)) }; };
  CMDS.chmod = function (args) {
    var spec = args[0], self = this, err = '';
    if (!spec || args.length < 2) return { err: 'chmod: missing operand\n', code: 1 };
    args.slice(1).forEach(function (f) {
      var n = self.lookup(self.abs(f));
      if (!n) { err += "chmod: cannot access '" + f + "': No such file or directory\n"; return; }
      if (/^[0-7]{3}$/.test(spec)) { n.mode = parseInt(spec, 8); return; }
      var m = spec.match(/^([ugoa]*)([+-=])([rwx]+)$/);
      if (!m) { err += "chmod: invalid mode: '" + spec + "'\n"; return; }
      var who = m[1] || 'a', bits = 0;
      if (m[3].indexOf('r') >= 0) bits |= 4; if (m[3].indexOf('w') >= 0) bits |= 2; if (m[3].indexOf('x') >= 0) bits |= 1;
      var mask = 0;
      if (/[ua]/.test(who)) mask |= bits << 6; if (/[ga]/.test(who)) mask |= bits << 3; if (/[oa]/.test(who)) mask |= bits;
      if (m[2] === '+') n.mode |= mask; else if (m[2] === '-') n.mode &= ~mask;
      else { var clear = 0; if (/[ua]/.test(who)) clear |= 7 << 6; if (/[ga]/.test(who)) clear |= 7 << 3; if (/[oa]/.test(who)) clear |= 7; n.mode = (n.mode & ~clear) | mask; }
    });
    return { err: err, code: err ? 1 : 0 };
  };
  CMDS.bash = CMDS.sh = function (args, stdin, depth) {
    if (!args.length) return { err: 'bash: interactive shells are not available here; give a script file\n', code: 1 };
    var r = this.readFile(args[0], 'bash');
    if (r.err) return { err: r.err, code: 127 };
    return this.script(r.content, args.slice(1), depth);
  };
  Shell.prototype.script = function (text, params, depth) {
    if (depth > 5) return { err: 'bash: too many nested scripts\n', code: 1 };
    var out = '', err = '', code = 0, self = this, saved = {};
    (params || []).forEach(function (v, i) { saved[i + 1] = self.env[i + 1]; self.env[i + 1] = v; });
    lines(text).forEach(function (l) {
      if (/^\s*(#|$)/.test(l)) return;
      var r = self.run(l, { noHistory: true, depth: (depth || 0) + 1 });
      out += r.out; err += r.err; code = r.code;
    });
    Object.keys(saved).forEach(function (k) { self.env[k] = saved[k]; });
    return { out: out, err: err, code: code };
  };

  // ---------- awk (a teaching subset) ----------
  // Supports: patterns and {actions}, BEGIN/END, $0..$NF, NR, NF, FS via -F, variables,
  // arithmetic, comparisons, && || !, print a, b, length(), ~ /regex/, printf with %s %d %f.
  CMDS.awk = function (args, stdin) {
    var p = parseFlags(args, 'Fv');
    var prog = p.args.shift();
    if (!prog) return { err: 'usage: awk [-F sep] \'program\' [file ...]\n', code: 2 };
    var FS = p.f.F === undefined ? null : (p.f.F === '\\t' || p.f.F === 't' ? '\t' : p.f.F);
    var r = this.inputs(p.args, stdin, 'awk');
    if (r.err) return { err: r.err, code: 2 };
    var rules;
    try { rules = compileAwk(prog); } catch (e) { return { err: 'awk: syntax error: ' + e.message + '\n', code: 2 }; }
    var V = {}, out = [], line;
    if (p.f.v) { var kv = String(p.f.v).split('='); V[kv[0]] = autoNum(kv.slice(1).join('=').replace(/\\t/g, '\t')); }
    var F = function (i) {
      i = Math.floor(Number(i));
      if (i === 0) return autoNum(line);
      var f = FS === null ? line.trim().split(/\s+/) : line.split(FS);
      return autoNum(f[i - 1] === undefined ? '' : f[i - 1]);
    };
    var NFf = function () { return line === '' ? 0 : (FS === null ? line.trim().split(/\s+/).length : line.split(FS).length); };
    var env = {
      F: F, NFn: NFf, V: V,
      P: function () { var o = V.OFS === undefined || V.OFS === 0 ? ' ' : String(V.OFS).replace(/\\t/g, '\t'); out.push(Array.prototype.slice.call(arguments).map(fmtNum).join(o)); },
      PF: function (fmt) { var a = Array.prototype.slice.call(arguments, 1), i = 0;
        out.push(String(fmt).replace(/%(-?\d*)(\.\d+)?([sdfi%])/g, function (m, w, pr, t) {
          if (t === '%') return '%'; var v = a[i++];
          var s = t === 'd' || t === 'i' ? String(Math.trunc(Number(v) || 0)) : t === 'f' ? (Number(v) || 0).toFixed(pr ? +pr.slice(1) : 6) : String(v);
          var wn = parseInt(w, 10); if (wn) s = wn < 0 ? s.padEnd(-wn) : s.padStart(wn); return s;
        }).replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\n$/, '')); },
      LEN: function (s) { return String(s === undefined ? line : s).length; },
      M: function (s, re) { return new RegExp(re).test(String(s)); },
      I: function (x) { return Math.trunc(Number(x)); },
      SUBSTR: function (s, a, b) { s = String(s); return b === undefined ? s.substr(a - 1) : s.substr(a - 1, b); }
    };
    var allLines = [];
    r.texts.forEach(function (t) { allLines = allLines.concat(lines(t)); });
    try {
      rules.filter(function (x) { return x.begin; }).forEach(function (x) { x.fn(env, 0); });
      var steps = 0;
      allLines.forEach(function (l, i) {
        line = l; V.NR = i + 1;
        rules.forEach(function (x) { if (!x.begin && !x.end && x.fn(env, i + 1) === 'next') return; });
        if (++steps > 200000) throw new Error('too many steps');
      });
      line = allLines.length ? allLines[allLines.length - 1] : '';
      V.NR = allLines.length;
      rules.filter(function (x) { return x.end; }).forEach(function (x) { x.fn(env, allLines.length); });
    } catch (e) { return { out: join(out), err: 'awk: ' + e.message + '\n', code: 2 }; }
    return { out: join(out), code: 0 };
  };
  function autoNum(s) { return /^\s*-?\d+(\.\d+)?([eE][-+]?\d+)?\s*$/.test(s) ? Number(s) : s; }
  function fmtNum(v) { if (typeof v === 'number') { if (Number.isInteger(v)) return String(v); return String(+v.toPrecision(6)); } return v === undefined ? '' : String(v); }
  function compileAwk(src) {
    // split into  [pattern] { action }  rules
    var rules = [], i = 0;
    src = src.trim();
    while (i < src.length) {
      while (i < src.length && /\s|;/.test(src[i])) i++;
      if (i >= src.length) break;
      var pat = '';
      while (i < src.length && src[i] !== '{') pat += src[i++];
      var act = null;
      if (src[i] === '{') {
        var depth = 0, j = i;
        for (; j < src.length; j++) {
          if (src[j] === '"') { j++; while (j < src.length && src[j] !== '"') { if (src[j] === '\\') j++; j++; } continue; }
          if (src[j] === '{') depth++;
          if (src[j] === '}') { depth--; if (!depth) break; }
        }
        if (depth) throw new Error('missing }');
        act = src.slice(i + 1, j); i = j + 1;
      }
      pat = pat.trim();
      rules.push({ begin: pat === 'BEGIN', end: pat === 'END', fn: buildRule(pat === 'BEGIN' || pat === 'END' ? '' : pat, act) });
    }
    if (!rules.length) throw new Error('empty program');
    return rules;
  }
  var AWK_RESERVED = { if: 1, else: 1, for: 1, while: 1, in: 1, next: 1, return: 1, print: 1, printf: 1, length: 1, substr: 1, int: 1, NF: 1, BEGIN: 1, END: 1 };
  function awkExpr(s) {
    // protect strings and /regex/
    var lits = [];
    s = s.replace(/"(?:[^"\\]|\\.)*"/g, function (m) { lits.push(m); return '\u0001' + (lits.length - 1) + '\u0001'; });
    s = s.replace(/(^|[~(,!&|]\s*)\/((?:[^\/\\]|\\.)+)\//g, function (m, pre, re) { lits.push(JSON.stringify(re)); return pre + '\u0002' + (lits.length - 1) + '\u0002'; });
    s = s.replace(/\$NF\b/g, 'F(NFn())').replace(/\$\(([^)]+)\)/g, 'F($1)').replace(/\$(\d+)/g, 'F($1)').replace(/\$([A-Za-z_]\w*)/g, 'F(V.$1)');
    s = s.replace(/\blength\s*\(/g, 'LEN(').replace(/\blength\b(?!\s*\()/g, 'LEN()').replace(/\bsubstr\s*\(/g, 'SUBSTR(').replace(/\bint\s*\(/g, 'I(');
    s = s.replace(/\bNF\b/g, 'NFn()');
    s = s.replace(/([^=!<>~])~\s*\u0002(\d+)\u0002/g, '$1 /*~*/ \u0003$2\u0003').replace(/!~\s*\u0002(\d+)\u0002/g, ' !~ \u0003$1\u0003');
    // variables → V.name
    s = s.replace(/(^|[^.\w\u0001\u0002\u0003])([A-Za-z_]\w*)\b(?!\s*\()/g, function (m, pre, name) {
      if (AWK_RESERVED[name] || /^(F|NFn|LEN|SUBSTR|I|P|PF|M|V|true|false)$/.test(name)) return m;
      return pre + 'V.' + name;
    });
    // x ~ re   →   M(x, re)
    s = s.replace(/([\w.()\[\]$]+)\s*\/\*~\*\/\s*\u0003(\d+)\u0003/g, function (m, x, k) { return 'M(' + x + ',' + lits[k] + ')'; });
    s = s.replace(/([\w.()\[\]$]+)\s*!~\s*\u0003(\d+)\u0003/g, function (m, x, k) { return '!M(' + x + ',' + lits[k] + ')'; });
    s = s.replace(/\u0002(\d+)\u0002/g, function (m, k) { return 'M(F(0),' + lits[k] + ')'; });
    s = s.replace(/\u0001(\d+)\u0001/g, function (m, k) { return lits[k]; });
    return s;
  }
  function buildRule(pat, act) {
    var body = '';
    if (act === null) act = 'print';
    act.split(/;|\n/).forEach(function (stmt) {
      stmt = stmt.trim();
      if (!stmt) return;
      var m;
      if (stmt === 'next') { body += 'return "next";'; return; }
      if ((m = stmt.match(/^print\s*(.*)$/)) && !/^printf\b/.test(stmt)) {
        var a = m[1].trim();
        body += a ? 'P(' + splitArgs(a).map(awkExpr).join(',') + ');' : 'P(F(0));';
        return;
      }
      if ((m = stmt.match(/^printf\s*\(?(.*?)\)?$/))) { body += 'PF(' + splitArgs(m[1]).map(awkExpr).join(',') + ');'; return; }
      if ((m = stmt.match(/^if\s*\((.*)\)\s*(.*)$/))) { body += 'if(' + awkExpr(m[1]) + '){' + buildRule('', m[2]).body + '}'; return; }
      var e = awkExpr(stmt);
      // uninitialised variables start at 0
      e.replace(/V\.(\w+)/g, function (x, n) { body += 'if(V.' + n + '===undefined)V.' + n + '=0;'; });
      body += e + ';';
    });
    var test = pat ? 'if(!(' + awkExpr(pat) + '))return;' : '';
    var fn = new Function('E', 'NRarg', 'var F=E.F,NFn=E.NFn,V=E.V,P=E.P,PF=E.PF,LEN=E.LEN,M=E.M,I=E.I,SUBSTR=E.SUBSTR;' + test + body);
    fn.body = body;
    return fn;
  }
  function splitArgs(s) {
    var out = [], cur = '', depth = 0, q = false;
    for (var i = 0; i < s.length; i++) {
      var c = s[i];
      if (c === '"' && s[i - 1] !== '\\') q = !q;
      if (!q && c === '(') depth++; if (!q && c === ')') depth--;
      if (!q && !depth && c === ',') { out.push(cur.trim()); cur = ''; continue; }
      cur += c;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  // ---------- exec ----------
  Shell.prototype.exec = function (args, stdin, depth) {
    var name = args[0], rest = args.slice(1);
    if (/^(\.\/|\/|~\/)/.test(name) || (name.indexOf('/') > 0)) {          // run a script by path
      var n = this.lookup(this.abs(name));
      if (!n) return { err: 'bash: ' + name + ': No such file or directory\n', code: 127 };
      if (n.type === 'dir') return { err: 'bash: ' + name + ': Is a directory\n', code: 126 };
      if (!(n.mode & 0o100)) return { err: 'bash: ' + name + ': Permission denied\n', code: 126 };
      return this.script(n.content, rest, depth);
    }
    var f = CMDS[name];
    if (!f) {
      var near = Object.keys(CMDS).filter(function (k) { return lev(k, name) <= 1; })[0];
      return { err: name + ': command not found' + (near ? " (did you mean '" + near + "'?)" : '') + '\n', code: 127 };
    }
    var r = f.call(this, rest, stdin, depth) || {};
    if (r.clear) this.wantClear = true;
    return { out: r.out || '', err: r.err || '', code: r.code || 0 };
  };
  function lev(a, b) {
    if (Math.abs(a.length - b.length) > 1) return 2;
    var m = [], i, j;
    for (i = 0; i <= a.length; i++) { m[i] = [i]; }
    for (j = 0; j <= b.length; j++) m[0][j] = j;
    for (i = 1; i <= a.length; i++) for (j = 1; j <= b.length; j++)
      m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return m[a.length][b.length];
  }
  Shell.prototype.complete = function (word) {
    var dir = word.lastIndexOf('/') >= 0 ? word.slice(0, word.lastIndexOf('/') + 1) : '';
    var stem = word.slice(dir.length), n = this.lookup(this.abs(dir || '.'));
    if (!n || n.type !== 'dir') return [];
    return Object.keys(n.children).filter(function (k) { return k.indexOf(stem) === 0 && (stem.charAt(0) === '.' || k.charAt(0) !== '.'); })
      .map(function (k) { return dir + k + (n.children[k].type === 'dir' ? '/' : ''); });
  };

  // ---------- UI ----------
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  function mount(el, opts) {
    opts = opts || {};
    var sh = new Shell(opts);
    var maxLines = opts.maxLines || 300;
    el.classList.add('msh-wrap');
    el.innerHTML = (opts.missions ? '<div class="msh-mission"></div>' : '') +
      '<div class="msh-main"><div class="msh" tabindex="-1"><div class="msh-out"></div>' +
      '<div class="msh-line"><span class="msh-prompt"></span><input class="msh-in" spellcheck="false" autocomplete="off" autocapitalize="off"></div></div>' +
      (opts.tree ? '<div class="msh-tree"></div>' : '') + '</div>';
    var term = el.querySelector('.msh'), outEl = el.querySelector('.msh-out'), inp = el.querySelector('.msh-in');
    var promptEl = el.querySelector('.msh-prompt'), treeEl = el.querySelector('.msh-tree'), missEl = el.querySelector('.msh-mission');
    if (opts.height) { term.style.height = opts.height; if (treeEl) treeEl.style.height = opts.height; }
    var hpos = 0, mi = 0, done = {};
    function print(html) { outEl.insertAdjacentHTML('beforeend', html); term.scrollTop = term.scrollHeight; }
    function showPrompt() { promptEl.textContent = sh.prompt(); }
    function renderTree() {
      if (!treeEl) return;
      var html = '';
      function walk(node, name, absP, depth) {
        var here = absP === sh.cwd;
        html += '<div class="msh-node' + (here ? ' here' : '') + (node.type === 'dir' ? ' dir' : '') + '" style="padding-left:' + (depth * 14) + 'px">' +
          (node.type === 'dir' ? '📁 ' : '📄 ') + esc(name) + (here ? ' <span class="msh-you">← you are here</span>' : '') + '</div>';
        if (node.type === 'dir') Object.keys(node.children).sort().forEach(function (k) {
          if (k.charAt(0) === '.') return;
          walk(node.children[k], k, (absP === '/' ? '' : absP) + '/' + k, depth + 1);
        });
      }
      var top = opts.treeRoot ? sh.abs(opts.treeRoot) : sh.home;
      walk(sh.lookup(top), top, top, 0);
      treeEl.innerHTML = html;
    }
    function renderMission() {
      if (!missEl) return;
      var ms = opts.missions;
      if (mi >= ms.length) {
        missEl.innerHTML = '<b>🎉 All ' + ms.length + ' missions done!</b> Keep exploring, or type <code>help</code>.';
        return;
      }
      missEl.innerHTML = '<span class="msh-mn">Mission ' + (mi + 1) + ' of ' + ms.length + '</span> ' + ms[mi].text +
        ' <button class="msh-hint">hint</button> <button class="msh-skip">skip</button><div class="msh-hinttext"></div>';
      missEl.querySelector('.msh-hint').onclick = function () { missEl.querySelector('.msh-hinttext').innerHTML = ms[mi].hint || ''; inp.focus(); };
      missEl.querySelector('.msh-skip').onclick = function () {
        if (global.CG && !done[mi]) global.CG.report(el, (opts.id || 'shell') + '-' + mi, (opts.label || 'Shell mission') + ' ' + (mi + 1), false, 'skipped');
        done[mi] = true; mi++; renderMission(); inp.focus();
      };
    }
    function checkMission(line, res) {
      if (!opts.missions || mi >= opts.missions.length) return;
      var m = opts.missions[mi], ok = false;
      try { ok = m.check(sh, line, res); } catch (e) { ok = false; }
      if (ok) {
        if (global.CG && !done[mi]) global.CG.report(el, (opts.id || 'shell') + '-' + mi, (opts.label || 'Shell mission') + ' ' + (mi + 1), true, line);
        done[mi] = true;
        print('<div class="msh-ok">✓ Mission ' + (mi + 1) + ' done' + (m.done ? ': ' + m.done : '') + '</div>');
        mi++; renderMission();
      }
    }
    function submit() {
      var line = inp.value;
      print('<div><span class="msh-prompt">' + esc(sh.prompt()) + '</span> ' + esc(line) + '</div>');
      inp.value = '';
      var res = sh.run(line);
      if (sh.wantClear) { outEl.innerHTML = ''; sh.wantClear = false; }
      var o = res.out, ls = o.split('\n');
      if (ls.length > maxLines + 1) o = ls.slice(0, maxLines).join('\n') + '\n… (' + (ls.length - 1 - maxLines) + ' more lines; try head or less)\n';
      if (o) print('<pre class="msh-o">' + esc(o) + '</pre>');
      if (res.err) print('<pre class="msh-e">' + esc(res.err) + '</pre>');
      hpos = sh.history.length;
      showPrompt(); renderTree();
      checkMission(line, res);
      if (opts.onRun) opts.onRun(sh, line, res);
    }
    inp.addEventListener('keydown', function (e) {
      e.stopPropagation();                               // keep reveal.js from changing slides
      if (e.key === 'Enter') { e.preventDefault(); submit(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (hpos > 0) { hpos--; inp.value = sh.history[hpos]; } }
      else if (e.key === 'ArrowDown') { e.preventDefault(); if (hpos < sh.history.length) { hpos++; inp.value = sh.history[hpos] || ''; } }
      else if (e.key === 'Tab') {
        e.preventDefault();
        var v = inp.value, k = v.lastIndexOf(' ') + 1, word = v.slice(k), c = sh.complete(word);
        if (c.length === 1) inp.value = v.slice(0, k) + c[0];
        else if (c.length > 1) {
          var pre = c.reduce(function (a, b) { var i = 0; while (i < a.length && a[i] === b[i]) i++; return a.slice(0, i); });
          if (pre.length > word.length) inp.value = v.slice(0, k) + pre;
          else print('<pre class="msh-o">' + esc(c.join('  ')) + '</pre>');
        }
      } else if (e.key === 'l' && e.ctrlKey) { e.preventDefault(); outEl.innerHTML = ''; }
      else if (e.key === 'c' && e.ctrlKey) { e.preventDefault(); print('<div><span class="msh-prompt">' + esc(sh.prompt()) + '</span> ' + esc(inp.value) + '^C</div>'); inp.value = ''; }
    });
    inp.addEventListener('keyup', function (e) { e.stopPropagation(); });
    term.addEventListener('click', function () { if (!window.getSelection().toString()) inp.focus(); });
    if (opts.welcome !== false) print('<div class="msh-dim">' + (opts.welcome || 'A practice terminal: real files, nothing on your computer is touched. Type <b>help</b> for commands, ↑ for history, Tab to complete.') + '</div>');
    (opts.preload || []).forEach(function (l) { inp.value = l; submit(); });
    showPrompt(); renderTree(); renderMission();
    return { shell: sh, el: el, run: function (l) { inp.value = l; submit(); } };
  }

  var api = { Shell: Shell, mount: mount, tokenize: tokenize, globRe: globRe };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.MiniShell = api;
})(typeof window !== 'undefined' ? window : this);
