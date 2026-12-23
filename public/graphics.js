const shell = (body) =>
  `<svg class="machine-diagram" viewBox="0 0 520 230" role="img" aria-label="Instrument diagram with sensor points" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="metal" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#506d80"/><stop offset=".5" stop-color="#263f52"/><stop offset="1" stop-color="#122d3d"/></linearGradient><linearGradient id="teal" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#69e8d6"/><stop offset="1" stop-color="#168d8d"/></linearGradient><filter id="glow"><feGaussianBlur stdDeviation="4"/></filter></defs>${body}</svg>`;

const point = (x, y, label, tx, ty, halo = '#31d2bf', core = '#72f7e4', border = '#3b9b97', bg = '#103b44', text = '#d1fff8') =>
  `<g class="diagram-sensor"><circle cx="${x}" cy="${y}" r="11" fill="${halo}" opacity=".25"/><circle cx="${x}" cy="${y}" r="5" fill="${core}" stroke="#e2e8f0" stroke-width="1.2"/><path d="M${x + 6} ${y - 6} L${tx} ${ty + 11}" fill="none" stroke="${core}" stroke-width="1"/><rect x="${tx}" y="${ty}" width="${Math.max(82, label.length * 6.2 + 16)}" height="22" rx="4" fill="${bg}" stroke="${border}"/><text x="${tx + 8}" y="${ty + 15}" fill="${text}" font-size="10" font-family="Arial">${label}</text></g>`;

// ISA-101 muted palette: neutral slate normally, amber/red strictly for exceptions
function pjmPalette(loadMw) {
  if (typeof loadMw === 'number' && Number.isFinite(loadMw)) {
    if (loadMw >= 55000) {
      return {
        line: '#ef5350',
        flow: '#ff8a80',
        halo: '#ef5350',
        core: '#ff8a80',
        border: '#c62828',
        bg: '#3b1518',
        text: '#ffebee',
        status: 'CRITICAL',
        tag: `LOAD ${Math.round(loadMw).toLocaleString()} MW · CRIT`,
      };
    }
    if (loadMw >= 48000) {
      return {
        line: '#f59e0b',
        flow: '#fde68a',
        halo: '#f59e0b',
        core: '#fcd34d',
        border: '#b45309',
        bg: '#36270e',
        text: '#fef3c7',
        status: 'HIGH',
        tag: `LOAD ${Math.round(loadMw).toLocaleString()} MW · HIGH`,
      };
    }
    return {
      line: '#94a3b8',
      flow: '#cbd5e1',
      halo: '#64748b',
      core: '#cbd5e1',
      border: '#475569',
      bg: '#162235',
      text: '#e2e8f0',
      status: 'NORMAL',
      tag: `LOAD ${Math.round(loadMw).toLocaleString()} MW`,
    };
  }
  return {
    line: '#64748b',
    flow: '#94a3b8',
    halo: '#64748b',
    core: '#cbd5e1',
    border: '#475569',
    bg: '#162235',
    text: '#e2e8f0',
    status: 'NORMAL',
    tag: 'Grid Load',
  };
}

function buildPjmIsometric(loadMw, meta = {}) {
  const p = pjmPalette(loadMw);
  const active = typeof loadMw === 'number' && Number.isFinite(loadMw);
  const X0 = 26;
  const Y0 = 200;
  const DUX = 16.4;
  const DUY = -3.4;
  const DVX = 21.0;
  const DVY = 8.9;
  const P = (u, v, z = 0) => [
    +(X0 + u * DUX + v * DVX).toFixed(1),
    +(Y0 + u * DUY + v * DVY - z).toFixed(1),
  ];
  const pt = (u, v, z = 0) => P(u, v, z).join(',');
  const poly = (pts, fill, stroke = '#334155', sw = 1, extra = '') =>
    `<polygon points="${pts.map(a => a.join(',')).join(' ')}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"${extra}/>`;
  const ln = (u1, v1, z1, u2, v2, z2, stroke = '#475569', sw = 1, extra = '') => {
    const [x1, y1] = P(u1, v1, z1);
    const [x2, y2] = P(u2, v2, z2);
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round"${extra}/>`;
  };
  const sag = (u1, v1, z1, u2, v2, z2, drop, stroke, sw, extra = '') => {
    const [x1, y1] = P(u1, v1, z1);
    const [x2, y2] = P(u2, v2, z2);
    const mx = +((x1 + x2) / 2).toFixed(1);
    const my = +((y1 + y2) / 2 + drop).toFixed(1);
    return `<path d="M${x1} ${y1} Q${mx} ${my} ${x2} ${y2}" fill="none" stroke="${stroke}" stroke-width="${sw}"${extra}/>`;
  };
  // Isometric 3-face box (top, front-left v=v2, front-right u=u2)
  const box = (u1, v1, u2, v2, z0, z1, topC, leftC, rightC, stroke = '#3b4f66', sw = 0.9) =>
    poly([P(u1, v1, z1), P(u2, v1, z1), P(u2, v2, z1), P(u1, v2, z1)], topC, stroke, sw) +
    poly([P(u1, v2, z1), P(u2, v2, z1), P(u2, v2, z0), P(u1, v2, z0)], leftC, stroke, sw) +
    poly([P(u2, v1, z1), P(u2, v2, z1), P(u2, v2, z0), P(u2, v1, z0)], rightC, stroke, sw);

  const badge = (x, y, label, halo, core, border, bg, text) => {
    const w = Math.max(82, Math.round(label.length * 6.0 + 18));
    return `<g class="pjm-iso-badge"><rect x="${x}" y="${y}" width="${w}" height="21" rx="4" fill="${bg}" stroke="${border}" stroke-width="1"/><text x="${x + w / 2}" y="${y + 14}" text-anchor="middle" fill="${text}" font-size="9.5" font-weight="600" font-family="DM Sans,Arial,sans-serif">${label}</text></g>`;
  };

  // 1. Isometric base slab + grid lines
  const U = 26;
  const V = 10;
  let slab = '';
  slab += poly([P(0, V, 0), P(U, V, 0), P(U, V, -7), P(0, V, -7)], '#101928', '#243449', 1);
  slab += poly([P(U, 0, 0), P(U, V, 0), P(U, V, -7), P(U, 0, -7)], '#0c1522', '#243449', 1);
  slab += poly([P(0, 0, 0), P(U, 0, 0), P(U, V, 0), P(0, V, 0)], '#131f33', '#2d415a', 1.1);
  for (let i = 1; i < U; i++) slab += ln(i, 0, 0, i, V, 0, '#1f2f46', 0.55);
  for (let j = 1; j < V; j++) slab += ln(0, j, 0, U, j, 0, '#1f2f46', 0.55);

  // Subtle cast shadows on slab
  const shadows =
    poly([P(1.4, 2.2, 0), P(5.8, 2.2, 0), P(6.3, 3.6, 0), P(2.0, 3.6, 0)], '#090f19', 'none', 0, ' opacity="0.55"') +
    poly([P(11.3, 4.9, 0), P(13.8, 4.1, 0), P(14.3, 5.2, 0), P(11.9, 5.9, 0)], '#090f19', 'none', 0, ' opacity="0.45"') +
    poly([P(16.6, 4.9, 0), P(19.1, 4.1, 0), P(19.6, 5.2, 0), P(17.2, 5.9, 0)], '#090f19', 'none', 0, ' opacity="0.45"') +
    poly([P(20.6, 1.8, 0), P(25.2, 1.8, 0), P(25.8, 7.6, 0), P(21.2, 7.6, 0)], '#090f19', 'none', 0, ' opacity="0.4"');

  // 2. Power plant (left) — annex, main turbine hall, roof vents, smokestack, windows
  let plant = '';
  plant += box(1.1, 1.6, 4.8, 4.6, 0, 44, '#33465c', '#213144', '#182536', '#4b617a', 1);
  // Roof skylights/vents
  for (let k = 0; k < 4; k++) {
    plant += box(1.6 + k * 0.72, 2.3, 2.0 + k * 0.72, 3.9, 44, 48, '#3f5670', '#24364a', '#1b2838', '#4f6882', 0.7);
  }
  // Smokestack (cylindrical stack approximated with polygon + cap ring)
  const [sx, sy] = P(2.0, 2.2, 46);
  plant += `<path d="M${sx - 6} ${sy} L${sx - 4} ${sy - 48} A4 2 0 0 1 ${sx + 4} ${sy - 48} L${sx + 6} ${sy} A6 3 0 0 1 ${sx - 6} ${sy} Z" fill="#2c3e52" stroke="#536b84" stroke-width="0.9"/>`;
  plant += `<ellipse cx="${sx}" cy="${sy - 48}" rx="4" ry="1.8" fill="#132030" stroke="#64748b" stroke-width="0.9"/>`;
  // Side annex building
  plant += box(0.2, 2.5, 1.4, 4.7, 0, 22, '#2d3f54', '#1c2a3b', '#152030', '#455970', 0.9);
  // Turbine hall vertical windows (front-right u=4.8 face)
  for (let k = 0; k < 6; k++) {
    const vv = 1.9 + k * 0.44;
    plant += poly([P(4.82, vv, 11), P(4.82, vv + 0.25, 11), P(4.82, vv + 0.25, 29), P(4.82, vv, 29)], '#162436', '#4a627a', 0.6);
  }
  // Bus exit terminals on plant front-left wall (v=4.6)
  for (let k = 0; k < 3; k++) {
    const uu = 2.6 + k * 0.65;
    plant += box(uu, 4.6, uu + 0.35, 4.85, 6, 13, '#475569', '#334155', '#1e293b', '#64748b', 0.7);
  }

  // 3. Fenced step-up substation transformer (front-center-left)
  let sub = '';
  // Concrete pad + fence base
  sub += poly([P(5.2, 5.7, 0), P(8.6, 5.7, 0), P(8.6, 8.7, 0), P(5.2, 8.7, 0)], '#1a2738', '#475569', 0.9);
  // Back fence panels (behind transformer)
  sub += poly([P(5.2, 5.7, 0), P(8.6, 5.7, 0), P(8.6, 5.7, 13), P(5.2, 5.7, 13)], '#1e293b', '#475569', 0.8, ' opacity="0.5"');
  sub += poly([P(5.2, 5.7, 0), P(5.2, 8.7, 0), P(5.2, 8.7, 13), P(5.2, 5.7, 13)], '#1e293b', '#475569', 0.8, ' opacity="0.45"');
  // Transformer concrete plinth + main tank
  sub += box(6.0, 6.4, 7.8, 8.0, 0, 5, '#2b3a4e', '#1f2c3d', '#162130', '#475569', 0.7);
  sub += box(6.2, 6.6, 7.6, 7.8, 5, 29, '#33455c', '#223246', '#182536', '#566d87', 1);
  // Cooling fins
  for (let k = 0; k < 5; k++) {
    const f = 6.36 + k * 0.27;
    sub += ln(f, 7.82, 8, f, 7.82, 26, '#4f6885', 1.1);
    sub += ln(7.62, 6.76 + k * 0.24, 8, 7.62, 6.76 + k * 0.24, 26, '#3d536d', 1.0);
  }
  // 3 HV ceramic bushings on top
  const bushPts = [];
  for (let k = 0; k < 3; k++) {
    const bu = 6.48 + k * 0.42;
    const bv = 7.2;
    bushPts.push([bu, bv, 44]);
    sub += ln(bu, bv, 29, bu, bv, 44, '#94a3b8', 2.4);
    sub += ln(bu, bv, 32, bu, bv, 32, '#cbd5e1', 3.4);
    sub += ln(bu, bv, 36, bu, bv, 36, '#cbd5e1', 3.4);
    sub += ln(bu, bv, 40, bu, bv, 40, '#cbd5e1', 3.4);
  }
  // Steel gantry H-frame over transformer
  sub += ln(6.0, 7.2, 0, 6.0, 7.2, 48, '#64748b', 2.2);
  sub += ln(7.8, 7.2, 0, 7.8, 7.2, 48, '#64748b', 2.2);
  sub += ln(6.0, 7.2, 48, 7.8, 7.2, 48, '#64748b', 2.4);
  // Front fence panels (translucent mesh so transformer stays crisp)
  sub += poly([P(5.2, 8.7, 0), P(8.6, 8.7, 0), P(8.6, 8.7, 13), P(5.2, 8.7, 13)], '#0f172a', '#64748b', 0.85, ' fill-opacity="0.28"');
  sub += poly([P(8.6, 5.7, 0), P(8.6, 8.7, 0), P(8.6, 8.7, 13), P(8.6, 5.7, 13)], '#0f172a', '#64748b', 0.85, ' fill-opacity="0.22"');
  for (let k = 1; k < 4; k++) {
    sub += ln(5.2 + k * 0.85, 8.7, 0, 5.2 + k * 0.85, 8.7, 13, '#475569', 0.65);
    sub += ln(8.6, 5.7 + k * 0.75, 0, 8.6, 5.7 + k * 0.75, 13, '#475569', 0.65);
  }

  // 4. Lattice transmission tower helper
  function tower(cu, cv) {
    const H = 90;
    const arm1 = 60;
    const arm2 = 76;
    const foot = (du, dv, z) => [cu + du, cv + dv, z];
    const fl = foot(-0.55, 0.55, 0);
    const fr = foot(0.55, 0.55, 0);
    const bl = foot(-0.55, -0.55, 0);
    const br = foot(0.55, -0.55, 0);
    const tfl = foot(-0.18, 0.18, H);
    const tfr = foot(0.18, 0.18, H);
    const tbl = foot(-0.18, -0.18, H);
    const tbr = foot(0.18, -0.18, H);
    const top = [cu, cv, H + 11];
    let g = '';
    // Concrete footings
    for (const f of [fl, fr, bl, br]) {
      g += box(f[0] - 0.16, f[1] - 0.16, f[0] + 0.16, f[1] + 0.16, 0, 3.2, '#3b4d63', '#243345', '#1a2636', '#566c85', 0.6);
    }
    // Main corner legs
    const s = '#64748b';
    g += ln(...fl, ...tfl, s, 1.35) + ln(...fr, ...tfr, s, 1.35) + ln(...bl, ...tbl, '#475569', 1.1) + ln(...br, ...tbr, '#475569', 1.1);
    // Peak cap
    g += ln(...tfl, ...top, s, 1.1) + ln(...tfr, ...top, s, 1.1) + ln(...tbl, ...top, '#475569', 0.9) + ln(...tbr, ...top, '#475569', 0.9);
    // Horizontal rings + X-bracing
    const lvls = [0, 22, 42, 60, 76, 90];
    const interp = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
    for (let i = 0; i < lvls.length - 1; i++) {
      const f0 = lvls[i] / H;
      const f1 = lvls[i + 1] / H;
      const a0 = interp(fl, tfl, f0), b0 = interp(fr, tfr, f0), c0 = interp(bl, tbl, f0), d0 = interp(br, tbr, f0);
      const a1 = interp(fl, tfl, f1), b1 = interp(fr, tfr, f1), c1 = interp(bl, tbl, f1), d1 = interp(br, tbr, f1);
      g += ln(...a1, ...b1, s, 0.85) + ln(...b1, ...d1, '#475569', 0.7) + ln(...a1, ...c1, '#475569', 0.7);
      g += ln(...a0, ...b1, '#475569', 0.7) + ln(...b0, ...a1, '#475569', 0.7);
      g += ln(...b0, ...d1, '#3b4a5e', 0.6) + ln(...d0, ...b1, '#3b4a5e', 0.6);
    }
    // Cross-arms (2 levels, front & back insulators)
    const arms = [];
    for (const [az, span] of [[arm1, 1.45], [arm2, 1.25]]) {
      const L = [cu, cv - span, az];
      const R = [cu, cv + span, az];
      g += ln(...L, ...R, '#7a8ea5', 1.7);
      g += ln(cu, cv, az + 6, ...L, '#55687d', 0.9);
      g += ln(cu, cv, az + 6, ...R, '#55687d', 0.9);
      // Insulator drops
      g += ln(...L, L[0], L[1], L[2] - 6, '#94a3b8', 1.5);
      g += ln(...R, R[0], R[1], R[2] - 6, '#94a3b8', 1.5);
      arms.push({ L: [L[0], L[1], L[2] - 6], R: [R[0], R[1], R[2] - 6] });
    }
    return { svg: g, arms };
  }

  const t1 = tower(11.6, 5.1);
  const t2 = tower(16.9, 5.1);

  // 5. City / regional load center (right — 5 multi-height isometric buildings)
  function building(u1, v1, u2, v2, h, topC, leftC, rightC, cols = 4, rows = 5) {
    let b = box(u1, v1, u2, v2, 0, h, topC, leftC, rightC, '#475569', 0.85);
    // Window strips on front-left face (v=v2)
    const du = (u2 - u1) / (cols + 1);
    const dz = (h - 10) / (rows + 1);
    for (let r = 1; r <= rows; r++) {
      for (let c = 1; c <= cols; c++) {
        const wu = u1 + c * du - du * 0.25;
        const wz = 6 + r * dz;
        b += poly(
          [P(wu, v2 + 0.01, wz), P(wu + du * 0.45, v2 + 0.01, wz), P(wu + du * 0.45, v2 + 0.01, wz + dz * 0.48), P(wu, v2 + 0.01, wz + dz * 0.48)],
          '#111c2b',
          '#455a73',
          0.45
        );
      }
    }
    return b;
  }

  let city = '';
  // Back tall tower
  city += building(22.9, 1.4, 24.7, 3.0, 108, '#3a4c62', '#263649', '#1a2636', 4, 9);
  // Small back-right block
  city += building(24.7, 2.2, 25.6, 3.3, 46, '#2f4054', '#1f2d3e', '#162130', 2, 3);
  // Mid-left office + penthouse
  city += building(20.1, 2.4, 22.4, 4.3, 74, '#36495f', '#223246', '#182536', 4, 6);
  city += box(20.5, 2.8, 21.8, 3.9, 74, 86, '#3e536b', '#26384d', '#1c2a3b', '#4e6680', 0.8);
  // Mid-right office block
  city += building(23.5, 4.1, 25.4, 6.2, 48, '#33465c', '#202f42', '#172333', 4, 4);
  // Front-left low commercial building
  city += building(20.8, 5.2, 22.7, 7.1, 30, '#2e3f53', '#1e2c3d', '#16202e', 4, 3);
  // Meter/incoming box on mid-left building edge
  city += box(19.85, 3.5, 20.15, 4.0, 22, 30, '#475569', '#334155', '#1e293b', p.line, 0.9);

  // 6. Power-line conductors (animated dashes when live!)
  const flowCls = active ? ' class="pjm-power-flow"' : '';
  let wires = '';
  // Plant → Substation (3 low curving feeders)
  for (let k = 0; k < 3; k++) {
    wires += sag(2.77 + k * 0.65, 4.82, 10, bushPts[k][0], bushPts[k][1], 44, 14, p.line, 1.7);
    if (active) wires += sag(2.77 + k * 0.65, 4.82, 10, bushPts[k][0], bushPts[k][1], 44, 14, p.flow, 1.3, flowCls);
  }
  // Substation gantry → Tower 1 arms
  const subTargets = [t1.arms[0].L, t1.arms[0].R, t1.arms[1].L, t1.arms[1].R];
  const gantryStarts = [[6.35, 7.2, 44], [7.45, 7.2, 44], [6.8, 7.2, 44], [7.15, 7.2, 44]];
  for (let k = 0; k < 4; k++) {
    wires += sag(...gantryStarts[k], ...subTargets[k], 18, p.line, 1.55);
    if (active) wires += sag(...gantryStarts[k], ...subTargets[k], 18, p.flow, 1.2, flowCls);
  }
  // Tower 1 → Tower 2 (4 sagging 3-phase spans)
  const pairs = [
    [t1.arms[0].L, t2.arms[0].L],
    [t1.arms[0].R, t2.arms[0].R],
    [t1.arms[1].L, t2.arms[1].L],
    [t1.arms[1].R, t2.arms[1].R],
  ];
  for (const [a, b] of pairs) {
    wires += sag(...a, ...b, 20, p.line, 1.65);
    if (active) wires += sag(...a, ...b, 20, p.flow, 1.25, flowCls);
  }
  // Tower 2 → City incoming meter
  const cityIn = [20.0, 3.75, 27];
  for (const a of [t2.arms[0].L, t2.arms[0].R, t2.arms[1].R]) {
    wires += sag(...a, ...cityIn, 14, p.line, 1.5);
    if (active) wires += sag(...a, ...cityIn, 14, p.flow, 1.15, flowCls);
  }

  // 7. Clean ISA-101 callout badges (only 3 concise labels)
  const genLabel =
    typeof meta?.reserveMw === 'number' && Number.isFinite(meta.reserveMw)
      ? `RES ${Math.round(meta.reserveMw).toLocaleString()} MW`
      : 'GEN · PJM EAST';
  const genCrit = typeof meta?.reserveMw === 'number' && meta.reserveMw < 6000;
  const genWarn = !genCrit && typeof meta?.reserveMw === 'number' && meta.reserveMw < 12000;
  const bGen = badge(
    36,
    24,
    genLabel,
    '#64748b',
    '#cbd5e1',
    genCrit ? '#c62828' : genWarn ? '#b45309' : '#475569',
    genCrit ? '#3b1518' : genWarn ? '#36270e' : '#162235',
    genCrit ? '#ffebee' : genWarn ? '#fef3c7' : '#cbd5e1'
  );
  const bLoad = badge(282, 22, p.tag, p.halo, p.core, p.border, p.bg, p.text);
  const bCity = badge(548, 22, 'LIMIT 55k MW', '#475569', '#94a3b8', '#475569', '#162235', '#cbd5e1');

  // Subtle leader lines from badges
  const [pxGen, pyGen] = P(2.0, 2.2, 95);
  const [pxLoad, pyLoad] = P(14.2, 5.1, 78);
  const [pxCity, pyCity] = P(23.8, 2.2, 108);
  const leaders =
    `<line x1="88" y1="45" x2="${pxGen}" y2="${pyGen}" stroke="#3b4f66" stroke-width="0.8" stroke-dasharray="2,2"/>` +
    `<line x1="340" y1="43" x2="${pxLoad}" y2="${pyLoad}" stroke="${p.border}" stroke-width="0.9" stroke-dasharray="2,2"/>` +
    `<line x1="596" y1="43" x2="${pxCity}" y2="${pyCity}" stroke="#3b4f66" stroke-width="0.8" stroke-dasharray="2,2"/>`;

  return `<svg class="machine-diagram pjm-iso-svg" viewBox="0 0 680 302" role="img" aria-label="PJM East isometric grid diagram: Generation, Substation, Transmission Towers, and Load Center" xmlns="http://www.w3.org/2000/svg">${slab}${shadows}${plant}${sub}${t1.svg}${t2.svg}${city}${wires}${leaders}${bGen}${bLoad}${bCity}</svg>`;
}

export function instrumentGraphic(id, value = null, meta = {}) {
  if (id === 'pjm') {
    return buildPjmIsometric(value, meta);
  }
  if (id === 'solar') {
    return shell(
      `<g><circle cx="434" cy="42" r="19" fill="#f6ca71"/><circle cx="434" cy="42" r="32" fill="#f6ca71" opacity=".12"/><path d="M434 3v11m0 56v12m-40-40h11m58 0h11m-68-28 8 8m42 42 8 8m0-58-8 8m-42 42-8 8" stroke="#f6ca71" stroke-width="2"/></g><path d="M48 190h425" stroke="#516d7f" stroke-width="3"/><g transform="translate(45 76) skewX(-12)"><rect x="0" y="0" width="138" height="85" rx="3" fill="#183d55" stroke="#83b6c4" stroke-width="3"/><rect x="150" y="0" width="138" height="85" rx="3" fill="#183d55" stroke="#83b6c4" stroke-width="3"/><path d="M46 0v85m46-85v85M0 28h138M0 56h138M196 0v85m46-85v85m-92-57h138m-138 28h138" stroke="#55a9bd" stroke-width="2"/></g><path d="M107 163v27m133-27v27m-88-27v27m135-27v27" stroke="#728c9b" stroke-width="5"/><rect x="371" y="113" width="62" height="67" rx="6" fill="url(#metal)" stroke="#8baab8" stroke-width="2"/><rect x="383" y="129" width="37" height="17" rx="2" fill="#1d6a6b"/><path d="M395 154h14" stroke="#7de9d8" stroke-width="3"/>${point(270, 95, 'Irradiance', 190, 19)}${point(403, 138, 'Inverter', 351, 42)}${point(70, 129, 'Temperature', 14, 35)}`
    );
  }
  return shell(
    `<path d="M45 193h430" stroke="#4f7182" stroke-width="3"/><g fill="url(#metal)" stroke="#819eab" stroke-width="2"><rect x="72" y="98" width="135" height="85" rx="10"/><rect x="218" y="113" width="127" height="70" rx="13"/><circle cx="142" cy="140" r="36"/><circle cx="278" cy="148" r="28"/><rect x="352" y="75" width="70" height="108" rx="10"/><rect x="64" y="183" width="370" height="12" rx="3"/></g><circle cx="142" cy="140" r="22" fill="#183b4a" stroke="#59bcb6" stroke-width="3"/><path d="M142 118v44m-22-22h44m-38-16 32 32m0-32-32 32" stroke="#5abcb6" stroke-width="3"/><circle cx="278" cy="148" r="17" fill="#173e4c" stroke="#61aab0" stroke-width="3"/><path d="M207 130h12m126 5h24M384 75V55h57v55" fill="none" stroke="#7faab6" stroke-width="7"/><path d="M441 110h30v43h-49" fill="none" stroke="#7faab6" stroke-width="7"/><rect x="365" y="93" width="42" height="28" rx="3" fill="#164a55"/><path d="M372 108h28" stroke="#67dfce" stroke-width="3"/>${point(399, 80, 'Air pressure', 328, 20)}${point(142, 140, 'Motor current', 24, 31)}${point(277, 148, 'Oil temp', 219, 28)}`
  );
}
