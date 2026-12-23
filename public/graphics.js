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

export function buildSrpGgl(detail) {
  const cfg = detail?.configuration || {};
  const st = detail?.state || {};
  const model = cfg.pump_unit_model || 'C-320D-256-120';
  const upper = String(model).toUpperCase();
  const arch = detail?.architecture || (upper.startsWith('M-') || upper.includes('MARK') ? 'MARK II' : upper.startsWith('A-') || upper.includes('AIR') ? 'AIR-BALANCED' : 'CONVENTIONAL');

  const tripped = st.drive_state === 'TRIP';
  const stopped = st.drive_state === 'STOP' || detail?.mode === 'paused';
  const faultKind = detail?.fault?.kind || st.active_fault || 'healthy';
  const hasFault = faultKind !== 'healthy';

  const accent = tripped ? '#ef5350' : hasFault ? '#f59e0b' : '#31d2bf';
  const accentSoft = tripped ? '#3b1518' : hasFault ? '#36270e' : '#103b44';
  const accentBorder = tripped ? '#c62828' : hasFault ? '#b45309' : '#3b9b97';
  const accentText = tripped ? '#ffebee' : hasFault ? '#fef3c7' : '#d1fff8';

  const rawLinkage = Array.isArray(st.linkage) && st.linkage.length === 5
    ? st.linkage
    : [[0, 0], [0.5, 0.3], [2.4, 2.2], [2.4, 2.1], [3.8, 2.3]];

  // Map 4-bar physical coordinates cleanly into left surface bay (x: 34..376, y: 48..246)
  const scale = 42;
  const baseX = 76;
  const baseY = 224;
  const rawPts = rawLinkage.map(([lx, ly]) => [+(baseX + scale * lx).toFixed(1), +(baseY - scale * ly).toFixed(1)]);

  let c0, c1, c2, c3, c4;
  if (arch === 'MARK II') {
    // Class III lever (Mark II Unitorque): rear Samson post fulcrum (left), mid-beam crank/pitman, front horsehead (right)
    const theta = ((Number(st.crank_angle_deg || 0)) * Math.PI) / 180;
    const headY = Math.max(54, Math.min(155, rawPts[4][1]));
    const samsonY = 132;
    c3 = [108, samsonY];
    c4 = [356, headY];
    c2 = [234, +((samsonY + headY) * 0.5).toFixed(1)];
    c0 = [234, 212];
    c1 = [+(234 + 24 * Math.cos(theta)).toFixed(1), +(212 - 24 * Math.sin(theta)).toFixed(1)];
  } else {
    [c0, c1, c2, c3, c4] = rawPts.map(([px, py]) => [
      Math.max(40, Math.min(372, px)),
      Math.max(52, Math.min(238, py)),
    ]);
  }

  const groundY = 248;
  const strokeM = Math.max(0.5, Number(cfg.stroke_m || 2.5));
  const posRatio = Math.max(0, Math.min(1, Number(st.position_m || 0) / strokeM));
  const pumpRatio = Math.max(0, Math.min(1, Number(st.pump_position_m || 0) / strokeM));
  const plungerY = +(250 - 34 * pumpRatio).toFixed(1);
  const wellX = c4[0];

  // Wellbore cross-section on right side (x: 430..625)
  const wbX = 508;
  const rods = Array.isArray(cfg.rods) && cfg.rods.length ? cfg.rods : [{ length_m: 1600, diameter_m: 0.0222 }];
  const totalDepth = rods.reduce((s, r) => s + Number(r.length_m || 0), 0) || 1600;
  const fluidOver = Number(st.fluid_over_pump_m || 250);
  const fluidFrac = Math.max(0.08, Math.min(0.9, fluidOver / Math.max(500, totalDepth)));
  const fluidTopY = +(268 - 170 * fluidFrac).toFixed(1);
  const fillPct = Number(st.fillage_pct ?? 100);
  const gasFrac = Number(st.gas_fraction ?? 0.02);
  const parted = Number(st.rod_parting || 0) > 0.05;
  const tagDown = Number(st.tagging_down || 0) > 0.05;
  const tagUp = Number(st.tagging_up || 0) > 0.05;

  // Tapered rod segments down the wellbore
  let rodSegs = '';
  let curY = 72;
  const rodSpan = 165;
  rods.forEach((r, idx) => {
    const segH = (Number(r.length_m || 400) / totalDepth) * rodSpan;
    const sw = Math.max(1.8, Math.min(5.2, (Number(r.diameter_m || 0.022) / 0.0286) * 4.5));
    const nextY = curY + segH;
    if (parted && idx === Math.floor(rods.length / 2)) {
      const mid = curY + segH * 0.5;
      rodSegs += `<line x1="${wbX}" y1="${curY.toFixed(1)}" x2="${wbX}" y2="${(mid - 6).toFixed(1)}" stroke="#ef5350" stroke-width="${sw.toFixed(1)}"/>`;
      rodSegs += `<circle cx="${wbX}" cy="${mid.toFixed(1)}" r="8" fill="#ef5350" opacity="0.28"/><text x="${wbX + 12}" y="${(mid + 3).toFixed(1)}" fill="#ff8a80" font-size="8.5" font-weight="700">ROD PART</text>`;
      rodSegs += `<line x1="${wbX}" y1="${(mid + 6).toFixed(1)}" x2="${wbX}" y2="${nextY.toFixed(1)}" stroke="#ef5350" stroke-width="${sw.toFixed(1)}" stroke-dasharray="3,2"/>`;
    } else {
      rodSegs += `<line x1="${wbX}" y1="${curY.toFixed(1)}" x2="${wbX}" y2="${nextY.toFixed(1)}" stroke="${parted ? '#ef5350' : '#94a3b8'}" stroke-width="${sw.toFixed(1)}"/>`;
    }
    curY = nextY;
  });

  // Gas bubbles inside barrel when gas_fraction > 0.05 or fillage < 90
  let bubbles = '';
  const bubbleCount = Math.min(9, Math.round(gasFrac * 14 + (100 - fillPct) / 14));
  for (let i = 0; i < bubbleCount; i++) {
    const bx = wbX - 9 + ((i * 7) % 18);
    const by = 248 + ((i * 11) % 24);
    bubbles += `<circle cx="${bx}" cy="${by}" r="${1.6 + (i % 2)}" fill="#fde68a" opacity="0.75"/>`;
  }

  // Architecture-specific surface features
  let archFeature = '';
  if (arch === 'AIR-BALANCED') {
    const cylX = +((c3[0] + c4[0]) * 0.5).toFixed(1);
    const beamMidY = +((c3[1] + c4[1]) * 0.5).toFixed(1);
    archFeature = `
      <rect x="${cylX - 11}" y="196" width="22" height="52" rx="4" fill="#162e42" stroke="#38bdf8" stroke-width="1.8"/>
      <line x1="${cylX}" y1="196" x2="${cylX}" y2="${beamMidY}" stroke="#38bdf8" stroke-width="4"/>
      <rect x="${cylX - 28}" y="220" width="14" height="28" rx="4" fill="#1c3950" stroke="#64748b" stroke-width="1.2"/>
      <text x="${cylX}" y="262" text-anchor="middle" fill="#7dd3fc" font-size="8.5" font-weight="700">AIR CYL</text>`;
  } else {
    // Counterweight fan on crank arm
    const cwX = +(c0[0] + (c1[0] - c0[0]) * 0.85).toFixed(1);
    const cwY = +(c0[1] + (c1[1] - c0[1]) * 0.85).toFixed(1);
    archFeature = `
      <circle cx="${cwX}" cy="${cwY}" r="13" fill="#2c3e52" stroke="#f59e0b" stroke-width="1.8" opacity="0.9"/>
      <circle cx="${cwX}" cy="${cwY}" r="4.5" fill="#f59e0b"/>`;
  }

  const dhPlungerY = +(268 - 22 * pumpRatio).toFixed(1);
  const motorGlow = !stopped && !tripped ? accent : '#475569';

  return `<svg class="machine-diagram ggl-svg" viewBox="0 0 640 310" role="img" aria-label="Live SRP equipment GGL (${arch} ${model})" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <pattern id="srp-grid" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M24 0H0V24" fill="none" stroke="#1e2f44" stroke-width="0.8"/></pattern>
      <linearGradient id="srp-steel" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#4e677b"/><stop offset="1" stop-color="#1b2b3d"/></linearGradient>
    </defs>
    <rect x="0" y="0" width="640" height="310" rx="8" fill="#0b1523"/>
    <rect x="0" y="0" width="640" height="310" fill="url(#srp-grid)" opacity="0.7"/>

    <!-- Top Make-Model Banner -->
    <rect x="14" y="12" width="388" height="24" rx="5" fill="${accentSoft}" stroke="${accentBorder}"/>
    <text x="24" y="28" fill="${accentText}" font-size="10.5" font-weight="700" font-family="Space Grotesk,Arial">${arch} · ${model} · ${rods.length}-TAPER (${Math.round(totalDepth)} m)</text>

    <!-- Ground Pad & Prime Mover Motor -->
    <line x1="16" y1="${groundY}" x2="404" y2="${groundY}" stroke="#475569" stroke-width="2"/>
    <rect x="28" y="${groundY - 24}" width="38" height="24" rx="3" fill="url(#srp-steel)" stroke="${motorGlow}" stroke-width="1.5"/>
    <circle cx="47" cy="${groundY - 12}" r="6" fill="#0f1e2e" stroke="${motorGlow}" stroke-width="1.5"/>
    <text x="47" y="${groundY + 13}" text-anchor="middle" fill="#94a3b8" font-size="8.5">${st.drive_state || 'RUN'} · ${Number(st.spm || 0).toFixed(1)} SPM</text>

    <!-- Gearbox Pedestal + Crank Circle -->
    <polygon points="${c0[0] - 18},${groundY} ${c0[0]},${c0[1]} ${c0[0] + 18},${groundY}" fill="#1a2c40" stroke="#64748b" stroke-width="1.8"/>
    <circle cx="${c0[0]}" cy="${c0[1]}" r="34" fill="none" stroke="#334b64" stroke-dasharray="4,4" stroke-width="1.2"/>

    <!-- Samson Post A-Frame -->
    <polygon points="${c3[0] - 30},${groundY} ${c3[0]},${c3[1]} ${c3[0] + 30},${groundY}" fill="#162638" stroke="#7089a0" stroke-width="2.4" stroke-linejoin="round"/>
    <line x1="${c3[0] - 15}" y1="${(groundY + c3[1]) * 0.5}" x2="${c3[0] + 15}" y2="${(groundY + c3[1]) * 0.5}" stroke="#526a82" stroke-width="1.8"/>

    ${archFeature}

    <!-- 4-Bar Linkage Arms -->
    <line x1="${c0[0]}" y1="${c0[1]}" x2="${c1[0]}" y2="${c1[1]}" stroke="#f59e0b" stroke-width="6" stroke-linecap="round"/>
    <line x1="${c1[0]}" y1="${c1[1]}" x2="${c2[0]}" y2="${c2[1]}" stroke="#60a5fa" stroke-width="4.5" stroke-linecap="round"/>
    ${arch === 'MARK II'
      ? `<line x1="${c3[0]}" y1="${c3[1]}" x2="${c4[0]}" y2="${c4[1]}" stroke="${accent}" stroke-width="7.5" stroke-linecap="round"/>`
      : `<line x1="${c2[0]}" y1="${c2[1]}" x2="${c4[0]}" y2="${c4[1]}" stroke="${accent}" stroke-width="7.5" stroke-linecap="round"/>`}

    <!-- Horsehead Arc + Polished Rod -->
    <path d="M ${c4[0] - 7} ${c4[1] - 10} Q ${c4[0] + 11} ${c4[1]} ${c4[0] - 4} ${c4[1] + 12}" fill="none" stroke="${accent}" stroke-width="4" stroke-linecap="round"/>
    <line x1="${wellX}" y1="${c4[1]}" x2="${wellX}" y2="${groundY + 14}" stroke="#cbd5e1" stroke-width="2.4"/>
    <rect x="${wellX - 9}" y="${groundY}" width="18" height="36" rx="3" fill="#182b3e" stroke="#64748b" stroke-width="1.4"/>
    <rect x="${wellX - 7}" y="${plungerY - 3}" width="14" height="6" rx="2" fill="${accent}"/>

    <!-- Linkage Pivot Pins -->
    ${[c0, c1, c2, c3].map(([px, py], i) => `<circle cx="${px}" cy="${py}" r="${i === 3 ? 6 : 4.5}" fill="${i === 3 ? accent : '#e2e8f0'}" stroke="#0b1523" stroke-width="1.5"/>`).join('')}

    <!-- Surface Telemetry Callouts -->
    <rect x="16" y="274" width="122" height="24" rx="4" fill="#102132" stroke="#2c445c"/>
    <text x="24" y="290" fill="#cbd5e1" font-size="9.5">LOAD <tspan fill="${accent}" font-weight="700">${((Number(st.load_n || 0)) / 1000).toFixed(1)} kN</tspan></text>
    <rect x="146" y="274" width="126" height="24" rx="4" fill="#102132" stroke="#2c445c"/>
    <text x="154" y="290" fill="#cbd5e1" font-size="9.5">POS <tspan fill="#7dd3fc" font-weight="700">${Number(st.polished_rod_position_in || 0).toFixed(1)} in</tspan></text>
    <rect x="280" y="274" width="122" height="24" rx="4" fill="#102132" stroke="#2c445c"/>
    <text x="288" y="290" fill="#cbd5e1" font-size="9.5">CRANK <tspan fill="#fcd34d" font-weight="700">${Number(st.crank_angle_deg || 0).toFixed(0)}°</tspan></text>

    <!-- Right Bay: Downhole Wellbore & Pump Barrel Cross-Section -->
    <rect x="418" y="12" width="208" height="286" rx="7" fill="#0d1a2b" stroke="#243a52"/>
    <text x="430" y="30" fill="#94a3b8" font-size="9.5" font-weight="700">DOWNHOLE CROSS-SECTION</text>

    <!-- Casing & Annular Fluid Level -->
    <rect x="${wbX - 32}" y="52" width="64" height="232" rx="4" fill="#09131f" stroke="#39526b" stroke-width="1.6"/>
    <rect x="${wbX - 30}" y="${fluidTopY}" width="60" height="${282 - fluidTopY}" fill="#123d4e" opacity="0.48"/>
    <line x1="${wbX - 30}" y1="${fluidTopY}" x2="${wbX + 30}" y2="${fluidTopY}" stroke="#38bdf8" stroke-width="1.4" stroke-dasharray="3,2"/>

    <!-- Tubing String -->
    <rect x="${wbX - 14}" y="52" width="28" height="190" fill="#112438" stroke="#5b7894" stroke-width="1.2"/>
    <!-- Stuffing Box / Wellhead -->
    <rect x="${wbX - 20}" y="44" width="40" height="16" rx="3" fill="#2a3e54" stroke="#7d9ab5"/>
    <line x1="${wbX + 20}" y1="52" x2="${wbX + 56}" y2="52" stroke="#64748b" stroke-width="4"/>

    <!-- Tapered Rod String -->
    ${rodSegs}

    <!-- Pump Barrel, Plunger & Standing/Traveling Valves -->
    <rect x="${wbX - 16}" y="236" width="32" height="44" rx="3" fill="#142d42" stroke="${accent}" stroke-width="1.6"/>
    ${bubbles}
    <rect x="${wbX - 12}" y="${dhPlungerY - 5}" width="24" height="10" rx="2" fill="${accent}"/>
    <circle cx="${wbX}" cy="${dhPlungerY}" r="2.8" fill="#0b1523"/>
    <circle cx="${wbX}" cy="276" r="3.5" fill="${posRatio > 0.5 ? '#31d2bf' : '#64748b'}"/>
    ${tagDown ? `<text x="${wbX + 20}" y="280" fill="#ff8a80" font-size="8.5" font-weight="700">TAG DOWN</text>` : ''}
    ${tagUp ? `<text x="${wbX + 20}" y="242" fill="#ff8a80" font-size="8.5" font-weight="700">TAG UP</text>` : ''}

    <!-- Downhole Callout Badges -->
    <rect x="426" y="66" width="52" height="30" rx="4" fill="#102336" stroke="#2c445c"/>
    <text x="431" y="79" fill="#94a3b8" font-size="8">TUBING</text>
    <text x="431" y="91" fill="#e2e8f0" font-size="9" font-weight="700">${(Number(st.tubing_pa || 0) / 1000).toFixed(0)} kPa</text>

    <rect x="426" y="104" width="52" height="30" rx="4" fill="#102336" stroke="#2c445c"/>
    <text x="431" y="117" fill="#94a3b8" font-size="8">FILLAGE</text>
    <text x="431" y="129" fill="${fillPct < 75 ? '#fcd34d' : '#5eead4'}" font-size="9" font-weight="700">${fillPct.toFixed(0)}%</text>

    <rect x="550" y="66" width="68" height="30" rx="4" fill="#102336" stroke="#2c445c"/>
    <text x="555" y="79" fill="#94a3b8" font-size="8">RATE</text>
    <text x="555" y="91" fill="#5eead4" font-size="9" font-weight="700">${Number(st.liquid_rate_bpd || 0).toFixed(1)} bpd</text>

    <rect x="550" y="104" width="68" height="30" rx="4" fill="#102336" stroke="#2c445c"/>
    <text x="555" y="117" fill="#94a3b8" font-size="8">FLUID LVL</text>
    <text x="555" y="129" fill="#7dd3fc" font-size="9" font-weight="700">${Number(st.fluid_over_pump_m || 0).toFixed(0)} m</text>
  </svg>`;
}

export function buildEspGgl(detail) {
  const eq = detail?.equipment || {};
  const asset = eq.asset || {};
  const pump = eq.pump || {};
  const tel = detail?.telemetry || {};
  const m = tel.measurements || {};
  const vfm = detail?.vfm || tel.vfm || {};

  const opState = tel.operating_state || 'running';
  const alarms = tel.alarms || [];
  const tripped = opState === 'tripped';
  const stopped = opState === 'stopped';
  const hasAlarm = alarms.length > 0;

  const accent = tripped ? '#ef5350' : hasAlarm ? '#f59e0b' : '#31d2bf';
  const accentSoft = tripped ? '#3b1518' : hasAlarm ? '#36270e' : '#103b44';
  const accentBorder = tripped ? '#c62828' : hasAlarm ? '#b45309' : '#3b9b97';
  const accentText = tripped ? '#ffebee' : hasAlarm ? '#fef3c7' : '#d1fff8';

  const pumpModel = asset.pump_model || pump.model || 'B400-400';
  const mfr = pump.manufacturer || 'Borets / Baker Hughes';
  const vsdModel = asset.vsd_model || 'VECTOR PLUS';
  const stages = Number(asset.stages || 200);
  const motorHp = Number(asset.motor_hp || 60);
  const seriesOd = Number(pump.series_od_in || (String(pumpModel).includes('538') || String(pumpModel).startsWith('TE') ? 5.38 : 4.0));
  const isHeavy = seriesOd >= 5.0;
  const hydType = String(pump.hydraulic_type || 'radial').toUpperCase();

  // Visual proportions driven by Make-Model specs
  const pumpWidth = isHeavy ? 34 : 24;
  const motorH = Math.max(38, Math.min(72, 34 + motorHp / 7));
  const stageRibCount = Math.max(5, Math.min(14, Math.round(stages / 28)));

  const flow = Number(m.flow_bpd || 0);
  const hz = Number(m.frequency_hz || 0);
  const pip = Number(m.intake_pressure_psi || 0);
  const pdp = Number(m.discharge_pressure_psi || 0);
  const motorTemp = Number(m.motor_temperature_c || 85);
  const vib = Number(m.vibration_g_rms || 0.1);
  const gasPct = Number(m.pump_intake_gas_volume_fraction_pct || 4);
  const choke = Number(m.choke_size_64ths || 32);
  const fluidFt = Number(m.fluid_level_above_pump_ft || 600);

  const motorColor = motorTemp >= 135 ? '#ef5350' : motorTemp >= 110 ? '#f59e0b' : '#2a566b';
  const fluidFrac = Math.max(0.12, Math.min(0.88, fluidFt / 2200));
  const fluidTopY = +(245 - 165 * fluidFrac).toFixed(1);
  const chokeGap = Math.max(2, Math.min(10, Math.round((choke / 64) * 8)));
  const activeFlow = !stopped && !tripped && flow > 10;
  const flowCls = activeFlow ? ' class="esp-flow-anim"' : '';

  // Wellbore X center
  const wbX = 420;
  let stageRibs = '';
  for (let i = 0; i < stageRibCount; i++) {
    const ry = 138 + i * (50 / stageRibCount);
    if (hydType.includes('MIXED')) {
      stageRibs += `<path d="M${wbX - pumpWidth / 2 + 2} ${ry} L${wbX} ${ry + 3} L${wbX + pumpWidth / 2 - 2} ${ry}" fill="none" stroke="${accent}" stroke-width="1.2" opacity="0.8"/>`;
    } else {
      stageRibs += `<line x1="${wbX - pumpWidth / 2 + 2}" y1="${ry}" x2="${wbX + pumpWidth / 2 - 2}" y2="${ry}" stroke="${accent}" stroke-width="1.2" opacity="0.8"/>`;
    }
  }

  let gasBubbles = '';
  const nBubbles = Math.min(10, Math.max(2, Math.round(gasPct / 8)));
  for (let i = 0; i < nBubbles; i++) {
    const bx = wbX - 18 + ((i * 9) % 36);
    const by = 192 + ((i * 7) % 24);
    gasBubbles += `<circle cx="${bx}" cy="${by}" r="${1.5 + (i % 2)}" fill="${gasPct > 30 ? '#fcd34d' : '#7dd3fc'}" opacity="0.8"/>`;
  }

  const vibWaves = vib > 1.2
    ? `<path d="M${wbX - pumpWidth / 2 - 6} 215 l-3 5 l3 5 l-3 5 M${wbX + pumpWidth / 2 + 6} 215 l3 5 l-3 5 l3 5" fill="none" stroke="#f59e0b" stroke-width="1.6"/>`
    : '';

  // VSD cabinet theme color by VSD make-model
  const vsdAccent = vsdModel.includes('TRIOL') ? '#38bdf8' : vsdModel.includes('Borets') ? '#a78bfa' : '#31d2bf';

  return `<svg class="machine-diagram ggl-svg" viewBox="0 0 640 310" role="img" aria-label="Live ESP equipment GGL (${pumpModel}, ${vsdModel})" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <pattern id="esp-grid" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M24 0H0V24" fill="none" stroke="#1e2f44" stroke-width="0.8"/></pattern>
      <linearGradient id="esp-metal" x1="0" y1="0" x2="1" y2="0"><stop stop-color="#334c63"/><stop offset="0.5" stop-color="#53728f"/><stop offset="1" stop-color="#1e3246"/></linearGradient>
    </defs>
    <rect x="0" y="0" width="640" height="310" rx="8" fill="#0b1523"/>
    <rect x="0" y="0" width="640" height="310" fill="url(#esp-grid)" opacity="0.7"/>

    <!-- Top Make-Model Banner -->
    <rect x="14" y="12" width="612" height="24" rx="5" fill="${accentSoft}" stroke="${accentBorder}"/>
    <text x="24" y="28" fill="${accentText}" font-size="10.5" font-weight="700" font-family="Space Grotesk,Arial">${mfr.toUpperCase()} · ${pumpModel} (${seriesOd.toFixed(2)}" ${hydType} · ${stages} STG) · ${motorHp} HP · VSD: ${vsdModel}</text>

    <!-- Surface Left: Step-Up Transformer + VSD Cabinet -->
    <rect x="20" y="64" width="166" height="118" rx="6" fill="#0f1d2e" stroke="#2c445c"/>
    <text x="30" y="81" fill="#94a3b8" font-size="9" font-weight="700">SURFACE DRIVE &amp; XFMR</text>
    <!-- VSD Cabinet -->
    <rect x="30" y="92" width="68" height="76" rx="4" fill="#15283d" stroke="${vsdAccent}" stroke-width="1.6"/>
    <rect x="38" y="102" width="52" height="22" rx="2" fill="#0b1724" stroke="#334d66"/>
    <text x="64" y="116" text-anchor="middle" fill="${vsdAccent}" font-size="10" font-weight="700">${hz.toFixed(1)} Hz</text>
    <text x="64" y="138" text-anchor="middle" fill="#cbd5e1" font-size="8" font-weight="600">${vsdModel.slice(0, 13)}</text>
    <text x="64" y="151" text-anchor="middle" fill="#94a3b8" font-size="8">${asset.vsd_kva || 104} kVA</text>
    <circle cx="88" cy="160" r="3" fill="${tripped ? '#ef5350' : stopped ? '#64748b' : '#31d2bf'}"/>
    <!-- Transformer -->
    <rect x="112" y="104" width="60" height="64" rx="4" fill="#182c42" stroke="#64748b" stroke-width="1.3"/>
    <path d="M124 114v44 M136 114v44 M148 114v44 M160 114v44" stroke="#475569" stroke-width="2"/>
    <text x="142" y="100" text-anchor="middle" fill="#94a3b8" font-size="8">${asset.transformer_kva || 160} kVA XFMR</text>

    <!-- Electrical Power Cable into Wellhead -->
    <path d="M172 136 L252 136 L252 72 L${wbX - 18} 72 L${wbX - 18} 225" fill="none" stroke="${tripped ? '#ef5350' : '#f59e0b'}" stroke-width="2" stroke-dasharray="4,2"/>

    <!-- VFM Energy Balance Card (Bottom Left) -->
    <rect x="20" y="194" width="166" height="102" rx="6" fill="#0f1d2e" stroke="${vfm.energy_balanced === false ? '#b45309' : '#2c445c'}"/>
    <text x="30" y="211" fill="#94a3b8" font-size="9" font-weight="700">VFM THERMODYNAMIC CHECK</text>
    <text x="30" y="231" fill="${vfm.energy_balanced === false ? '#fcd34d' : '#5eead4'}" font-size="11.5" font-weight="700">${vfm.balance_status || 'HENCE PROVED'}</text>
    <text x="30" y="248" fill="#cbd5e1" font-size="9">Water Cut: <tspan font-weight="700">${Number(vfm.water_cut_pct || 0).toFixed(1)}%</tspan></text>
    <text x="30" y="263" fill="#cbd5e1" font-size="9">Net Oil: <tspan fill="#5eead4" font-weight="700">${Number(vfm.net_oil_rate_bpd || 0).toFixed(0)} BOPD</tspan></text>
    <text x="30" y="278" fill="#cbd5e1" font-size="9">Variance: <tspan font-weight="700">${Number(vfm.energy_balance_variance_pct || 0).toFixed(1)}%</tspan></text>

    <!-- Surface Wellhead + Adjustable Choke -->
    <line x1="205" y1="74" x2="545" y2="74" stroke="#3b536b" stroke-width="2"/>
    <rect x="${wbX - 18}" y="46" width="36" height="28" rx="3" fill="url(#esp-metal)" stroke="#7b99b4"/>
    <!-- Flowline & Choke Valve -->
    <line x1="${wbX + 18}" y1="56" x2="590" y2="56" stroke="#64748b" stroke-width="7"/>
    <polygon points="484,48 498,56 484,64" fill="#182f44" stroke="${accent}" stroke-width="1.3"/>
    <polygon points="512,48 498,56 512,64" fill="#182f44" stroke="${accent}" stroke-width="1.3"/>
    <rect x="495" y="${56 - chokeGap / 2}" width="6" height="${chokeGap}" fill="${accent}"/>
    <text x="498" y="45" text-anchor="middle" fill="#cbd5e1" font-size="8">CHOKE ${choke.toFixed(0)}/64</text>

    <!-- Wellbore Casing & Annular Fluid Column -->
    <rect x="${wbX - 46}" y="74" width="92" height="222" rx="5" fill="#09131f" stroke="#3c5670" stroke-width="1.8"/>
    <rect x="${wbX - 44}" y="${fluidTopY}" width="88" height="${294 - fluidTopY}" fill="#123d4e" opacity="0.45"/>
    <line x1="${wbX - 44}" y1="${fluidTopY}" x2="${wbX + 44}" y2="${fluidTopY}" stroke="#38bdf8" stroke-width="1.4" stroke-dasharray="3,2"/>

    <!-- Production Tubing + Animated Flow -->
    <rect x="${wbX - 10}" y="74" width="20" height="60" fill="#12273c" stroke="#64748b" stroke-width="1.4"/>
    <line x1="${wbX}" y1="132" x2="${wbX}" y2="56" stroke="${activeFlow ? accent : '#475569'}" stroke-width="4"${flowCls}/>
    ${activeFlow ? `<line x1="${wbX + 18}" y1="56" x2="590" y2="56" stroke="${accent}" stroke-width="3"${flowCls}/>` : ''}

    <!-- Downhole ESP Stack (Pump -> Intake -> Seal -> Motor) -->
    <!-- Multi-stage Pump -->
    <rect x="${wbX - pumpWidth / 2}" y="134" width="${pumpWidth}" height="54" rx="3" fill="url(#esp-metal)" stroke="${accent}" stroke-width="1.8"/>
    ${stageRibs}
    <!-- Gas Separator / Intake -->
    <rect x="${wbX - pumpWidth / 2 + 2}" y="188" width="${pumpWidth - 4}" height="18" rx="2" fill="#162e42" stroke="#7dd3fc" stroke-width="1.2"/>
    ${gasBubbles}
    <!-- Seal / Protector -->
    <rect x="${wbX - pumpWidth / 2 + 3}" y="206" width="${pumpWidth - 6}" height="14" rx="2" fill="#213a52" stroke="#64748b"/>
    <!-- Motor Section (length scales with motor HP, color scales with temp) -->
    <rect x="${wbX - pumpWidth / 2 + 2}" y="220" width="${pumpWidth - 4}" height="${motorH}" rx="4" fill="${motorColor}" stroke="${tripped ? '#ef5350' : '#7b99b4'}" stroke-width="1.6"/>
    <text x="${wbX}" y="${220 + motorH / 2 + 3}" text-anchor="middle" fill="#e2e8f0" font-size="8" font-weight="700">${motorHp}HP</text>
    ${vibWaves}

    <!-- Live Sensor Callout Badges (Center & Right) -->
    <rect x="206" y="88" width="144" height="32" rx="4" fill="#102336" stroke="#2c445c"/>
    <text x="214" y="101" fill="#94a3b8" font-size="8">WELLHEAD / FLOWLINE</text>
    <text x="214" y="114" fill="#e2e8f0" font-size="9.5" font-weight="700">${Number(m.wellhead_pressure_psi || 0).toFixed(0)} / ${Number(m.flowline_pressure_psi || 0).toFixed(0)} psi</text>

    <rect x="206" y="130" width="144" height="32" rx="4" fill="#102336" stroke="#2c445c"/>
    <text x="214" y="143" fill="#94a3b8" font-size="8">DISCHARGE / INTAKE P</text>
    <text x="214" y="156" fill="#7dd3fc" font-size="9.5" font-weight="700">${pdp.toFixed(0)} / ${pip.toFixed(0)} psi</text>

    <rect x="206" y="172" width="144" height="32" rx="4" fill="#102336" stroke="#2c445c"/>
    <text x="214" y="185" fill="#94a3b8" font-size="8">INTAKE GAS / FLUID LVL</text>
    <text x="214" y="198" fill="${gasPct > 30 ? '#fcd34d' : '#5eead4'}" font-size="9.5" font-weight="700">${gasPct.toFixed(1)}% · ${fluidFt.toFixed(0)} ft</text>

    <rect x="488" y="88" width="136" height="34" rx="4" fill="${accentSoft}" stroke="${accentBorder}"/>
    <text x="496" y="101" fill="#94a3b8" font-size="8">LIQUID FLOW RATE</text>
    <text x="496" y="115" fill="${accentText}" font-size="11" font-weight="700">${flow.toFixed(0)} BPD</text>

    <rect x="488" y="130" width="136" height="34" rx="4" fill="#102336" stroke="#2c445c"/>
    <text x="496" y="143" fill="#94a3b8" font-size="8">MOTOR LOAD / CURRENT</text>
    <text x="496" y="157" fill="#fcd34d" font-size="10.5" font-weight="700">${Number(m.motor_load_pct || 0).toFixed(0)}% · ${Number(m.motor_current_a || 0).toFixed(1)} A</text>

    <rect x="488" y="172" width="136" height="34" rx="4" fill="#102336" stroke="#2c445c"/>
    <text x="496" y="185" fill="#94a3b8" font-size="8">MOTOR TEMP / VIB</text>
    <text x="496" y="199" fill="${motorTemp > 130 || vib > 2 ? '#ff8a80' : '#e2e8f0'}" font-size="10" font-weight="700">${motorTemp.toFixed(1)} °C · ${vib.toFixed(2)} g</text>

    <rect x="488" y="214" width="136" height="34" rx="4" fill="#102336" stroke="#2c445c"/>
    <text x="496" y="227" fill="#94a3b8" font-size="8">OPERATING ENVELOPE</text>
    <text x="496" y="241" fill="#cbd5e1" font-size="9.5" font-weight="700">${Math.round((pump.ror_min_bpd_60hz || 200) * (hz / 60))}–${Math.round((pump.ror_max_bpd_60hz || 1000) * (hz / 60))} BPD</text>
  </svg>`;
}

export function instrumentGraphic(id, value = null, meta = {}) {
  if (id === 'pjm') {
    return buildPjmIsometric(value, meta);
  }
  if (id === 'srp') {
    return shell(
      `<line x1="25" y1="194" x2="365" y2="194" stroke="#4f7182" stroke-width="3"/>
      <polygon points="150,194 176,105 202,194" fill="#162e40" stroke="#7ea2b3" stroke-width="2.5"/>
      <polygon points="62,194 78,150 94,194" fill="#1a3448" stroke="#648395" stroke-width="2"/>
      <circle cx="78" cy="150" r="24" fill="none" stroke="#456578" stroke-dasharray="4,4"/>
      <line x1="78" y1="150" x2="96" y2="132" stroke="#f59e0b" stroke-width="5" stroke-linecap="round"/>
      <circle cx="96" cy="132" r="9" fill="#294356" stroke="#f59e0b" stroke-width="1.5"/>
      <line x1="96" y1="132" x2="112" y2="100" stroke="#60a5fa" stroke-width="4" stroke-linecap="round"/>
      <line x1="112" y1="100" x2="275" y2="112" stroke="url(#teal)" stroke-width="7" stroke-linecap="round"/>
      <path d="M270 102 Q288 112 272 124" fill="none" stroke="#69e8d6" stroke-width="4"/>
      <line x1="278" y1="112" x2="278" y2="194" stroke="#cbd5e1" stroke-width="2.5"/>
      <rect x="270" y="170" width="16" height="24" rx="2" fill="#1d4456" stroke="#74a8b8"/>
      <rect x="380" y="42" width="110" height="158" rx="6" fill="#0d1e2c" stroke="#3b5e73" stroke-width="1.5"/>
      <path d="M402 155 C418 112, 462 110, 472 130 C480 148, 430 175, 402 155 Z" fill="#174954" stroke="#4fd1c5" stroke-width="2"/>
      ${point(176, 105, '4-Bar Beam', 104, 30)}${point(278, 170, 'Rod Load', 238, 30)}${point(438, 140, 'Dynacard', 385, 50)}`
    );
  }
  if (id === 'esp') {
    return shell(
      `<line x1="35" y1="74" x2="485" y2="74" stroke="#4f7182" stroke-width="2.5"/>
      <rect x="44" y="96" width="84" height="92" rx="6" fill="url(#metal)" stroke="#6fb7c2" stroke-width="2"/>
      <rect x="56" y="110" width="60" height="24" rx="3" fill="#103b44" stroke="#3b9b97"/>
      <text x="86" y="126" text-anchor="middle" fill="#72f7e4" font-size="10" font-family="Arial">VSD 50 Hz</text>
      <path d="M128 136 H220 V74 H270 V175" fill="none" stroke="#f59e0b" stroke-width="2" stroke-dasharray="4,2"/>
      <rect x="242" y="74" width="84" height="132" rx="5" fill="#0d2231" stroke="#51788c" stroke-width="2"/>
      <rect x="244" y="118" width="80" height="86" fill="#144457" opacity="0.5"/>
      <rect x="272" y="98" width="24" height="44" rx="3" fill="url(#teal)" stroke="#8adbd2" stroke-width="1.5"/>
      <rect x="274" y="144" width="20" height="16" rx="2" fill="#1b3a4b" stroke="#60a5fa"/>
      <rect x="274" y="162" width="20" height="36" rx="3" fill="#234f63" stroke="#7fb0c0"/>
      <rect x="266" y="48" width="36" height="26" rx="3" fill="url(#metal)" stroke="#8baab8"/>
      <line x1="302" y1="60" x2="430" y2="60" stroke="#6fd7ca" stroke-width="4"/>
      ${point(86, 118, 'VSD Drive', 30, 26)}${point(284, 118, 'Stages / VFM', 340, 82)}${point(284, 178, 'Motor / PIP', 340, 145)}`
    );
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
