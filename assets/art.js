// Curves are drawn in book coordinates. Each leaf meets both endpoints of the same spine.
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id),
    tau = 2 * Math.PI;
  const dark = () => document.documentElement.dataset.theme === 'dark';
  function random(seed) {
    return () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  }
  function gradient(ctx, x, y, X, Y, arr) {
    const g = ctx.createLinearGradient(x, y, X, Y);
    arr.forEach((color, i) => g.addColorStop(i / (arr.length - 1), color));
    return g;
  }
  function dot(ctx, x, y, r, c) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, tau);
    ctx.fillStyle = c;
    ctx.fill();
  }
  function stroke(ctx, c, w = 1) {
    ctx.lineWidth = w;
    ctx.strokeStyle = c;
    ctx.stroke();
  }
  function star(ctx, x, y, r, color) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r * 2.2);
    g.addColorStop(0, '#fff');
    g.addColorStop(0.2, color);
    g.addColorStop(1, color.slice(0, 7) + '00');
    dot(ctx, x, y, r * 2.2, g);
    ctx.beginPath();
    ctx.moveTo(x - r * 1.6, y);
    ctx.quadraticCurveTo(x, y, x, y - r * 2);
    ctx.quadraticCurveTo(x, y, x + r * 1.6, y);
    ctx.quadraticCurveTo(x, y, x, y + r * 2);
    ctx.quadraticCurveTo(x, y, x - r * 1.6, y);
    ctx.fillStyle = 'white';
    ctx.fill();
  }
  function book() {
    const c = $('book').getContext('2d'),
      rnd = random(402),
      night = dark();
    c.setTransform(2, 0, 0, 2, 0, 0);
    c.clearRect(0, 0, 880, 620);
    c.lineJoin = 'round';
    c.lineCap = 'round';
    // Soft pool of light, suspended below the pages.
    c.save();
    c.translate(443, 468);
    c.scale(1, 0.224);
    const halo = c.createRadialGradient(0, 0, 20, 0, 0, 356);
    ['#1646bd56', '#356af333', '#72a8ff13', '#8bbcff00'].forEach((a, i) => halo.addColorStop(i / 3, a));
    dot(c, 0, 0, 360, halo);
    c.restore();
    // Delicate paths connect the tips of the pages to the surrounding points.
    for (const [rot, rx, ry, alpha] of [
      [-0.341, 412, 156, 0.49],
      [0.262, 391, 162, 0.34],
      [-0.347, 415, 174, 0.21],
    ]) {
      c.save();
      c.translate(445, 316);
      c.rotate(rot);
      c.beginPath();
      c.ellipse(0, 0, rx, ry, 0, 0, tau);
      c.setLineDash(alpha < 0.3 ? [2, 6] : []);
      stroke(c, 'rgba(81,143,251,' + alpha + ')', 0.95);
      for (const t of [0.42, 1.26, 2, 2.82, 3.81, 4.27, 5.47, 6.15]) {
        let x = rx * Math.cos(t),
          y = ry * Math.sin(t);
        if (alpha > 0.3) {
          dot(c, x, y, 3.5, '#f9fcff');
          dot(c, x, y, rnd() * 2.3 + 1.5, '#477cff');
        }
      }
      c.restore();
    }
    for (let i = 0; i < 1000; i++) {
      const x = (rnd() + rnd() - 1) * 496,
        y = (rnd() + rnd() - 1) * 345;
      if (x * x + y * y < 160 * 160) continue;
      dot(c, 448 + x, 297 + y, 0.3 + rnd() ** 4 * 2.3, 'rgba(60,126,251,' + rnd() * 0.63 + ')');
    }
    for (const [x, y, r] of [
      [161, 218, 6],
      [692, 95, 5],
      [735, 452, 7],
      [295, 477, 4],
      [103, 334, 4],
      [355, 125, 4],
      [604, 232, 7],
      [498, 60, 4],
      [240, 120, 5],
      [799, 225, 4],
      [666, 481, 4],
    ]) {
      c.beginPath();
      c.moveTo(x - r, y);
      c.lineTo(x + r, y);
      c.moveTo(x, y - r);
      c.lineTo(x, y + r);
      stroke(c, '#6499ffcc', 1.35);
    }
    // A page is a family of cubic arcs from the binding (u=0) to its fore-edge (u=1).
    function pt(side, h, v, u, dy = 0) {
      const R = side > 0,
        z = Math.max(0, h),
        t = 1 - u;
      const sx = 422 + 13 * v,
        sy = 261 + 224 * v + dy;
      const W = (R ? 303 : 286) + (R ? 32 : 43) * v,
        H = R ? 1.08 : 0.94;
      const a = W * (0.32 - 0.145 * z),
        b = W * (0.61 - 0.12 * z),
        w = W * (1 - 0.223 * z ** 1.7);
      const e = -67 + (R ? -16 : -4) - v * 17 - H * (68 * z ** 1.6 + 12 * z);
      const L = -88 - z * 76 - v * 13,
        Ry = -91 - z * 105 - v * 24;
      return [
        sx + side * (3 * t * t * u * a + 3 * t * u * u * b + u * u * u * w),
        sy + 3 * t * t * u * L + 3 * t * u * u * Ry + u * u * u * e,
      ];
    }
    function line(path, side, h, v, dy, start, end, n = 32, move = true) {
      for (let i = 0; i <= n; i++) {
        let xy = pt(side, h, v, start + ((end - start) * i) / n, dy);
        if (!i && move) path.moveTo(...xy);
        else path.lineTo(...xy);
      }
    }
    function sheet(s, h, d, colors, alpha, edge, w = 1) {
      let g = gradient(c, 436, 0, 436 + s * (320 - 55 * h), -38, colors);
      const p = new Path2D();
      line(p, s, h, 0, d, 0, 1);
      line(p, s, h, 1, d, 1, 0, 32, false);
      p.closePath();
      c.globalAlpha = alpha;
      c.fillStyle = g;
      c.fill(p);
      c.globalAlpha = 1;
      c.strokeStyle = edge;
      c.lineWidth = w;
      c.stroke(p);
      return p;
    }
    for (const s of [-1, 1]) {
      c.save();
      c.translate(435, 430);
      c.scale(1.035, 1);
      c.translate(-435, -430);
      for (let d = 26; d >= 15; d -= 2)
        sheet(s, 0, d, ['#081e83', '#2045d9', '#143aec', '#2c76f9'], 1, '#2054eb', 1);
      sheet(s, 0, 13, ['#133bdd', '#276aff', '#74dfff', '#2c81ff'], 1, '#7bdfff', 1.8);
      c.restore();
      for (let i = 0; i < 15; i++) {
        const h = -0.4 + i * 0.045;
        sheet(
          s,
          h,
          13 - i * 1.83,
          ['#173dbe', '#488aff', '#5a95ff', '#145bff', '#6bcaff'],
          1,
          i % 3 ? '#97d7ff' : '#3460ed',
          1.25,
        );
      }
    }
    for (const s of [-1, 1]) {
      for (let i = 0; i < 14; i++) {
        let h = 0.2 + i * 0.045,
          dy = -14 - i * 0.74;
        const colors =
          i < 5
            ? ['#142bbd', '#2469fa', '#7ebeff', '#267dfa', '#3f85ff']
            : i < 9
              ? ['#204fea', '#74acff', '#c9eaff', '#659cff', '#3676fb']
              : ['#2958df', '#a5ccff', '#cff6ff', '#77b5ff', '#4a85ff'];
        sheet(s, h, dy, colors, i < 5 ? 0.95 : 0.77, i % 2 ? '#d7faff' : '#6cbaff', 1.4);
        for (let k = 0; k < 3; k++) {
          c.beginPath();
          line(c, s, h, 1 - (k + 1) * 0.013, dy, 0.02, 1);
          stroke(c, k === 0 ? '#1457ef92' : '#e4feff99', 0.88);
        }
      }
    }
    for (const s of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const h = 0.845 + i * 0.062,
          dy = -25 - i;
        const p = sheet(
          s,
          h,
          dy,
          ['#366ee6', '#a6d1ff', '#f0fcff', '#c0e0ff', '#69aaff'],
          0.66,
          '#5299ff',
          1.4,
        );
        c.save();
        c.clip(p);
        for (let j = 0; j < 60; j++) {
          c.beginPath();
          line(c, s, h, 1 - j * 0.0167, dy, 0, 1);
          stroke(c, j % 2 ? '#ecf8ff82' : '#5898ff4f', 0.8);
        }
        c.restore();
      }
      // Fine blue printing follows the curvature of the top leaf.
      let h = 0.985,
        dy = -27;
      const face = sheet(
        s,
        h,
        dy,
        ['#4984fa', '#b9d4ff', '#eef7ff', '#ffffff', '#e6f3ff'],
        0.96,
        '#72a8ff',
        1.25,
      );
      c.save();
      c.clip(face);
      for (let j = 0; j < 85; j++) {
        c.beginPath();
        line(c, s, h, j / 85, dy, 0.01, 1);
        stroke(c, '#ffffff69', 1);
      }
      for (let j = 0; j < 23; j++) {
        let v = 0.093 + j * 0.0354;
        if (j === 1 || j === 10 || j === 18) continue;
        let end = j === 0 || j === 9 || j === 17 || j === 22 ? 0.6 + 0.15 * rnd() : 0.87 + 0.03 * rnd();
        c.beginPath();
        line(c, s, h, v, dy, 0.142, end);
        stroke(c, j < 2 ? '#2a66efbf' : j === 9 || j === 21 ? '#3985fb86' : '#4e99fc81', j < 2 ? 4.5 : 1.38);
      }
      c.restore();
      c.beginPath();
      line(c, s, h, 1, dy, 0, 1);
      stroke(c, '#fff', 2.1);
    }
    // A rising stream of ink dots and fine paths, denser towards the binding.
    for (const s of [-1, 1]) {
      const right = s > 0,
        count = right ? 81 : 58;
      function curl(t, v) {
        const x = 430 + s * (t * (right ? 373 : 331) + (v - 0.5) * 22 * t);
        const y =
          341 +
          v * 118 -
          t * (right ? 277 : 235) -
          (right ? 52 : 74) * Math.sin(t * Math.PI * 1.24) -
          (right ? 46 : 44) * Math.sin(t * Math.PI * 2.02) * (0.84 - v * 0.53) -
          Math.sin(t * Math.PI * 0.88) * v * 44 +
          (right ? 12 : 35) * Math.pow(t, 3);
        return [x, y];
      }
      c.save();
      c.globalCompositeOperation = night ? 'screen' : 'source-over';
      for (let j = 0; j < count; j++) {
        const v = j / (count - 1);
        c.beginPath();
        for (let k = 0; k <= 95; k++) {
          const t = k / 95,
            [x, y] = curl(t, v);
          if (!k) c.moveTo(x, y);
          else c.lineTo(x, y);
        }
        let g = gradient(c, 430, 0, 430 + s * (right ? 368 : 329), 0, [
          '#e4ffff99',
          '#378cff55',
          '#3669f93c',
          '#6bcdff25',
          '#71acff00',
        ]);
        stroke(c, g, j % 6 === 0 ? 1.12 : 0.55);
        for (let k = 0; k < 89; k++) {
          const t = (k + rnd() * 0.35) / 90;
          if (rnd() < t * t * 0.91 + 0.02) continue;
          let [x, y] = curl(t, v),
            z = t ** 3;
          x += z * (rnd() - 0.3) * 84;
          y += z * (rnd() - 0.6) * 150;
          const a = (0.12 + 0.79 * rnd()) * (1 - 0.4 * t);
          dot(
            c,
            x,
            y,
            0.42 + rnd() ** 4 * 1.42,
            rnd() < 0.3 ? 'rgba(0,186,255,' + a + ')' : 'rgba(30,85,245,' + a + ')',
          );
        }
      }
      c.restore();
    }
    c.beginPath();
    c.moveTo(422, 235);
    c.lineTo(435, 458);
    stroke(c, '#b6edff', 2.4);
    for (const [x, y, r] of [
      [434, 445, 10],
      [421, 258, 9],
      [692, 297, 6],
      [167, 382, 6],
      [300, 159, 6],
      [588, 195, 8],
      [240, 291, 7],
      [674, 178, 6],
      [370, 328, 5],
    ])
      star(c, x, y, r, '#56bcff91');
  }
  function diagram() {
    const g = $('net').getContext('2d'),
      r = random(32);
    g.clearRect(0, 0, 920, 390);
    const nodes = [];
    for (let i = 0; i < 44; i++) {
      const a = i * 0.91,
        b = Math.sqrt(i / 44),
        x = 450 + 376 * b * Math.cos(a),
        y = 198 + 162 * b * Math.sin(a);
      nodes.push([x, y]);
    }
    for (const [x, y] of nodes) {
      for (const [a, b] of nodes) {
        if (Math.hypot(x - a, y - b) < 168) {
          g.beginPath();
          g.moveTo(x, y);
          g.lineTo(a, b);
          stroke(g, '#528ffb35', 1.2);
        }
      }
    }
    nodes.forEach(([x, y], i) => {
      if (i % 7 === 0) {
        dot(g, x, y, 28, '#4576fb18');
        dot(g, x, y, 18, '#a9ceff8a');
      }
      dot(g, x, y, i % 7 === 0 ? 10 : r() * 5 + 3, i % 7 === 0 ? '#2e61fa' : '#72a6ff');
    });
  }
  function covers() {
    document.querySelectorAll('.bookcard canvas').forEach((e, i) => {
      const g = e.getContext('2d'),
        w = e.width,
        h = e.height;
      const pal = [
        ['#0a2286', '#275eed', '#588aff'],
        ['#063958', '#106f85', '#48bdc9'],
        ['#23186d', '#5346bb', '#9c96fe'],
      ][i];
      g.fillStyle = gradient(g, 0, 0, w, h, pal);
      g.fillRect(0, 0, w, h);
      for (let j = 0; j < 98; j++) {
        const t = j / 97;
        g.beginPath();
        if (i === 0) {
          g.moveTo(-50, 280 - t * 130);
          g.bezierCurveTo(180, -80 + t * 375, 380, 500 - t * 630, 790, -15 + t * 315);
        } else if (i === 1) {
          g.ellipse(423 + 90 * Math.sin(t * tau), 182, 122 + 112 * t, 70 + 81 * t, Math.PI * t, 0, tau);
        } else {
          for (let k = 0; k < 760; k += 3) {
            const y = 180 + (32 + 130 * Math.cos(k / 110 + t)) * Math.sin(k / 60 + 2 * t) + 150 * (t - 0.5);
            g.lineTo(k, y);
          }
        }
        stroke(g, j % 10 === 0 ? '#efffffbb' : '#ecffff63', j % 10 === 0 ? 1.8 : 1);
      }
      const z = random(7);
      for (let k = 0; k < 190; k++) dot(g, z() * w, z() * h, z() * 1.85, '#e1faff9e');
    });
  }
  window.paintDeepRead = () => {
    book();
    diagram();
    covers();
  };
})();
