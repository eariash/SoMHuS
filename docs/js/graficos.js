// Graficos SVG sin dependencias: lineas o barras sobre un eje de tiempo,
// con rejilla, eje Y "redondo", crosshair + tooltip (raton y teclado) y
// etiquetas directas al final de cada linea.

const NS = "http://www.w3.org/2000/svg";
export const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const DIA = 86400000;

function el(tag, attrs = {}, parent) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
}

export function ticksY(min, max, n = 5) {
  if (min === max) { min -= 1; max += 1; }
  const paso0 = (max - min) / n;
  const mag = 10 ** Math.floor(Math.log10(paso0));
  const paso = [1, 2, 2.5, 5, 10].map(m => m * mag).find(p => p >= paso0);
  const t = [];
  for (let v = Math.floor(min / paso) * paso; v <= max + paso * 0.001; v += paso) t.push(+v.toFixed(10));
  if (t[t.length - 1] < max) t.push(t[t.length - 1] + paso);
  return t;
}

function ticksTiempo(x0, x1, ancho, anual) {
  const max = Math.max(2, Math.floor(ancho / 64));
  const d0 = new Date(x0), d1 = new Date(x1);
  let meses = [];
  for (let y = d0.getUTCFullYear(), m = d0.getUTCMonth(); Date.UTC(y, m, 1) <= x1; m++) {
    if (m > 11) { m = 0; y++; }
    const t = Date.UTC(y, m, 1);
    if (t >= x0) meses.push(t);
  }
  const span = (x1 - x0) / DIA;
  if (span < 75) { // pocas semanas: 1, 11 y 21 de cada mes (coincide con las decadas)
    const t = [];
    for (let y = d0.getUTCFullYear(), m = d0.getUTCMonth(); Date.UTC(y, m, 1) <= x1; m++) {
      if (m > 11) { m = 0; y++; }
      for (const d of [1, 11, 21]) { const v = Date.UTC(y, m, d); if (v >= x0 && v <= x1) t.push(v); }
    }
    const k = Math.ceil(t.length / max);
    return t.filter((_, i) => i % k === 0).map(v => ({ v, txt: fmtCorto(v, anual, true) }));
  }
  const k = [1, 2, 3, 4, 6, 12].find(k => meses.length / k <= max) || 12;
  meses = meses.filter(t => new Date(t).getUTCMonth() % k === 0);
  return meses.map(v => ({ v, txt: fmtCorto(v, anual, false) }));
}

function fmtCorto(v, anual, conDia) {
  const d = new Date(v);
  const mes = MESES[d.getUTCMonth()];
  if (conDia) return `${d.getUTCDate()} ${mes}`;
  if (anual) return mes;
  return d.getUTCMonth() === 0 ? `${mes} ${d.getUTCFullYear()}` : mes;
}

export function fmtNum(v, dec = 1) {
  return v == null || Number.isNaN(v) ? "—" : v.toFixed(dec);
}

function bisect(xs, x) {
  let lo = 0, hi = xs.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] < x) lo = m; else hi = m; }
  return Math.abs(xs[lo] - x) <= Math.abs(xs[hi] - x) ? lo : hi;
}

/**
 * grafico(contenedor, opciones)
 *  x:        array de ms (UTC), ordenado
 *  series:   [{nombre, color, valores:[num|null], ancho?, punteado?}]
 *  tipo:     "linea" | "barra"
 *  unidad:   texto de unidad para el tooltip
 *  fmtX:     ms -> texto (cabecera del tooltip)
 *  anual:    eje X sin anio (comparacion interanual)
 *  dominioX: [x0, x1] opcional
 *  ceroY:    incluir el 0 en el eje Y
 *  divergente: {pos, neg} colores para barras con signo
 *  alto:     px
 *  dec:      decimales del tooltip
 */
export function grafico(cont, o) {
  cont.__opts = o;
  if (!cont.__ro) {
    cont.__ro = new ResizeObserver(() => dibujar(cont));
    cont.__ro.observe(cont);
  }
  dibujar(cont);
}

function dibujar(cont) {
  const o = cont.__opts;
  const ancho = cont.clientWidth;
  if (!ancho) return;
  cont.classList.add("grafico");
  cont.replaceChildren();
  const alto = o.alto || 300;
  const dec = o.dec ?? 1;
  const vis = o.series.filter(s => s.valores.some(v => v != null));
  if (!o.x.length || !vis.length) {
    const p = document.createElement("p");
    p.className = "vacio";
    p.textContent = o.vacio || "Sin datos válidos para esta selección.";
    cont.appendChild(p);
    return;
  }

  const directas = o.tipo === "linea" && vis.length > 1 && vis.length <= 5 && o.etiquetasDirectas !== false;
  const m = { l: 44, r: o.margenR ?? (directas ? Math.min(150, 12 + 7 * Math.max(...vis.map(s => s.corto?.length || s.nombre.length))) : 14), t: 10, b: 26 };
  const W = ancho - m.l - m.r, H = alto - m.t - m.b;

  let [x0, x1] = o.dominioX || [o.x[0], o.x[o.x.length - 1]];
  const pad = o.tipo === "barra" && !o.dominioX ? (o.paso || DIA) / 2 : 0;
  x0 -= pad; x1 += pad;
  if (x1 === x0) { x0 -= DIA; x1 += DIA; }
  let ymin = Infinity, ymax = -Infinity;
  for (const s of vis) for (const v of s.valores) if (v != null) { if (v < ymin) ymin = v; if (v > ymax) ymax = v; }
  if (o.ceroY || o.tipo === "barra") { ymin = Math.min(0, ymin); ymax = Math.max(0, ymax); }
  const ty = ticksY(ymin, ymax);
  const y0 = ty[0], y1 = ty[ty.length - 1];
  const sx = x => m.l + ((x - x0) / (x1 - x0)) * W;
  const sy = v => m.t + H - ((v - y0) / (y1 - y0)) * H;

  const svg = el("svg", { width: ancho, height: alto, role: "img", "aria-label": o.titulo || "gráfico" }, cont);
  const gGrid = el("g", { class: "rejilla" }, svg);
  for (const t of ty) {
    el("line", { x1: m.l, x2: m.l + W, y1: sy(t), y2: sy(t), class: t === 0 && y0 < 0 ? "cero" : "" }, gGrid);
    const tx = el("text", { x: m.l - 6, y: sy(t) + 4, "text-anchor": "end", class: "eje" }, gGrid);
    tx.textContent = Math.abs(t) < 1e-9 ? "0" : +t.toFixed(2);
  }
  for (const t of ticksTiempo(x0, x1, W, o.anual)) {
    el("line", { x1: sx(t.v), x2: sx(t.v), y1: m.t + H, y2: m.t + H + 4, class: "marca" }, gGrid);
    const tx = el("text", { x: sx(t.v), y: m.t + H + 18, "text-anchor": "middle", class: "eje" }, gGrid);
    tx.textContent = t.txt;
  }
  el("line", { x1: m.l, x2: m.l + W, y1: m.t + H, y2: m.t + H, class: "base" }, gGrid);

  const gData = el("g", {}, svg);
  if (o.tipo === "barra") {
    const s = vis[0];
    const bw = Math.max(1, (W * (o.paso || DIA)) / (x1 - x0) - 2);
    const base = sy(Math.max(y0, Math.min(0, y1)));
    s.valores.forEach((v, i) => {
      if (v == null || v === 0) return;
      const x = sx(o.x[i]) - bw / 2, y = sy(v);
      const color = o.divergente ? (v >= 0 ? o.divergente.pos : o.divergente.neg) : s.color;
      const h = Math.abs(base - y);
      const r = Math.min(4, bw / 2, h);
      // barra con el extremo de datos redondeado y anclada a la linea base
      const arriba = v >= 0;
      const yTop = arriba ? y : base, yBot = arriba ? base : y;
      const d = arriba
        ? `M${x},${yBot}V${yTop + r}Q${x},${yTop} ${x + r},${yTop}H${x + bw - r}Q${x + bw},${yTop} ${x + bw},${yTop + r}V${yBot}Z`
        : `M${x},${yTop}V${yBot - r}Q${x},${yBot} ${x + r},${yBot}H${x + bw - r}Q${x + bw},${yBot} ${x + bw},${yBot - r}V${yTop}Z`;
      el("path", { d, fill: color }, gData);
    });
  } else {
    for (const s of vis) {
      let d = "", abierto = false;
      s.valores.forEach((v, i) => {
        if (v == null) { abierto = false; return; }
        d += `${abierto ? "L" : "M"}${sx(o.x[i]).toFixed(1)},${sy(v).toFixed(1)}`;
        const aislado = !abierto && (s.valores[i + 1] == null);
        if (aislado) el("circle", { cx: sx(o.x[i]), cy: sy(v), r: 2, fill: s.color }, gData);
        abierto = true;
      });
      el("path", { d, fill: "none", stroke: s.color, "stroke-width": s.ancho || 2, "stroke-linejoin": "round",
                   "stroke-linecap": "round", "stroke-dasharray": s.punteado ? "5 4" : "" }, gData);
    }
    if (directas) {
      const etq = vis.map(s => {
        let i = s.valores.length - 1;
        while (i >= 0 && s.valores[i] == null) i--;
        return { s, y: sy(s.valores[i]) };
      }).sort((a, b) => a.y - b.y);
      for (let i = 1; i < etq.length; i++) if (etq[i].y - etq[i - 1].y < 13) etq[i].y = etq[i - 1].y + 13;
      const exceso = etq.length ? etq[etq.length - 1].y - (m.t + H) : 0;
      if (exceso > 0) etq.forEach(e => (e.y -= exceso));
      for (const e of etq) {
        el("line", { x1: m.l + W + 3, x2: m.l + W + 9, y1: e.y, y2: e.y, stroke: e.s.color, "stroke-width": 2 }, svg);
        const t = el("text", { x: m.l + W + 12, y: e.y + 4, class: "etiqueta" }, svg);
        t.textContent = e.s.corto || e.s.nombre;
      }
    }
  }

  // --- capa de hover: crosshair + tooltip ---
  const cruz = el("line", { y1: m.t, y2: m.t + H, class: "cruz", visibility: "hidden" }, svg);
  const puntos = vis.map(s => el("circle", { r: 4, fill: s.color, class: "punto", visibility: "hidden" }, svg));
  const zona = el("rect", { x: m.l, y: m.t, width: W, height: H, fill: "transparent" }, svg);
  const tip = document.createElement("div");
  tip.className = "tooltip";
  tip.hidden = true;
  cont.appendChild(tip);
  svg.setAttribute("tabindex", "0");
  let idx = null;

  const mostrar = i => {
    idx = i;
    const xp = sx(o.x[i]);
    cruz.setAttribute("x1", xp); cruz.setAttribute("x2", xp); cruz.setAttribute("visibility", "visible");
    vis.forEach((s, k) => {
      const v = s.valores[i];
      const p = puntos[k];
      if (v == null || o.tipo === "barra") { p.setAttribute("visibility", "hidden"); return; }
      p.setAttribute("cx", xp); p.setAttribute("cy", sy(v)); p.setAttribute("visibility", "visible");
    });
    tip.replaceChildren();
    const h = document.createElement("div");
    h.className = "tt-fecha";
    h.textContent = o.fmtX(o.x[i]);
    tip.appendChild(h);
    for (const s of vis) {
      const v = s.valores[i];
      const fila = document.createElement("div");
      fila.className = "tt-fila";
      const k = document.createElement("span");
      k.className = "tt-clave";
      k.style.background = o.divergente ? (v >= 0 ? o.divergente.pos : o.divergente.neg) : s.color;
      const b = document.createElement("strong");
      b.textContent = v == null ? "sin dato" : `${o.divergente && v > 0 ? "+" : ""}${fmtNum(v, dec)} ${o.unidad || ""}`;
      const n = document.createElement("span");
      n.className = "tt-nombre";
      n.textContent = s.nombre;
      fila.append(k, b, n);
      tip.appendChild(fila);
    }
    tip.hidden = false;
    const tw = tip.offsetWidth;
    tip.style.left = `${xp + 12 + tw > ancho ? xp - tw - 12 : xp + 12}px`;
    tip.style.top = `${m.t + 4}px`;
  };
  const ocultar = () => {
    idx = null;
    tip.hidden = true;
    cruz.setAttribute("visibility", "hidden");
    puntos.forEach(p => p.setAttribute("visibility", "hidden"));
  };
  zona.addEventListener("pointermove", ev => {
    const r = svg.getBoundingClientRect();
    const x = x0 + ((ev.clientX - r.left - m.l) / W) * (x1 - x0);
    mostrar(bisect(o.x, x));
  });
  zona.addEventListener("pointerleave", ocultar);
  svg.addEventListener("keydown", ev => {
    if (ev.key === "ArrowRight" || ev.key === "ArrowLeft") {
      ev.preventDefault();
      const d = ev.key === "ArrowRight" ? 1 : -1;
      mostrar(Math.max(0, Math.min(o.x.length - 1, idx == null ? (d > 0 ? 0 : o.x.length - 1) : idx + d)));
    } else if (ev.key === "Escape") ocultar();
  });
  svg.addEventListener("blur", ocultar);
}
