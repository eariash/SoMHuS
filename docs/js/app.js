import { grafico, fmtNum, MESES } from "./graficos.js";

const DIA = 86400000;
// Paleta categorica (validada CVD, orden fijo): azul SENAMHI, naranja, verde, violeta, magenta
const CAT = ["#0056AC", "#E8731A", "#1B9D6B", "#7A5CC7", "#C2307A"];
// Rampa ordinal de profundidad: superficial = claro, profundo = oscuro
const RAMPA = ["#5BA4DC", "#3D88CC", "#1F6DB8", "#0056AC", "#00448A", "#003267"];
const LLUVIA = "#0079C1";
const MAX_SITIOS = 5;

const VARS = [
  { id: "hsuelo", nombre: "Humedad del suelo", unidad: "%", prof: "una" },
  { id: "lamina", nombre: "Lámina de agua del perfil", unidad: "mm", prof: "hasta",
    ayuda: "Suma de la humedad volumétrica de cada capa de 10 cm desde la superficie hasta la profundidad elegida (1 % en 10 cm = 1 mm). Solo se calcula cuando todas las capas tienen dato." },
  { id: "tsuelo", nombre: "Temperatura del suelo", unidad: "°C", prof: "una" },
  { id: "pp", nombre: "Precipitación", unidad: "mm", suma: true },
  { id: "tair_med", nombre: "Temperatura del aire media", unidad: "°C" },
  { id: "tair_max", nombre: "Temperatura del aire máxima", unidad: "°C" },
  { id: "tair_min", nombre: "Temperatura del aire mínima", unidad: "°C" },
  { id: "hr_med", nombre: "Humedad relativa media", unidad: "%" },
];
const V = Object.fromEntries(VARS.map(v => [v.id, v]));
const PERIODOS = [["30", "Últimos 30 días"], ["90", "Últimos 90 días"], ["365", "Último año"], ["todo", "Todo el registro"], ["rango", "Rango personalizado"]];

let META;
const cache = { diaria: {}, decadiaria: {} };
const S = {
  tab: "serie",
  serie: { est: null, var: "hsuelo", profs: [], esc: "diaria", periodo: "365", desde: "", hasta: "" },
  anual: { est: null, var: "hsuelo", prof: null, esc: "decadiaria" },
  sitios: { ests: [], var: "hsuelo", prof: 15, esc: "diaria", periodo: "365", desde: "", hasta: "" },
};

// ---------------------------------------------------------------- utilidades
const $ = s => document.querySelector(s);
function h(tag, attrs = {}, ...hijos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, "");
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const c of hijos.flat()) if (c != null) e.append(c instanceof Node ? c : document.createTextNode(c));
  return e;
}
const est = id => META.estaciones.find(e => e.id === id);
const nombreEst = id => `${id} · ${est(id).nombre}`;
const tieneVar = (e, v) => v === "lamina" ? e.profundidades.length > 0 : e.variables.some(x => x === v || x.startsWith(v + "_"));
const profsDe = (e, v) => (v === "tsuelo"
  ? e.variables.filter(x => x.startsWith("tsuelo_")).map(x => parseInt(x.split("_")[1]))
  : e.profundidades).sort((a, b) => a - b);

function colorProf(d) {
  const t = Math.max(0, Math.min(1, (d - 5) / 110)) * (RAMPA.length - 1);
  const i = Math.min(RAMPA.length - 2, Math.floor(t)), f = t - i;
  const a = RAMPA[i].match(/\w\w/g).map(x => parseInt(x, 16)), b = RAMPA[i + 1].match(/\w\w/g).map(x => parseInt(x, 16));
  return "#" + a.map((v, k) => Math.round(v + (b[k] - v) * f).toString(16).padStart(2, "0")).join("");
}

function partes(f) { const [y, m, d] = f.split("-").map(Number); return { y, m: m - 1, d }; }
function diasDecada(y, m, d) { return d === 21 ? new Date(Date.UTC(y, m + 1, 0)).getUTCDate() - 20 : 10; }
function aX(f, esc, anioRef) {
  const { y, m, d } = partes(f);
  const yy = anioRef ?? y;
  if (esc === "diaria") return Date.UTC(yy, m, d) + DIA / 2;
  return Date.UTC(yy, m, d) + (diasDecada(y, m, d) * DIA) / 2;
}
function fmtFecha(f, esc) {
  const { y, m, d } = partes(f);
  if (esc === "diaria") return `${d} ${MESES[m]} ${y}`;
  const n = d === 1 ? 1 : d === 11 ? 2 : 3;
  return `Década ${n} · ${MESES[m]} ${y} (${d}–${d + diasDecada(y, m, d) - 1})`;
}
const sumarDias = (f, n) => new Date(Date.parse(f + "T00:00:00Z") + n * DIA).toISOString().slice(0, 10);

async function cargar(esc, id) {
  if (!cache[esc][id]) {
    cache[esc][id] = fetch(`data/${esc}/${id}.json`).then(r => {
      if (!r.ok) throw new Error(`No se pudo leer data/${esc}/${id}.json`);
      return r.json();
    });
  }
  return cache[esc][id];
}

/** Valores de una variable/profundidad para una estacion (array alineado con d.fechas). */
function valores(d, e, v, prof) {
  if (v === "hsuelo" || v === "tsuelo") return d.series[`${v}_${prof}cm`] || null;
  if (v === "lamina") {
    const capas = e.profundidades.filter(p => p <= prof).map(p => d.series[`hsuelo_${p}cm`]);
    if (!capas.length || capas.some(c => !c)) return null;
    return d.fechas.map((_, i) => {
      let s = 0;
      for (const c of capas) { if (c[i] == null) return null; s += c[i]; }
      return +s.toFixed(1);
    });
  }
  return d.series[v] || null;
}

function rangoPeriodo(st, fin) {
  if (st.periodo === "todo") return ["0000-01-01", "9999-12-31"];
  if (st.periodo === "rango") return [st.desde || "0000-01-01", st.hasta || "9999-12-31"];
  return [sumarDias(fin, -Number(st.periodo) + 1), fin];
}

function estad(vals, fechas, suma) {
  let n = 0, s = 0, s2 = 0, min = Infinity, max = -Infinity, fmin, fmax, ult = null, fult;
  const ok = [];
  vals.forEach((v, i) => {
    if (v == null) return;
    n++; s += v; s2 += v * v; ok.push(v);
    if (v < min) { min = v; fmin = fechas[i]; }
    if (v > max) { max = v; fmax = fechas[i]; }
    ult = v; fult = fechas[i];
  });
  if (!n) return { n: 0, total: vals.length };
  ok.sort((a, b) => a - b);
  const med = n % 2 ? ok[(n - 1) / 2] : (ok[n / 2 - 1] + ok[n / 2]) / 2;
  const media = s / n;
  return { n, total: vals.length, media, med, min, fmin, max, fmax, ult, fult, suma: suma ? s : null,
           sd: n > 1 ? Math.sqrt(Math.max(0, (s2 - n * media * media) / (n - 1))) : null };
}

function descargarCSV(nombre, cab, filas) {
  const txt = [cab, ...filas].map(f => f.map(c => (c == null ? "" : String(c).includes(",") ? `"${c}"` : c)).join(",")).join("\n");
  const a = h("a", { href: URL.createObjectURL(new Blob([txt], { type: "text/csv" })), download: nombre });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function vistaTabla(cab, filas, archivo) {
  const max = 400;
  const tabla = h("table", { class: "tabla" },
    h("thead", {}, h("tr", {}, cab.map(c => h("th", {}, c)))),
    h("tbody", {}, filas.slice().reverse().slice(0, max).map(f => h("tr", {}, f.map((c, i) => h(i ? "td" : "th", { scope: i ? null : "row" }, c == null ? "—" : String(c)))))));
  return h("details", { class: "datos" },
    h("summary", {}, `Ver tabla de datos (${filas.length} filas)`),
    h("div", { class: "acciones" },
      h("button", { class: "boton", type: "button", onclick: () => descargarCSV(archivo, cab, filas) }, "Descargar CSV"),
      filas.length > max ? h("span", { class: "nota" }, `Se muestran las ${max} más recientes; el CSV trae todas.`) : null),
    h("div", { class: "tabla-scroll" }, tabla));
}

// ---------------------------------------------------------------- controles
function campo(etiqueta, control) { return h("label", { class: "campo" }, h("span", {}, etiqueta), control); }

function selector(opciones, valor, cambio) {
  return h("select", { onchange: ev => cambio(ev.target.value) },
    opciones.map(([v, t]) => h("option", { value: v, selected: String(v) === String(valor) }, t)));
}

function segmentado(nombre, opciones, valor, cambio) {
  return h("div", { class: "segmentado", role: "radiogroup", "aria-label": nombre },
    opciones.map(([v, t]) => h("label", {},
      h("input", { type: "radio", name: nombre, value: v, checked: v === valor, onchange: () => cambio(v) }), h("span", {}, t))));
}

function multiple(titulo, opciones, sel, cambio, maximo) {
  const resumen = sel.length ? opciones.filter(([v]) => sel.includes(v)).map(([, t]) => t).join(", ") : "Ninguna";
  const det = h("details", { class: "multiple" },
    h("summary", {}, h("span", { class: "resumen" }, resumen)),
    h("div", { class: "menu" },
      maximo ? h("p", { class: "nota" }, `Hasta ${maximo}`) : null,
      opciones.map(([v, t, color]) => h("label", { class: "opcion" },
        h("input", { type: "checkbox", value: v, checked: sel.includes(v),
          disabled: maximo && !sel.includes(v) && sel.length >= maximo,
          onchange: ev => {
            const nuevo = ev.target.checked ? [...sel, v] : sel.filter(x => x !== v);
            if (nuevo.length) cambio(nuevo); else ev.target.checked = true;
          } }),
        color ? h("span", { class: "muestra", style: `background:${color}` }) : null,
        h("span", {}, t)))));
  det.dataset.id = titulo;
  return campo(titulo, det);
}

function controlPeriodo(st) {
  const cont = h("div", { class: "periodo" },
    selector(PERIODOS, st.periodo, v => { st.periodo = v; render(); }));
  if (st.periodo === "rango") {
    cont.append(
      h("input", { type: "date", value: st.desde, "aria-label": "Desde", onchange: ev => { st.desde = ev.target.value; render(); } }),
      h("span", { class: "nota" }, "a"),
      h("input", { type: "date", value: st.hasta, "aria-label": "Hasta", onchange: ev => { st.hasta = ev.target.value; render(); } }));
  }
  return campo("Periodo", cont);
}

const ctrlEscala = st => campo("Escala", segmentado("escala-" + S.tab, [["diaria", "Diaria"], ["decadiaria", "Decadiaria"]], st.esc, v => { st.esc = v; render(); }));
function ctrlVariable(st, e, cambio) {
  const ops = VARS.filter(v => e.every ? e.some(x => tieneVar(x, v.id)) : tieneVar(e, v.id)).map(v => [v.id, `${v.nombre} (${v.unidad})`]);
  return campo("Variable", selector(ops, st.var, v => { st.var = v; cambio?.(); render(); }));
}

// ---------------------------------------------------------------- tarjeta de grafico
function tarjeta(titulo, subtitulo, ...contenido) {
  return h("section", { class: "tarjeta" },
    h("header", {}, h("h2", {}, titulo), subtitulo ? h("p", { class: "sub" }, subtitulo) : null), ...contenido);
}
function leyenda(series, tipo = "linea") {
  if (series.length < 2) return null;
  return h("ul", { class: "leyenda" }, series.map(s =>
    h("li", {}, h("span", { class: tipo === "linea" ? "clave-linea" : "clave-caja", style: `background:${s.color}` }), s.nombre)));
}
function nodoGrafico(opts) {
  const div = h("div", { class: "lienzo" });
  queueMicrotask(() => grafico(div, opts));
  return div;
}

// ---------------------------------------------------------------- pestaña: serie temporal
async function vistaSerie(main) {
  const st = S.serie;
  const e = est(st.est);
  if (!tieneVar(e, st.var)) st.var = VARS.find(v => tieneVar(e, v.id)).id;
  const vd = V[st.var];
  const profs = vd.prof ? profsDe(e, st.var) : [];
  if (vd.prof) {
    st.profs = st.profs.filter(p => profs.includes(p));
    if (!st.profs.length) st.profs = profs.filter((_, i) => i % Math.ceil(profs.length / 4) === 0).slice(0, 4);
  }

  const filtros = h("div", { class: "filtros" },
    campo("Estación", selector(META.estaciones.map(x => [x.id, nombreEst(x.id)]), st.est, v => { st.est = v; render(); })),
    ctrlVariable(st, e),
    vd.prof ? multiple(vd.prof === "hasta" ? "Perfiles" : "Profundidades",
      profs.map(p => [p, vd.prof === "hasta" ? `0–${p + 5} cm` : `${p} cm`, colorProf(p)]), st.profs, v => { st.profs = v.sort((a, b) => a - b); render(); }) : null,
    ctrlEscala(st), controlPeriodo(st));
  main.append(filtros);

  const d = await cargar(st.esc, st.est);
  const [ini, fin] = rangoPeriodo(st, d.fechas[d.fechas.length - 1]);
  const idx = d.fechas.map((f, i) => [f, i]).filter(([f]) => f >= ini && f <= fin).map(([, i]) => i);
  const fechas = idx.map(i => d.fechas[i]);
  const x = fechas.map(f => aX(f, st.esc));
  const series = (vd.prof ? st.profs : [null]).map(p => {
    const vals = valores(d, e, st.var, p) || [];
    return {
      nombre: vd.prof === "una" ? `${p} cm` : vd.prof === "hasta" ? `0–${p + 5} cm` : vd.nombre,
      color: vd.prof ? colorProf(p) : st.var === "pp" ? LLUVIA : CAT[0],
      valores: idx.map(i => vals[i] ?? null),
    };
  });
  const fx = ms => fmtFecha(fechas[x.indexOf(ms)], st.esc);
  const escTxt = st.esc === "diaria" ? "día" : "década";

  // tarjetas de ultimo valor
  const kpis = h("div", { class: "kpis" }, series.slice(0, 4).map(s => {
    let i = s.valores.length - 1;
    while (i >= 0 && s.valores[i] == null) i--;
    if (i < 0) return h("div", { class: "kpi" }, h("span", { class: "kpi-et" }, s.nombre), h("strong", {}, "—"));
    const prev = s.valores[i - 1];
    const delta = prev != null ? s.valores[i] - prev : null;
    return h("div", { class: "kpi" },
      h("span", { class: "kpi-et" }, h("span", { class: "clave-linea", style: `background:${s.color}` }), `${vd.prof ? vd.nombre + " · " : ""}${s.nombre}`),
      h("strong", {}, fmtNum(s.valores[i]), h("small", {}, ` ${vd.unidad}`)),
      h("span", { class: "kpi-pie" }, fmtFecha(fechas[i], st.esc)),
      delta != null ? h("span", { class: "kpi-pie" }, `${delta > 0 ? "▲ +" : delta < 0 ? "▼ " : "= "}${fmtNum(delta)} ${vd.unidad} vs ${escTxt} anterior`) : null);
  }));
  main.append(kpis);

  const tipo = st.var === "pp" ? "barra" : "linea";
  main.append(tarjeta(`${vd.nombre} — ${nombreEst(st.est)}`,
    `${st.esc === "diaria" ? "Valores diarios" : "Valores decadiarios"}${vd.suma ? " (acumulado)" : " (promedio)"}, ${vd.unidad}. ${vd.ayuda || ""}`,
    leyenda(series), nodoGrafico({ x, series, tipo, unidad: vd.unidad, fmtX: fx, paso: st.esc === "diaria" ? DIA : 10 * DIA, alto: 320, titulo: vd.nombre, margenR: 76, dominioX: x.length ? [x[0], x[x.length - 1]] : null })));

  // lluvia como contexto
  if (st.var !== "pp" && d.series.pp) {
    const pp = idx.map(i => d.series.pp[i]);
    main.append(tarjeta(`Precipitación — ${nombreEst(st.est)}`, `Acumulado por ${escTxt}, mm. Mismo periodo que el gráfico anterior.`,
      nodoGrafico({ x, series: [{ nombre: "Precipitación", color: LLUVIA, valores: pp }], tipo: "barra", unidad: "mm",
        fmtX: fx, paso: st.esc === "diaria" ? DIA : 10 * DIA, alto: 160, margenR: 76, dominioX: [x[0], x[x.length - 1]] })));
  }

  // estadisticas
  main.append(tarjeta("Estadísticas del periodo", `${fmtFecha(fechas[0] || ini, st.esc)} a ${fmtFecha(fechas[fechas.length - 1] || fin, st.esc)}`,
    tablaEstad(series.map(s => ({ ...s, est: estad(s.valores, fechas, vd.suma) })), vd, st.esc),
    vistaTabla(["fecha", ...series.map(s => `${st.var}${vd.prof ? "_" + s.nombre.replace(/[ –]/g, "") : ""}`)],
      fechas.map((f, i) => [f, ...series.map(s => s.valores[i])]),
      `polaris_${st.est}_${st.var}_${st.esc}.csv`)));
}

function tablaEstad(filas, vd, esc) {
  const u = vd.unidad;
  const ff = f => f ? fmtFecha(f, esc) : "";
  return h("div", { class: "tabla-scroll" }, h("table", { class: "tabla estad" },
    h("thead", {}, h("tr", {}, ["Serie", vd.suma ? `Total (${u})` : null, `Media (${u})`, "Mediana", "Mínimo", "Máximo", "Desv. est.", "Datos válidos"].filter(Boolean).map(t => h("th", {}, t)))),
    h("tbody", {}, filas.map(f => {
      const s = f.est;
      return h("tr", {},
        h("th", { scope: "row" }, h("span", { class: "clave-linea", style: `background:${f.color}` }), f.nombre),
        vd.suma ? h("td", {}, s.n ? fmtNum(s.suma) : "—") : null,
        h("td", {}, s.n ? fmtNum(s.media) : "—"),
        h("td", {}, s.n ? fmtNum(s.med) : "—"),
        h("td", {}, s.n ? [fmtNum(s.min), h("small", {}, ff(s.fmin))] : "—"),
        h("td", {}, s.n ? [fmtNum(s.max), h("small", {}, ff(s.fmax))] : "—"),
        h("td", {}, s.n > 1 ? fmtNum(s.sd) : "—"),
        h("td", {}, `${s.n} / ${s.total}`, h("small", {}, s.total ? `${Math.round((100 * s.n) / s.total)} %` : "")));
    }))));
}

// ---------------------------------------------------------------- pestaña: comparacion interanual
async function vistaAnual(main) {
  const st = S.anual;
  const e = est(st.est);
  if (!tieneVar(e, st.var)) st.var = VARS.find(v => tieneVar(e, v.id)).id;
  const vd = V[st.var];
  const profs = vd.prof ? profsDe(e, st.var) : [];
  if (vd.prof && !profs.includes(st.prof)) st.prof = profs[Math.min(1, profs.length - 1)];

  main.append(h("div", { class: "filtros" },
    campo("Estación", selector(META.estaciones.map(x => [x.id, nombreEst(x.id)]), st.est, v => { st.est = v; render(); })),
    ctrlVariable(st, e),
    vd.prof ? campo(vd.prof === "hasta" ? "Hasta" : "Profundidad", selector(profs.map(p => [p, vd.prof === "hasta" ? `${p + 5} cm` : `${p} cm`]), st.prof, v => { st.prof = Number(v); render(); })) : null,
    ctrlEscala(st)));

  const d = await cargar(st.esc, st.est);
  const vals = valores(d, e, st.var, st.prof) || [];
  // agrupar por anio sobre un anio de referencia bisiesto (2000)
  const porAnio = new Map();
  const claves = new Set();
  d.fechas.forEach((f, i) => {
    if (vals[i] == null) return;
    const y = f.slice(0, 4), k = f.slice(5);
    if (!porAnio.has(y)) porAnio.set(y, new Map());
    porAnio.get(y).set(k, vals[i]);
    claves.add(k);
  });
  const anios = [...porAnio.keys()].sort().reverse(); // mas reciente primero
  const ks = [...claves].sort();
  const x = ks.map(k => aX(`2000-${k}`, st.esc));
  const fx = ms => { const k = ks[x.indexOf(ms)]; const { m, d: dd } = partes(`2000-${k}`); return st.esc === "diaria" ? `${dd} ${MESES[m]}` : `Década ${dd === 1 ? 1 : dd === 11 ? 2 : 3} de ${MESES[m]}`; };
  const series = anios.slice(0, CAT.length).map((y, j) => ({
    nombre: y, color: CAT[j], ancho: j === 0 ? 2.5 : 1.75, valores: ks.map(k => porAnio.get(y).get(k) ?? null),
  }));
  const etq = vd.prof === "una" ? ` a ${st.prof} cm` : vd.prof === "hasta" ? ` 0–${st.prof + 5} cm` : "";
  main.append(tarjeta(`${vd.nombre}${etq} por año — ${nombreEst(st.est)}`,
    `Cada línea es un año, superpuesto de enero a diciembre. ${st.esc === "diaria" ? "Valores diarios" : "Valores decadiarios"}, ${vd.unidad}.`,
    leyenda(series), nodoGrafico({ x, series, tipo: "linea", anual: true, unidad: vd.unidad, fmtX: fx, alto: 320, margenR: 56,
      dominioX: [Date.UTC(2000, 0, 1), Date.UTC(2000, 11, 31, 23)] })));

  // diferencia del ultimo anio vs el promedio de los anteriores
  if (anios.length >= 2) {
    const [act, ...prev] = anios;
    const dif = ks.map(k => {
      const a = porAnio.get(act).get(k);
      const p = prev.map(y => porAnio.get(y).get(k)).filter(v => v != null);
      return a == null || !p.length ? null : +(a - p.reduce((s, v) => s + v, 0) / p.length).toFixed(2);
    });
    const calido = st.var.startsWith("t");
    const div = calido ? { pos: "#D2462C", neg: "#0056AC" } : { pos: "#0056AC", neg: "#D2462C" };
    const ref = prev.length === 1 ? prev[0] : `promedio ${prev[prev.length - 1]}–${prev[0]}`;
    main.append(tarjeta(`Diferencia ${act} − ${ref}`,
      `Positivo: ${act} ${calido ? "más cálido" : st.var === "pp" ? "más lluvioso" : "más húmedo"}; negativo: ${calido ? "más frío" : st.var === "pp" ? "más seco" : "más seco"}. Solo fechas con dato en ambos.`,
      h("ul", { class: "leyenda" },
        h("li", {}, h("span", { class: "clave-caja", style: `background:${div.pos}` }), calido ? "Más cálido" : "Más húmedo"),
        h("li", {}, h("span", { class: "clave-caja", style: `background:${div.neg}` }), calido ? "Más frío" : "Más seco")),
      nodoGrafico({ x, series: [{ nombre: `${act} − ${ref}`, color: div.pos, valores: dif }], tipo: "barra", divergente: div,
        unidad: vd.unidad, fmtX: fx, paso: st.esc === "diaria" ? DIA : 10 * DIA, alto: 200, anual: true, dec: 1, margenR: 56,
        dominioX: [Date.UTC(2000, 0, 1), Date.UTC(2000, 11, 31, 23)], vacio: "No hay fechas con dato en ambos periodos." })));
  } else {
    main.append(h("p", { class: "aviso" }, "Esta estación tiene un solo año con datos: la diferencia interanual aparecerá cuando haya un segundo año."));
  }

  // tabla mensual por anio
  const filas = MESES.map((mes, m) => {
    const mm = String(m + 1).padStart(2, "0");
    return [mes, ...series.map(s => {
      const v = ks.map((k, i) => [k, s.valores[i]]).filter(([k]) => k.startsWith(mm));
      const ok = v.filter(([, x]) => x != null).map(([, x]) => x);
      if (!ok.length) return null;
      if (vd.suma) {
        const esperado = st.esc === "diaria" ? new Date(Date.UTC(Number(s.nombre), m + 1, 0)).getUTCDate() : 3;
        return ok.length >= esperado ? +ok.reduce((a, b) => a + b, 0).toFixed(1) : null;
      }
      return +(ok.reduce((a, b) => a + b, 0) / ok.length).toFixed(1);
    })];
  });
  main.append(tarjeta(`Resumen mensual por año (${vd.suma ? "total" : "media"}, ${vd.unidad})`,
    vd.suma ? "El total mensual solo se muestra con el mes completo." : "Media de los valores válidos del mes.",
    h("div", { class: "tabla-scroll" }, h("table", { class: "tabla" },
      h("thead", {}, h("tr", {}, h("th", {}, "Mes"), series.map(s => h("th", {}, h("span", { class: "clave-linea", style: `background:${s.color}` }), s.nombre)))),
      h("tbody", {}, filas.map(f => h("tr", {}, h("th", { scope: "row" }, f[0]), f.slice(1).map(v => h("td", {}, v == null ? "—" : fmtNum(v)))))))),
    vistaTabla(["mes_dia", ...series.map(s => s.nombre)], ks.map((k, i) => [k, ...series.map(s => s.valores[i])]),
      `polaris_${st.est}_${st.var}${st.prof ? "_" + st.prof + "cm" : ""}_interanual_${st.esc}.csv`)));
}

// ---------------------------------------------------------------- pestaña: comparacion entre estaciones
async function vistaSitios(main) {
  const st = S.sitios;
  const conVar = META.estaciones.filter(x => tieneVar(x, st.var));
  st.ests = st.ests.filter(id => conVar.some(x => x.id === id));
  if (!st.ests.length) st.ests = conVar.slice(0, 3).map(x => x.id);
  const vd = V[st.var];
  const ests = st.ests.map(est);
  const profs = vd.prof ? [...new Set(ests.flatMap(x => profsDe(x, st.var)))].sort((a, b) => a - b) : [];
  if (vd.prof && !profs.includes(st.prof)) st.prof = profs[Math.min(1, profs.length - 1)];

  main.append(h("div", { class: "filtros" },
    multiple("Estaciones", conVar.map(x => [x.id, nombreEst(x.id), st.ests.includes(x.id) ? CAT[st.ests.indexOf(x.id)] : null]), st.ests,
      v => { st.ests = v; render(); }, MAX_SITIOS),
    ctrlVariable(st, META.estaciones),
    vd.prof ? campo(vd.prof === "hasta" ? "Hasta" : "Profundidad", selector(profs.map(p => [p, vd.prof === "hasta" ? `${p + 5} cm` : `${p} cm`]), st.prof, v => { st.prof = Number(v); render(); })) : null,
    ctrlEscala(st), controlPeriodo(st)));

  const datos = await Promise.all(st.ests.map(id => cargar(st.esc, id)));
  const fin = datos.map(d => d.fechas[d.fechas.length - 1]).sort().pop();
  const [ini, f1] = rangoPeriodo(st, fin);
  const todas = [...new Set(datos.flatMap(d => d.fechas))].filter(f => f >= ini && f <= f1).sort();
  const x = todas.map(f => aX(f, st.esc));
  const faltan = [];
  // el color sigue a la estacion: posicion fija segun el orden de seleccion
  const series = st.ests.map((id, j) => {
    const d = datos[j], e = est(id);
    const vals = valores(d, e, st.var, st.prof);
    if (!vals) faltan.push(e);
    const map = new Map(d.fechas.map((f, i) => [f, vals?.[i] ?? null]));
    return { nombre: nombreEst(id), corto: id, color: CAT[j], valores: todas.map(f => map.get(f) ?? null) };
  });
  const etq = vd.prof === "una" ? ` a ${st.prof} cm` : vd.prof === "hasta" ? ` 0–${st.prof + 5} cm` : "";
  const fx = ms => fmtFecha(todas[x.indexOf(ms)], st.esc);
  main.append(tarjeta(`${vd.nombre}${etq} — comparación entre estaciones`,
    `${st.esc === "diaria" ? "Valores diarios" : "Valores decadiarios"}, ${vd.unidad}. ${vd.ayuda || ""}`,
    faltan.length ? h("p", { class: "aviso" }, `Sin sensor para esta selección: ${faltan.map(e => e.id + " · " + e.nombre).join(", ")}.`) : null,
    leyenda(series),
    nodoGrafico({ x, series, tipo: st.var === "pp" && series.length === 1 ? "barra" : "linea", unidad: vd.unidad, fmtX: fx,
      paso: st.esc === "diaria" ? DIA : 10 * DIA, alto: 340 })));

  const conEst = series.map(s => ({ ...s, est: estad(s.valores, todas, vd.suma) }));
  main.append(tarjeta("Estadísticas del periodo", `${todas.length ? fmtFecha(todas[0], st.esc) + " a " + fmtFecha(todas[todas.length - 1], st.esc) : ""}. Cada estación se evalúa sobre las mismas fechas.`,
    tablaEstad(conEst, vd, st.esc),
    vistaTabla(["fecha", ...series.map(s => s.corto)], todas.map((f, i) => [f, ...series.map(s => s.valores[i])]),
      `polaris_comparacion_${st.var}${st.prof ? "_" + st.prof + "cm" : ""}_${st.esc}.csv`)));
}

// ---------------------------------------------------------------- pestaña: estaciones
function vistaEstaciones(main) {
  const r = META.reglas;
  main.append(tarjeta("Estaciones de la red", "Haz clic en una estación para ver su serie.",
    h("div", { class: "tabla-scroll" }, h("table", { class: "tabla izq" },
      h("thead", {}, h("tr", {}, ["ID", "Estación", "Inicio", "Último dato", "Profundidades (cm)", "Días con humedad de suelo", "Horas descartadas (QC)"].map(t => h("th", {}, t)))),
      h("tbody", {}, META.estaciones.map(e => h("tr", { class: "clic", tabindex: 0,
        onclick: () => irSerie(e.id), onkeydown: ev => ev.key === "Enter" && irSerie(e.id) },
        h("th", { scope: "row" }, e.id), h("td", {}, e.nombre), h("td", {}, e.inicio), h("td", {}, e.fin),
        h("td", {}, e.profundidades.length ? e.profundidades.join(", ") : "sin sensores"),
        h("td", {}, e.completitud_hsuelo == null ? "—" : `${e.completitud_hsuelo} %`),
        h("td", {}, String(e.horas_descartadas)))))))));

  main.append(tarjeta("Metodología", "Cómo se pasa del dato horario de Polaris a los valores publicados.",
    h("div", { class: "prosa" },
      h("p", {}, "Los datos horarios se descargan del portal Polaris (SIAP+Micros) y no se publican tal cual: este visor muestra solo productos agregados con control de calidad."),
      h("h3", {}, "1. Control de calidad horario"),
      h("ul", {},
        h("li", {}, `Valores fuera de rango físico se descartan: humedad del suelo fuera de (${r.rangos.hsuelo[0]}, ${r.rangos.hsuelo[1]}] % (el 0 exacto es sensor sin lectura), temperatura del suelo ${r.rangos.tsuelo.join(" a ")} °C, aire ${r.rangos.tair.join(" a ")} °C, HR ${r.rangos.hr.join("–")} %, lluvia ${r.rangos.pp.join("–")} mm/h.`),
        h("li", {}, `Temperatura y HR del aire con ${r.pegado_horas} h o más de valores idénticos seguidos (sensor trabado) se descartan; en lluvia, lo mismo para valores distintos de 0.`)),
      h("h3", {}, "2. Escala diaria"),
      h("p", {}, `Media de las horas válidas del día (00:00–23:00, hora de Lima) si hay al menos ${r.min_horas} de 24. Lluvia: suma, solo con ${r.min_horas_pp} h válidas o más. Temperatura mínima/máxima: mínimo/máximo horario.`),
      h("h3", {}, "3. Escala decadiaria"),
      h("p", {}, `Tres décadas por mes: días 1–10, 11–20 y 21 al último día del mes (8 a 11 días). Media de los valores diarios si al menos el ${Math.round(r.min_frac_decada * 100)} % de los días es válido. Lluvia: suma, solo si todos los días de la década son válidos.`),
      h("h3", {}, "4. Cálculos del visor"),
      h("p", {}, V.lamina.ayuda),
      h("p", {}, "La diferencia interanual compara el año más reciente con el promedio de los años anteriores, fecha por fecha, solo donde ambos tienen dato."),
      h("p", {}, "Detalle de horas descartadas por estación y variable: ", h("a", { href: "data/control_calidad.csv", download: true }, "control_calidad.csv"), "."))));
}

function irSerie(id) { S.serie.est = id; S.tab = "serie"; render(); }

// ---------------------------------------------------------------- render general
const TABS = [["serie", "Serie temporal"], ["anual", "Comparación interanual"], ["sitios", "Entre estaciones"], ["estaciones", "Estaciones y método"]];
let turno = 0;

async function render() {
  const mio = ++turno;
  location.hash = S.tab;
  $("#tabs").replaceChildren(...TABS.map(([id, t]) => h("button", {
    class: "tab", role: "tab", type: "button", "aria-selected": String(S.tab === id), onclick: () => { S.tab = id; render(); } }, t)));
  const main = h("div", { class: "vista" });
  const viejo = $("#contenido");
  viejo.classList.add("cargando");
  try {
    if (S.tab === "serie") await vistaSerie(main);
    else if (S.tab === "anual") await vistaAnual(main);
    else if (S.tab === "sitios") await vistaSitios(main);
    else vistaEstaciones(main);
  } catch (err) {
    main.append(h("p", { class: "aviso error" }, String(err.message || err)));
  }
  if (mio !== turno) return;
  const abiertos = [...viejo.querySelectorAll("details.multiple[open]")].map(d => d.dataset.id);
  viejo.replaceChildren(main);
  for (const id of abiertos) { const d = main.querySelector(`details.multiple[data-id="${id}"]`); if (d) d.open = true; }
  viejo.classList.remove("cargando");
}

async function iniciar() {
  try {
    META = await (await fetch("data/estaciones.json")).json();
  } catch {
    $("#contenido").replaceChildren(h("p", { class: "aviso error" },
      "No se pudo leer data/estaciones.json. Si abriste el archivo directamente, sirve la carpeta docs con un servidor (python -m http.server)."));
    return;
  }
  const g = new Date(META.generado.replace("Z", ":00Z"));
  $("#actualizado").textContent = `Actualizado: ${g.toLocaleString("es-PE", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Lima" })}`;
  const conSuelo = META.estaciones.filter(e => e.profundidades.length);
  const principal = conSuelo.slice().sort((a, b) => b.completitud_hsuelo - a.completitud_hsuelo)[0] || META.estaciones[0];
  S.serie.est = principal.id;
  S.anual.est = principal.id;
  S.sitios.ests = conSuelo.slice().sort((a, b) => b.completitud_hsuelo - a.completitud_hsuelo).slice(0, 3).map(e => e.id);
  const t = location.hash.slice(1);
  if (TABS.some(([id]) => id === t)) S.tab = t;
  render();
}

document.addEventListener("click", ev => {
  for (const d of document.querySelectorAll("details.multiple[open]")) if (!d.contains(ev.target)) d.open = false;
});
iniciar();
