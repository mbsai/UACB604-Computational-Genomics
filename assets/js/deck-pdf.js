/* Build a PDF in the browser from uploaded slides (one JPEG per slide, stored in Firebase).
 * No library: a PDF page can hold a JPEG as it is. DeckPdf.save('Title.pdf', ['data:image/jpeg;base64,...', ...]) */
(function (global) {
  function bytes(dataUrl) {
    if (!/^data:image\/jpeg;base64,/.test(dataUrl || '')) throw new Error('a slide is missing or not a JPEG');
    var b = atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), a = new Uint8Array(b.length);
    for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
    return a;
  }
  function size(a) {   // width and height from the JPEG's start-of-frame marker
    for (var i = 2; i + 9 < a.length;) {
      if (a[i] !== 0xFF) { i++; continue; }
      var m = a[i + 1];
      if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { h: a[i + 5] * 256 + a[i + 6], w: a[i + 7] * 256 + a[i + 8], gray: a[i + 9] === 1 };
      i += 2 + a[i + 2] * 256 + a[i + 3];
    }
    throw new Error('unreadable slide image');
  }
  function build(images) {
    var parts = [], pos = 0, at = [], enc = new TextEncoder();
    function put(x) { var u = typeof x === 'string' ? enc.encode(x) : x; parts.push(u); pos += u.length; }
    function obj(n, head, stream) {
      at[n] = pos; put(n + ' 0 obj\n' + head + '\n');
      if (stream) { put('stream\n'); put(stream); put('\nendstream\n'); }
      put('endobj\n');
    }
    put('%PDF-1.4\n');
    var kids = images.map(function (_, i) { return (3 + i * 3) + ' 0 R'; }).join(' ');
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, '<< /Type /Pages /Count ' + images.length + ' /Kids [' + kids + '] >>');
    images.forEach(function (d, i) {
      var a = bytes(d), s = size(a), W = 960, H = Math.round(960 * s.h / s.w), p = 3 + i * 3;
      var draw = enc.encode('q ' + W + ' 0 0 ' + H + ' 0 0 cm /S Do Q');
      obj(p, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + W + ' ' + H + '] /Resources << /XObject << /S ' + (p + 1) + ' 0 R >> >> /Contents ' + (p + 2) + ' 0 R >>');
      obj(p + 1, '<< /Type /XObject /Subtype /Image /Width ' + s.w + ' /Height ' + s.h + ' /ColorSpace /Device' + (s.gray ? 'Gray' : 'RGB') + ' /BitsPerComponent 8 /Filter /DCTDecode /Length ' + a.length + ' >>', a);
      obj(p + 2, '<< /Length ' + draw.length + ' >>', draw);
    });
    var start = pos, n = 3 + images.length * 3;
    put('xref\n0 ' + n + '\n0000000000 65535 f \n');
    for (var k = 1; k < n; k++) put(String(at[k]).padStart(10, '0') + ' 00000 n \n');
    put('trailer\n<< /Size ' + n + ' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n');
    return new Blob(parts, { type: 'application/pdf' });
  }
  function save(name, images) {
    var a = document.createElement('a'), u = URL.createObjectURL(build(images));
    a.href = u; a.download = name.replace(/[\\\/:*?"<>|]+/g, ' ').trim(); document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(u); }, 60000);
  }
  global.DeckPdf = { build: build, save: save };
})(window);
