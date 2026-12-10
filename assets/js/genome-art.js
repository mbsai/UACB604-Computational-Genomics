/* Small drawings made of real sequence for the course site (home, join and teacher pages).
 * PHIX = the first 240 bases of the phage phiX174 genome (NCBI NC_001422.1), the genome used in Unit 2 and 3.
 * Base colours match the slides: A green, C blue, G amber, T red. */
(function (global) {
  var PHIX = 'GAGTTTTATCGCTTCCATGACGCAGAAGTTAACACTTTCGGATATTTCTGATGAGTCGAAAAATTATCTTGATAAAGCAGGAATTACTACTGCTTGTTTACGAATTAAATCGAAGTGGACTGCTGGCGGAAAATGAGAAAATTCGACCTATCCTTGCGCAGCTCGAGAAGCTCTTACTTTGCGACCTTTCGCCATCAACTAACGATTCTGTCAAAAACTGACGCGTTGGATGAGGAGAAG';
  var COMP = { A: 'T', T: 'A', C: 'G', G: 'C' };
  function span(c) { return '<span class="nt-' + c + '">' + c + '</span>'; }

  // a one-line strip of sequence: <div class="seqstrip" data-seq="40"></div>
  function strips() {
    document.querySelectorAll('[data-seq]').forEach(function (el) {
      var n = +el.getAttribute('data-seq') || 48, from = +el.getAttribute('data-from') || 0;
      el.innerHTML = PHIX.slice(from, from + n).split('').map(span).join('');
      el.setAttribute('aria-hidden', 'true');
    });
  }

  // a double helix drawn in letters: one base pair per row, the back strand fainter and smaller
  function helix(el) {
    var rows = 30, W = 300, H = 444, cx = W / 2, R = 96, top = 18, step = (H - 2 * top) / (rows - 1), turn = 0.4;
    var NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H); svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'The first ' + rows + ' base pairs of the phiX174 genome drawn as a DNA double helix');
    var rungs = '', back = '', front = '';
    for (var i = 0; i < rows; i++) {
      var th = i * turn + 0.6, y = top + i * step, s = Math.sin(th), d = Math.cos(th), b = PHIX[i], c = COMP[b];
      var x1 = cx + R * s, x2 = cx - R * s;
      rungs += '<line x1="' + x1.toFixed(1) + '" y1="' + y.toFixed(1) + '" x2="' + x2.toFixed(1) + '" y2="' + y.toFixed(1) + '" />';
      [[x1, b, d], [x2, c, -d]].forEach(function (p) {
        var depth = (p[2] + 1) / 2, size = 13 + 9 * depth, op = 0.25 + 0.75 * depth;
        var t = '<text x="' + p[0].toFixed(1) + '" y="' + (y + size * 0.36).toFixed(1) + '" font-size="' + size.toFixed(1) + '" fill-opacity="' + op.toFixed(2) +
          '" class="nt-' + p[1] + '" text-anchor="middle">' + p[1] + '</text>';
        if (p[2] >= 0) front += t; else back += t;
      });
    }
    svg.innerHTML = '<g class="rungs">' + rungs + '</g><g>' + back + '</g><g font-weight="500">' + front + '</g>';
    el.insertBefore(svg, el.firstChild);
  }

  global.GenomeArt = { PHIX: PHIX, strips: strips, helix: helix };
  document.addEventListener('DOMContentLoaded', function () {
    strips();
    document.querySelectorAll('[data-helix]').forEach(helix);
  });
})(window);
