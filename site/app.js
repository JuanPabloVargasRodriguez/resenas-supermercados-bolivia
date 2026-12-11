"use strict";
/* Tablero de reseñas de supermercados.
   Todo número que se muestra sale de data/*.json, que genera el pipeline (src/procesar.py).
   Si un archivo no se puede leer, se muestra un error y no se dibuja nada con ceros. */

const ARCHIVOS = ["meta", "indicadores", "sucursales", "trimestral", "temas", "modelo", "predicciones", "monitoreo"];
const D = {};
const graficos = {};
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const MOV_REDUCIDO = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let C = {};          // colores leídos de styles.css
let COLORES = {};    // color fijo por cadena (sigue a la entidad, nunca al orden)

const fmt = (v, dec = 1) => v === null || v === undefined || Number.isNaN(v) ? "—"
  : Number(v).toLocaleString("es-BO", { minimumFractionDigits: dec, maximumFractionDigits: dec });
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const alfa = (hex, a) => hex + Math.round(a * 255).toString(16).padStart(2, "0");
const $ = id => document.getElementById(id);

/* ------------------------------------------------------------------ datos */
async function cargar() {
  const respuestas = await Promise.all(ARCHIVOS.map(async n => {
    const r = await fetch(`data/${n}.json`, { cache: "no-store" });
    if (!r.ok) throw new Error(`No se pudo leer data/${n}.json (HTTP ${r.status})`);
    try { return [n, await r.json()]; } catch (e) { throw new Error(`data/${n}.json no es un JSON válido`); }
  }));
  respuestas.forEach(([n, v]) => { D[n] = v; });
  if (!Array.isArray(D.sucursales) || !D.sucursales.length) throw new Error("data/sucursales.json no tiene sucursales");
  if (!D.indicadores || D.indicadores.pct_negativas?.valor == null) throw new Error("data/indicadores.json está incompleto");
}

/* ------------------------------------------------------------ utilidades */
function animarNumero(el, hasta, dec = 0, sufijo = "") {
  if (hasta === null || hasta === undefined || Number.isNaN(hasta)) { el.textContent = "—"; return; }
  const desde = Number(el.dataset.valor ?? 0);
  el.dataset.valor = hasta;
  if (MOV_REDUCIDO) { el.innerHTML = fmt(hasta, dec) + sufijo; return; }
  const t0 = performance.now(), dur = 1100;
  const paso = t => {
    const p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3);
    el.innerHTML = fmt(desde + (hasta - desde) * e, dec) + sufijo;
    if (p < 1) requestAnimationFrame(paso);
  };
  requestAnimationFrame(paso);
}

function grafico(id, cfg) {
  if (graficos[id]) graficos[id].destroy();
  graficos[id] = new Chart($(id), cfg);
  return graficos[id];
}

/* Gráficos del explorador: se crean cuando entran en pantalla (para que se vea la animación)
   y, si ya existen, se actualizan en su lugar para que las barras y líneas transicionen. */
const pendientes = {}, yaVisibles = new Set();
const obsGraficos = new IntersectionObserver(ents => ents.forEach(e => {
  if (!e.isIntersecting) return;
  const id = e.target.id;
  yaVisibles.add(id); obsGraficos.unobserve(e.target);
  if (pendientes[id]) { grafico(id, pendientes[id]); delete pendientes[id]; }
}), { threshold: .25 });

function dibujar(id, cfg) {
  const g = graficos[id];
  if (g) {
    g.data.labels = cfg.data.labels;
    cfg.data.datasets.forEach((d, i) => { if (g.data.datasets[i]) Object.assign(g.data.datasets[i], d); else g.data.datasets.push(d); });
    g.data.datasets.length = cfg.data.datasets.length;
    g.options = cfg.options;
    g.update();
    return;
  }
  if (MOV_REDUCIDO || yaVisibles.has(id)) { grafico(id, cfg); return; }
  pendientes[id] = cfg;
  obsGraficos.observe($(id));
}

// Barras que aparecen una tras otra solo la primera vez; después, transiciones suaves.
const escalonado = (paso = 22) => MOV_REDUCIDO ? {} : {
  delay: c => (c.type === "data" && c.mode === "default" && !c.chart.$listo) ? c.dataIndex * paso + c.datasetIndex * 60 : 0,
  onComplete: c => { c.chart.$listo = true; },
};

// Línea que se dibuja de izquierda a derecha (patrón "progressive line" de Chart.js).
function lineaProgresiva(n, total = 1500) {
  if (MOV_REDUCIDO) return {};
  const d = total / Math.max(n, 1);
  const yPrevio = c => c.index === 0 ? c.chart.scales.y.getPixelForValue(0)
    : c.chart.getDatasetMeta(c.datasetIndex).data[c.index - 1].getProps(["y"], true).y;
  return {
    x: { type: "number", easing: "linear", duration: d, from: NaN, delay(c) { if (c.type !== "data" || c.xIniciado) return 0; c.xIniciado = true; return c.index * d; } },
    y: { type: "number", easing: "linear", duration: d, from: yPrevio, delay(c) { if (c.type !== "data" || c.yIniciado) return 0; c.yIniciado = true; return c.index * d; } },
  };
}

// Línea de referencia vertical (promedio) para barras horizontales.
const lineaRef = {
  id: "lineaRef",
  afterDatasetsDraw(chart, _a, o) {
    if (!o || o.valor == null || !o.visible) return;
    const { ctx, chartArea: a, scales: { x } } = chart;
    const px = x.getPixelForValue(o.valor);
    ctx.save();
    ctx.strokeStyle = C.tinta; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]);
    ctx.beginPath(); ctx.moveTo(px, a.top); ctx.lineTo(px, a.bottom); ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = "700 12px " + C.fuente; ctx.fillStyle = C.tinta;
    const txt = o.texto, w = ctx.measureText(txt).width;
    const xTxt = Math.min(px + 6, a.right - w - 2);
    ctx.fillStyle = "rgba(255,255,255,.9)"; ctx.fillRect(xTxt - 3, a.bottom - 22, w + 6, 18);
    ctx.fillStyle = C.tinta; ctx.fillText(txt, xTxt, a.bottom - 9);
    ctx.restore();
  },
};

function configurarChart() {
  C = {
    tinta: css("--tinta"), tinta2: css("--tinta-2"), linea: css("--linea"), eje: css("--eje"),
    queja: css("--queja"), sinQueja: css("--sin-queja"), neutro: css("--neutro"), fuente: css("--fuente"),
  };
  COLORES = { "Hipermaxi": css("--hipermaxi"), "Fidalga": css("--fidalga"), "IC Norte": css("--icnorte"), "Ketal": css("--ketal") };
  Chart.register(lineaRef);
  Object.assign(Chart.defaults, { color: C.tinta2, borderColor: C.linea, maintainAspectRatio: false });
  Chart.defaults.font.family = C.fuente;
  Chart.defaults.font.size = 12;
  Chart.defaults.animation.duration = MOV_REDUCIDO ? 0 : 900;
  Chart.defaults.animation.easing = "easeOutQuart";
  Chart.defaults.elements.bar.borderRadius = 4;
  Chart.defaults.elements.bar.borderSkipped = "start";
  Chart.defaults.elements.line.borderWidth = 2;
  Chart.defaults.elements.point.radius = 3;
  Chart.defaults.elements.point.hoverRadius = 6;
  Object.assign(Chart.defaults.plugins.tooltip, {
    backgroundColor: "#0d1321", titleColor: "#fff", bodyColor: "#dfe5ee", padding: 12, cornerRadius: 10,
    titleFont: { weight: "700", size: 13 }, bodyFont: { size: 12 }, boxPadding: 6, usePointStyle: true,
  });
  Chart.defaults.plugins.legend.labels.usePointStyle = true;
  Chart.defaults.plugins.legend.labels.boxWidth = 8;
  Chart.defaults.scale.grid.color = C.linea;
  Chart.defaults.scale.border.color = C.eje;
}

const ejeX = (titulo, extra = {}) => ({ grid: { color: C.linea }, title: { display: !!titulo, text: titulo, color: C.tinta2 }, ...extra });
const sinGrilla = (extra = {}) => ({ grid: { display: false }, ...extra });

/* ----------------------------------------------------------------- portada */
function portada() {
  const I = D.indicadores, m = D.meta;
  const cif = [
    [I.resenas_google, 0, "reseñas en Google de las sucursales activas"],
    [I.sucursales_activas + I.sucursales_cerradas, 0, "sucursales analizadas"],
    [I.resenas_capturadas, 0, "reseñas capturadas y leídas"],
    [m.cadenas.length, 0, "cadenas de supermercados"],
  ];
  $("cifras").innerHTML = cif.map(([, , t]) => `<div class="cifra"><b>0</b><span>${esc(t)}</span></div>`).join("");
  [...$("cifras").querySelectorAll("b")].forEach((b, i) => setTimeout(() => animarNumero(b, cif[i][0], cif[i][1]), 350 + i * 120));

  const gen = new Date(m.generado).toLocaleString("es-BO", { dateStyle: "long", timeStyle: "short" });
  $("meta").innerHTML =
    `Capturas del ${m.capturas.map(esc).join(" y ")} · Reseñas publicadas entre ${esc(m.periodo_resenas[0])} y ${esc(m.periodo_resenas[1])} · ` +
    `Generado el ${esc(gen)} · Commit <a href="${esc(m.commit_url)}">${esc(m.commit_corto)}</a>`;
  $("pie").innerHTML =
    `Fuente: ${esc(m.fuente)}. Estudio independiente con fines académicos, sin vínculo con las cadenas. ` +
    `<a href="${esc(m.repositorio)}">Código en GitHub</a> · Commit <a href="${esc(m.commit_url)}">${esc(m.commit_corto)}</a> · Generado el ${esc(gen)}.`;
  $("fuentes").innerHTML = [
    `<li><strong>Fuente:</strong> ${esc(m.fuente)}, búsquedas de ${m.cadenas.map(esc).join(", ")} en Bolivia.</li>`,
    `<li><strong>Periodo:</strong> reseñas publicadas entre ${esc(m.periodo_resenas[0])} y ${esc(m.periodo_resenas[1])}; capturas del ${m.capturas.map(esc).join(" y ")}.</li>`,
    `<li><strong>Unidades:</strong> porcentajes de reseñas; calificación en estrellas de 1 a 5; probabilidad de queja de 0 a 100 %.</li>`,
    `<li><strong>Limpieza:</strong> se excluyen bancos, cafeterías, farmacias y tiendas que comparten el nombre de la cadena; las reglas y sus conteos están en <code>data/reglas_calidad.json</code>.</li>`,
    `<li><strong>Versión:</strong> commit <a href="${esc(m.commit_url)}">${esc(m.commit_corto)}</a>, generado el ${esc(gen)}.</li>`,
  ].join("");
}

/* --------------------------------------------------------------- historia */
const activasConVolumen = () => D.sucursales.filter(s => !s.cerrado && s.total_resenas >= 100)
  .sort((a, b) => b.pct_negativas - a.pct_negativas);

function pasosHistoria() {
  const I = D.indicadores;
  const act = activasConVolumen();
  const peor = act[0], mejor = act[act.length - 1];
  // pico con al menos 20 reseñas, para no exagerar con trimestres de pocas reseñas
  const ketal = D.trimestral.filter(t => t.cadena === "Ketal" && t.resenas >= 20);
  const pico = ketal.reduce((a, b) => (b.pct_negativas > a.pct_negativas ? b : a), ketal[0] || {});
  const m = D.modelo.metricas_prueba, nom = Object.keys(m);
  const punto = c => `<i class="punto" style="background:${COLORES[c]}"></i>`;
  const trim = q => q ? q.replace(/(\d{4})Q(\d)/, "$2.º trimestre de $1") : "";
  return [
    { escena: "sucursales", estado: "neutro", titulo: "Reseñas negativas por sucursal",
      html: `<span class="num">01 · EL PUNTO DE PARTIDA</span><h3>${fmt(act.length, 0)} sucursales, ${fmt(I.resenas_google, 0)} opiniones</h3>
      <p>Cada barra es una sucursal activa con al menos 100 reseñas en Google Maps. Su largo es el porcentaje de reseñas con <strong>1 o 2 estrellas</strong>, es decir, las quejas.</p>` },
    { escena: "sucursales", estado: "promedio", titulo: "Reseñas negativas por sucursal",
      html: `<span class="num">02 · LA MEDIA</span><h3>Una de cada catorce reseñas es una queja</h3>
      <span class="grande">${fmt(I.pct_negativas.valor)} %</span>
      <p>Es el promedio ponderado por volumen. Las sucursales <span class="marca-texto">por encima de la línea</span> se marcan en rojo.</p>` },
    { escena: "sucursales", estado: "cadenas", titulo: "Reseñas negativas por sucursal, por cadena",
      html: `<span class="num">03 · LA SORPRESA</span><h3>La sucursal pesa más que la marca</h3>
      <p>Pintadas por cadena, las barras se mezclan. La peor sucursal (<strong>${esc(peor.sucursal)}</strong>, ${fmt(peor.pct_negativas)} %) tiene ${fmt(peor.pct_negativas / Math.max(mejor.pct_negativas, .1), 0)} veces más quejas que la mejor (<strong>${esc(mejor.sucursal)}</strong>, ${fmt(mejor.pct_negativas)} %).</p>
      <p>${Object.keys(COLORES).filter(c => act.some(s => s.cadena === c)).map(c => punto(c) + esc(c)).join(" &nbsp; ")}</p>` },
    { escena: "respuestas", titulo: "Reseñas negativas capturadas y cuántas recibieron respuesta",
      html: `<span class="num">04 · EL SILENCIO</span><h3>Casi nadie contesta</h3>
      <span class="grande">${fmt(I.negativas_con_respuesta, 0)} de ${fmt(I.negativas_capturadas, 0)}</span>
      <p>Entre las reseñas negativas que capturamos, solo el <strong>${fmt(I.pct_respuesta_negativas.valor)} %</strong> tiene una respuesta del negocio. Cada cuadrado es una queja.</p>` },
    { escena: "ketal", titulo: "% de reseñas negativas por trimestre",
      html: `<span class="num">05 · LA ALERTA</span><h3>Ketal: las reseñas anunciaron el cierre</h3>
      <p>Las ${fmt(I.sucursales_cerradas, 0)} sucursales de Ketal capturadas figuran hoy como <strong>cerradas permanentemente</strong>. En el ${esc(trim(pico.trimestre))}, el ${fmt(pico.pct_negativas)} % de sus ${fmt(pico.resenas, 0)} reseñas ya eran quejas.</p>
      <blockquote>"ya casi no tiene nada" · "productos cerca del vencimiento" · "siempre cerrado"</blockquote>` },
    { escena: "palabras", titulo: "Palabras con más peso en el modelo",
      html: `<span class="num">06 · EL MODELO</span><h3>Una máquina que lee la queja</h3>
      <p>Entrenamos un modelo que solo mira el <strong>texto</strong> de la reseña y la cadena. Palabras como <em>"no"</em>, <em>"mal"</em> o <em>"pésima"</em> lo empujan hacia la queja; <em>"excelente"</em> o <em>"variedad"</em>, en sentido contrario.</p>` },
    { escena: "metricas", titulo: "F1 en reseñas recientes que el modelo no vio",
      html: `<span class="num">07 · ¿FUNCIONA?</span><h3>Más del doble que adivinar por la cadena</h3>
      <span class="grande">F1 ${fmt(m[nom[0]].f1_negativa, 2)}</span>
      <p>Frente a ${fmt(m[nom[1]].f1_negativa, 2)} de una referencia que usa la tasa de quejas de cada cadena. Sirve para marcar comentarios sin estrellas (WhatsApp, buzón) que merecen atención.</p>
      <p><a href="#explorar">Explorá los datos por tu cuenta ↓</a></p>` },
  ];
}

const historia = { creadas: new Set(), actual: null };

function escenaSucursales(estado) {
  const d = activasConVolumen();
  const prom = D.indicadores.pct_negativas.valor;
  const colores = d.map(s => estado === "neutro" ? C.neutro
    : estado === "promedio" ? (s.pct_negativas > prom ? C.queja : C.neutro) : COLORES[s.cadena]);
  if (!graficos["h-sucursales"]) {
    grafico("h-sucursales", {
      type: "bar",
      data: { labels: d.map(s => s.sucursal), datasets: [{ data: d.map(s => s.pct_negativas), backgroundColor: colores, barPercentage: .82, categoryPercentage: .9 }] },
      options: { indexAxis: "y",
        plugins: { legend: { display: false }, lineaRef: { valor: prom, texto: `media ${fmt(prom)} %`, visible: estado !== "neutro" },
          tooltip: { callbacks: { label: c => `${fmt(d[c.dataIndex].pct_negativas)} % negativas · ${fmt(d[c.dataIndex].total_resenas, 0)} reseñas` } } },
        scales: { x: ejeX("% de reseñas con 1 o 2 estrellas", { beginAtZero: true }), y: sinGrilla({ ticks: { autoSkip: false, font: { size: window.innerWidth < 600 ? 8 : 10 } } }) } },
    });
  } else {
    const g = graficos["h-sucursales"];
    g.data.datasets[0].backgroundColor = colores;
    g.options.plugins.lineaRef.visible = estado !== "neutro";
    g.update();
  }
}

function escenaRespuestas() {
  const I = D.indicadores, n = I.negativas_capturadas, r = I.negativas_con_respuesta;
  const w = $("waffle");
  if (!w.childElementCount) {
    w.setAttribute("aria-label", `${n} reseñas negativas, ${r} con respuesta del negocio`);
    w.innerHTML = Array.from({ length: n }, (_, i) =>
      `<i class="${i < r ? "resp" : "neg"}" style="transition-delay:${MOV_REDUCIDO ? 0 : i * 4}ms"></i>`).join("");
    $("waffle-leyenda").innerHTML =
      `<span><i class="punto" style="background:${C.queja}"></i>Sin respuesta (${fmt(n - r, 0)})</span>` +
      `<span><i class="punto" style="background:${css("--icnorte")}"></i>Con respuesta del negocio (${fmt(r, 0)})</span>`;
  }
}

function escenaKetal() {
  if (graficos["h-ketal"]) return;
  const tri = [...new Set(D.trimestral.map(t => t.trimestre))].sort();
  const cad = ["Ketal", ...Object.keys(COLORES).filter(c => c !== "Ketal" && D.trimestral.some(t => t.cadena === c))];
  grafico("h-ketal", {
    type: "line",
    data: { labels: tri.map(q => q.replace("Q", " T")), datasets: cad.map(c => {
      const k = c === "Ketal";
      return { label: c, spanGaps: true, tension: .3, borderColor: k ? COLORES.Ketal : alfa(COLORES[c], .45),
        backgroundColor: k ? alfa(COLORES.Ketal, .12) : COLORES[c], fill: k, borderWidth: k ? 3.5 : 1.5,
        pointRadius: k ? 4 : 0, pointBackgroundColor: k ? COLORES.Ketal : COLORES[c], pointBorderColor: "#fff", pointBorderWidth: 2,
        order: k ? 0 : 1,
        data: tri.map(q => { const x = D.trimestral.find(t => t.cadena === c && t.trimestre === q && t.resenas >= 10); return x ? x.pct_negativas : null; }) };
    }) },
    options: { interaction: { mode: "nearest", intersect: false }, animations: lineaProgresiva(tri.length, 1800),
      plugins: { legend: { position: "top", align: "start" },
        tooltip: { callbacks: { label: c => { const q = tri[c.dataIndex]; const x = D.trimestral.find(t => t.cadena === c.dataset.label && t.trimestre === q);
          return x ? `${c.dataset.label}: ${fmt(x.pct_negativas)} % de ${x.resenas} reseñas` : ""; } } } },
      scales: { y: ejeX("% negativas", { beginAtZero: true }), x: sinGrilla() } },
  });
}

function palabrasTop() {
  const p0 = D.modelo.palabras.filter(p => !p.variable.startsWith("cadena=")).sort((a, b) => b.coeficiente - a.coeficiente);
  return [...p0.filter(p => p.coeficiente > 0).slice(0, 8), ...p0.filter(p => p.coeficiente < 0).slice(-8)];
}

function cfgPalabras() {
  const pal = palabrasTop();
  return {
    type: "bar",
    data: { labels: pal.map(p => p.variable), datasets: [{ data: pal.map(p => p.coeficiente),
      backgroundColor: pal.map(p => p.coeficiente > 0 ? C.queja : C.sinQueja), barPercentage: .8 }] },
    options: { indexAxis: "y", animation: escalonado(45),
      plugins: { legend: { display: false },
        tooltip: { callbacks: { label: c => [`coeficiente ${fmt(pal[c.dataIndex].coeficiente, 2)}`, `SHAP medio |valor| ${fmt(pal[c.dataIndex].shap_medio_abs, 3)}`,
          pal[c.dataIndex].coeficiente > 0 ? "empuja hacia queja" : "aleja de la queja"] } } },
      scales: { x: ejeX("← aleja de la queja · coeficiente · empuja hacia la queja →"), y: sinGrilla({ ticks: { font: { size: 12, weight: "600" }, color: C.tinta } }) } },
  };
}

function cfgMetricas() {
  const m = D.modelo.metricas_prueba, nom = Object.keys(m);
  return {
    type: "bar",
    data: { labels: nom.map(n => n.replace("referencia: ", "ref.: ")), datasets: [
      { label: "F1", data: nom.map(n => m[n].f1_negativa), backgroundColor: nom.map((_, i) => i === 0 ? COLORES.Hipermaxi : C.neutro), barPercentage: .6 }] },
    options: { animation: escalonado(180), plugins: { legend: { display: false },
        tooltip: { callbacks: { label: c => { const v = m[nom[c.dataIndex]]; return [`F1 ${fmt(v.f1_negativa, 2)}`, `Precisión ${fmt(v.precision_negativa, 2)} · Recall ${fmt(v.recall_negativa, 2)}`, `AP ${fmt(v.precision_promedio_AP, 2)}`]; } } } },
      scales: { y: ejeX("F1 de la clase negativa", { beginAtZero: true, max: 1 }), x: sinGrilla({ ticks: { color: C.tinta, font: { weight: "600" } } }) } },
  };
}

function mostrarEscena(p) {
  document.querySelectorAll(".escena").forEach(e => e.classList.toggle("activa", e.dataset.escena === p.escena));
  $("panel-titulo").textContent = p.titulo;
  const notas = {
    sucursales: "Fuente: distribución de estrellas de Google Maps por sucursal, vía Apify. Pasá el cursor sobre una barra.",
    respuestas: "Fuente: reseñas negativas capturadas (1 y 2 estrellas) y el campo de respuesta del propietario.",
    ketal: "Trimestres con 10 o más reseñas capturadas. Ketal deja de tener reseñas tras su cierre.",
    palabras: "Coeficientes de la regresión logística sobre TF-IDF. Rojo: empuja a queja; azul: la aleja.",
    metricas: "Partición temporal: la prueba usa las reseñas más recientes.",
  };
  $("panel-nota").textContent = notas[p.escena] || "";
  if (p.escena === "sucursales") escenaSucursales(p.estado);
  if (p.escena === "respuestas") escenaRespuestas();
  if (p.escena === "ketal") escenaKetal();
  if (p.escena === "palabras" && !graficos["h-palabras"]) grafico("h-palabras", cfgPalabras());
  if (p.escena === "metricas" && !graficos["h-metricas"]) grafico("h-metricas", cfgMetricas());
}

function montarHistoria() {
  const pasos = pasosHistoria();
  $("pasos").innerHTML = pasos.map((p, i) => `<article class="paso" data-i="${i}"><div class="paso-in">${p.html}</div></article>`).join("");
  const obs = new IntersectionObserver(ents => {
    ents.forEach(e => {
      if (!e.isIntersecting) return;
      const i = Number(e.target.dataset.i);
      if (historia.actual === i) return;
      historia.actual = i;
      document.querySelectorAll(".paso").forEach(el => el.classList.toggle("activo", el === e.target));
      mostrarEscena(pasos[i]);
    });
  }, { rootMargin: "-45% 0px -45% 0px" });
  document.querySelectorAll(".paso").forEach(el => obs.observe(el));
  document.querySelector(".paso").classList.add("activo");
  historia.actual = 0;
  mostrarEscena(pasos[0]);
}

/* ------------------------------------------------------------- explorador */
function filtros() {
  return { cadena: $("f-cadena").value, region: $("f-region").value, cerradas: $("f-cerradas").checked };
}
const pasa = (x, f) => (!f.cadena || x.cadena === f.cadena) && (!f.region || x.region === f.region);

// Pasar el cursor por una cadena de la leyenda resalta sus barras; un clic filtra por ella.
function resaltarCadena(cadena) {
  const g = graficos["g-sucursales"]; if (!g) return;
  const f = filtros();
  const d = D.sucursales.filter(s => pasa(s, f) && (f.cerradas || !s.cerrado) && s.total_resenas >= 100).sort((a, b) => b.pct_negativas - a.pct_negativas);
  g.data.datasets[0].backgroundColor = d.map(s => {
    const base = s.cerrado ? alfa(COLORES[s.cadena], .35) : COLORES[s.cadena];
    return !cadena || s.cadena === cadena ? base : alfa(COLORES[s.cadena], .12);
  });
  g.update();
}

function llenarFiltros() {
  const cad = Object.keys(COLORES).filter(c => D.sucursales.some(s => s.cadena === c));
  const reg = [...new Set(D.sucursales.map(s => s.region))].sort();
  for (const [id, vals] of [["f-cadena", cad], ["f-region", reg]]) {
    const sel = $(id);
    vals.forEach(v => sel.insertAdjacentHTML("beforeend", `<option>${esc(v)}</option>`));
    sel.addEventListener("change", pintar);
  }
  $("f-cerradas").addEventListener("change", pintar);
  $("f-limpiar").addEventListener("click", () => { $("f-cadena").value = ""; $("f-region").value = ""; $("f-cerradas").checked = false; pintar(); });
  $("f-errores").addEventListener("change", tablaPredicciones);
  let t; $("f-buscar").addEventListener("input", () => { clearTimeout(t); t = setTimeout(tablaPredicciones, 200); });
  $("leyenda-cadenas").innerHTML = cad.map(c => `<button type="button" class="chip-cadena" data-cadena="${esc(c)}" title="Filtrar por ${esc(c)}"><i class="punto" style="background:${COLORES[c]}"></i>${esc(c)}</button>`).join("") +
    `<span><i class="punto" style="background:${alfa(COLORES.Ketal, .35)};outline:1px dashed ${C.tinta2}"></i>Cerrada</span>`;
  document.querySelectorAll(".chip-cadena").forEach(b => {
    b.addEventListener("mouseenter", () => resaltarCadena(b.dataset.cadena));
    b.addEventListener("mouseleave", () => resaltarCadena(null));
    b.addEventListener("click", () => { $("f-cadena").value = $("f-cadena").value === b.dataset.cadena ? "" : b.dataset.cadena; pintar(); });
  });
}

// Indicadores con las mismas fórmulas que src/procesar.py
function calcular(f) {
  const suc = D.sucursales.filter(s => pasa(s, f) && !s.cerrado);
  const tot = suc.reduce((a, s) => a + (s.total_resenas || 0), 0);
  const neg = suc.reduce((a, s) => a + (s.pct_negativas ?? 0) / 100 * (s.total_resenas || 0), 0);
  const cal = tot ? suc.reduce((a, s) => a + s.calificacion * s.total_resenas, 0) / tot : null;
  return { suc, tot, pct: tot ? neg / tot * 100 : null, cal };
}

let kpisVistos = false;
function kpis(f) {
  const { suc, tot, pct, cal } = calcular(f);
  const I = D.indicadores, glob = I.pct_negativas.valor;
  const estado = pct == null ? "" : pct > glob + .05
    ? `<span class="estado malo">▲ ${fmt(pct - glob)} pts sobre el total</span>`
    : pct < glob - .05 ? `<span class="estado ok">▼ ${fmt(glob - pct)} pts bajo el total</span>` : "";
  const tarjetas = [
    { k: "neg", v: pct, dec: 1, suf: "<small>%</small>", n: "Reseñas negativas", fo: I.pct_negativas.formula, c: C.queja, extra: estado },
    { k: "cal", v: cal, dec: 2, suf: "<small>★</small>", n: "Calificación ponderada", fo: I.calificacion_ponderada.formula, c: COLORES.Ketal },
    { k: "resp", v: I.pct_respuesta_negativas.valor, dec: 1, suf: "<small>%</small>", n: "Negativas con respuesta del negocio",
      fo: `${I.pct_respuesta_negativas.formula}. ${fmt(I.negativas_con_respuesta, 0)} de ${fmt(I.negativas_capturadas, 0)}, todas las cadenas.`, c: COLORES["IC Norte"] },
    { k: "suc", v: suc.length, dec: 0, suf: "", n: "Sucursales activas en el filtro", fo: `Suman ${fmt(tot, 0)} reseñas en Google. Conteo de sucursales activas que cumplen el filtro.`, c: COLORES.Hipermaxi },
  ];
  const cont = $("kpis");
  if (!cont.childElementCount) {
    cont.innerHTML = tarjetas.map((t, i) => `<div class="kpi revela" style="--c:${t.c};transition-delay:${i * 90}ms"><div class="nombre">${esc(t.n)}</div>
      <div class="valor" id="kpi-${t.k}">0</div><div id="kpi-${t.k}-x"></div><div class="formula" id="kpi-${t.k}-f"></div></div>`).join("");
    cont.querySelectorAll(".revela").forEach(e => revelador.observe(e));
  }
  if (!kpisVistos) return pct;   // la cuenta animada empieza cuando las tarjetas se ven
  const primera = !cont.dataset.listo;
  cont.dataset.listo = "1";
  if (!primera && !MOV_REDUCIDO) cont.querySelectorAll(".kpi").forEach(k => {
    k.classList.remove("pulso"); void k.offsetWidth; k.classList.add("pulso");
  });
  tarjetas.forEach(t => {
    animarNumero($(`kpi-${t.k}`), t.v, t.dec, t.suf);
    $(`kpi-${t.k}-x`).innerHTML = t.extra || "";
    $(`kpi-${t.k}-f`).textContent = t.fo;
  });
  return pct;
}

function gSucursales(f, prom) {
  const d = D.sucursales.filter(s => pasa(s, f) && (f.cerradas || !s.cerrado) && s.total_resenas >= 100)
    .sort((a, b) => b.pct_negativas - a.pct_negativas);
  $("caja-sucursales").style.height = Math.max(220, d.length * 19 + 70) + "px";
  const etiqueta = s => s.sucursal + (s.cerrado ? " (cerrada)" : "");
  dibujar("g-sucursales", {
    type: "bar",
    data: { labels: d.map(etiqueta), datasets: [{ data: d.map(s => s.pct_negativas),
      backgroundColor: d.map(s => s.cerrado ? alfa(COLORES[s.cadena], .35) : COLORES[s.cadena]),
      borderColor: d.map(s => s.cerrado ? C.tinta2 : "transparent"), borderWidth: d.map(s => s.cerrado ? 1 : 0),
      borderDash: [3, 3], barPercentage: .82, categoryPercentage: .9 }] },
    options: { indexAxis: "y", animation: escalonado(18),
      plugins: { legend: { display: false }, lineaRef: { valor: prom, visible: prom != null, texto: `media del filtro ${fmt(prom)} %` },
        tooltip: { callbacks: { title: c => etiqueta(d[c[0].dataIndex]), label: c => { const s = d[c.dataIndex];
          return [`${fmt(s.pct_negativas)} % de reseñas negativas`, `Calificación ${fmt(s.calificacion)} ★ con ${fmt(s.total_resenas, 0)} reseñas`,
            s.pct_alerta_modelo != null ? `Modelo: ${fmt(s.pct_alerta_modelo)} % de alertas en ${s.resenas_con_texto} reseñas con texto` : "Sin reseñas con texto para el modelo"]; } } } },
      scales: { x: ejeX("% de reseñas con 1 o 2 estrellas", { beginAtZero: true }), y: sinGrilla({ ticks: { autoSkip: false, font: { size: 11 } } }) } },
  });
  $("t-sucursales").innerHTML = `<thead><tr><th>Sucursal</th><th>Cadena</th><th>Región</th><th class="num">% negativas</th><th class="num">Calificación</th><th class="num">Reseñas</th><th>Estado</th></tr></thead><tbody>` +
    d.map((s, i) => `<tr style="--i:${Math.min(i, 20)}"><td>${esc(s.sucursal)}</td><td><i class="punto" style="background:${COLORES[s.cadena]}"></i>${esc(s.cadena)}</td><td>${esc(s.region)}</td>
      <td class="num">${fmt(s.pct_negativas)}</td><td class="num">${fmt(s.calificacion)}</td><td class="num">${fmt(s.total_resenas, 0)}</td><td>${s.cerrado ? "Cerrada" : "Activa"}</td></tr>`).join("") + "</tbody>";
}

function gTrimestre(f) {
  const d = D.trimestral.filter(t => (!f.cadena || t.cadena === f.cadena) && t.resenas >= 5);
  const tri = [...new Set(D.trimestral.map(t => t.trimestre))].sort();
  const cad = Object.keys(COLORES).filter(c => d.some(t => t.cadena === c));
  dibujar("g-trimestre", {
    type: "line",
    data: { labels: tri.map(q => q.replace("Q", " T")), datasets: cad.map(c => ({ label: c, borderColor: COLORES[c], backgroundColor: COLORES[c],
      pointBorderColor: "#fff", pointBorderWidth: 2, pointRadius: 4, spanGaps: true, tension: .3,
      data: tri.map(q => { const x = d.find(t => t.cadena === c && t.trimestre === q); return x ? x.pct_negativas : null; }) })) },
    options: { interaction: { mode: "index", intersect: false }, animations: lineaProgresiva(tri.length),
      plugins: { legend: { position: "top", align: "start" },
        tooltip: { callbacks: { label: c => { const x = d.find(t => t.cadena === c.dataset.label && t.trimestre === tri[c.dataIndex]);
          return x ? `${c.dataset.label}: ${fmt(x.pct_negativas)} % (${x.resenas} reseñas)` : ""; } } } },
      scales: { y: ejeX("% negativas", { beginAtZero: true }), x: sinGrilla() } },
  });
}

function gTemas(f) {
  const suma = {};
  D.temas.filter(t => pasa(t, f)).forEach(t => { suma[t.tema] = (suma[t.tema] || 0) + t.menciones; });
  const top = Object.entries(suma).sort((a, b) => b[1] - a[1]).slice(0, 10);
  dibujar("g-temas", {
    type: "bar",
    data: { labels: top.map(t => t[0]), datasets: [{ data: top.map(t => t[1]), backgroundColor: f.cadena ? COLORES[f.cadena] : C.sinQueja, barPercentage: .75 }] },
    options: { indexAxis: "y", animation: escalonado(60), plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => `${fmt(c.raw, 0)} menciones` } } },
      scales: { x: ejeX("menciones", { beginAtZero: true }), y: sinGrilla({ ticks: { color: C.tinta } }) } },
  });
}

/* ------------------------------------------------------------------ modelo */
function modelo() {
  const m = D.modelo;
  $("modelo-sub").textContent =
    `Regresión logística sobre TF-IDF del texto, más la cadena. Objetivo: reseña de 1 o 2 estrellas. Partición ${m.separacion}: ` +
    `${m.n.entrenamiento} reseñas de entrenamiento, ${m.n.validacion} de validación y ${m.n.prueba} de prueba. Entrenado el ${m.fecha_entrenamiento}.`;
  const filas = Object.entries(m.metricas_prueba);
  const cols = [["f1_negativa", "F1"], ["precision_negativa", "Precisión"], ["recall_negativa", "Recall"], ["precision_promedio_AP", "AP"]];
  $("t-metricas").innerHTML =
    `<thead><tr><th>Método</th>${cols.map(c => `<th class="num">${c[1]}</th>`).join("")}</tr></thead><tbody>` +
    filas.map(([n, v], i) => `<tr class="${i === 0 ? "mejor" : ""}"><td>${esc(n)}</td>${cols.map(c => `<td class="num">${fmt(v[c[0]], 2)}</td>`).join("")}</tr>`).join("") + "</tbody>";
  $("barras-f1").innerHTML = filas.map(([n, v], i) =>
    `<div class="fila ${i === 0 ? "modelo" : ""}"><span>${esc(n.replace("referencia: ", "ref.: "))}</span><div class="pista-f1"><i data-w="${v.f1_negativa * 100}"></i></div><b>${fmt(v.f1_negativa, 2)}</b></div>`).join("");
  new IntersectionObserver((ents, o) => ents.forEach(e => {
    if (e.isIntersecting) { e.target.classList.add("visible"); e.target.querySelectorAll("i[data-w]").forEach(i => { i.style.width = i.dataset.w + "%"; }); o.disconnect(); }
  }), { threshold: .4 }).observe($("barras-f1"));
  dibujar("g-palabras", cfgPalabras());
}

function tablaPredicciones() {
  const f = filtros();
  const soloErr = $("f-errores").checked;
  const q = $("f-buscar").value.trim().toLowerCase();
  const base = D.predicciones.filter(p => pasa(p, f));
  const d = base.filter(p => (!soloErr || p.prediccion !== p.negativa) && (!q || String(p.texto).toLowerCase().includes(q)));
  const aciertos = base.filter(p => p.prediccion === p.negativa).length;
  $("pred-resumen").textContent =
    `${fmt(base.length, 0)} reseñas con texto · el modelo coincide con las estrellas en el ${fmt(base.length ? aciertos / base.length * 100 : null)} % ` +
    `(incluye reseñas usadas para entrenar, así que es optimista; la medida honesta es la tabla de prueba). Mostrando ${fmt(Math.min(d.length, 300), 0)} de ${fmt(d.length, 0)}.`;
  $("t-pred").innerHTML =
    `<thead><tr><th>Fecha</th><th>Sucursal</th><th class="num">★</th><th>Real</th><th>Prob. de queja</th><th>Texto</th></tr></thead><tbody>` +
    (d.length ? d.slice(0, 300).map((p, i) => {
      const real = p.negativa ? `<span class="chip neg">negativa</span>` : `<span class="chip pos">no negativa</span>`;
      const err = p.prediccion !== p.negativa ? ` <span class="chip err">error</span>` : "";
      return `<tr style="--i:${Math.min(i, 20)}"><td class="num">${esc(p.fecha)}${p.nueva ? " <span class='chip nueva'>nueva</span>" : ""}</td><td>${esc(p.sucursal)}</td><td class="num">${p.estrellas}</td>` +
        `<td>${real}</td><td><div class="prob"><span class="barra-p"><i style="width:${p.prob_negativa * 100}%"></i></span><b class="num">${fmt(p.prob_negativa * 100, 0)} %</b></div>${err}</td><td>${esc(p.texto)}</td></tr>`;
    }).join("") : `<tr><td colspan="6">Ninguna reseña cumple el filtro.</td></tr>`) + "</tbody>";
}

/* ------------------------------------------------------------ conclusiones */
function hallazgos() {
  const act = activasConVolumen();
  const peor = act[0], mejor = act[act.length - 1];
  const m = D.modelo.metricas_prueba, nom = Object.keys(m);
  const I = D.indicadores;
  $("hallazgos").innerHTML = [
    `El <strong>${fmt(I.pct_negativas.valor)} %</strong> de las ${fmt(I.resenas_google, 0)} reseñas de las sucursales activas es negativo, con una calificación ponderada de ${fmt(I.calificacion_ponderada.valor, 2)} ★.`,
    `<strong>La sucursal importa más que la cadena:</strong> va de ${fmt(mejor.pct_negativas)} % de negativas (${esc(mejor.sucursal)}) a ${fmt(peor.pct_negativas)} % (${esc(peor.sucursal)}).`,
    `Solo <strong>${fmt(I.negativas_con_respuesta, 0)} de ${fmt(I.negativas_capturadas, 0)}</strong> reseñas negativas capturadas (${fmt(I.pct_respuesta_negativas.valor)} %) tienen respuesta del negocio.`,
    `El modelo alcanza un <strong>F1 de ${fmt(m[nom[0]].f1_negativa, 2)}</strong> en reseñas recientes, frente a ${fmt(m[nom[1]].f1_negativa, 2)} de la referencia por cadena. Las palabras que más pesan hablan de atención, faltantes y limpieza.`,
    `Las <strong>${I.sucursales_cerradas} sucursales de Ketal</strong> están cerradas y sus últimas reseñas ya describían estantes vacíos.`,
  ].map(t => `<li>${t}</li>`).join("");
}

function monitoreo() {
  const m = D.monitoreo;
  $("monitoreo-texto").textContent = m.misma_captura
    ? `Por ahora hay una sola captura (${m.referencia}). Al procesar la siguiente, aquí se comparan calificaciones, cantidad de reseñas y cobertura de sucursales entre ambas.`
    : `Referencia ${m.referencia} frente a actualización ${m.actualizacion}: ${m.sucursales_en_ambas} sucursales en ambas capturas, ` +
      `${m.nuevas_sucursales} nuevas y ${m.sucursales_que_desaparecen} que ya no aparecen. Sumaron ${fmt(m.resenas_nuevas_total, 0)} reseñas nuevas en Google ` +
      `y ${m.sucursales_con_cambio_calificacion} sucursales cambiaron su calificación (cambio medio ${fmt(m.cambio_calificacion_medio, 3)}). ` +
      `Un cambio en los datos no demuestra por sí solo que el modelo haya perdido desempeño.`;
}

/* ---------------------------------------------------------- scroll y vista */
const revelador = new IntersectionObserver(ents => ents.forEach(e => {
  if (e.isIntersecting) { e.target.classList.add("visible"); revelador.unobserve(e.target); }
}), { threshold: .12, rootMargin: "0px 0px -40px 0px" });

function alVer(el, fn) {
  new IntersectionObserver((ents, o) => ents.forEach(e => { if (e.isIntersecting) { fn(); o.disconnect(); } }), { threshold: .2 }).observe(el);
}

function navegacion() {
  const barra = $("progreso");
  const links = [...document.querySelectorAll(".barra ul a")];
  const secciones = links.map(a => document.querySelector(a.getAttribute("href")));
  let pendiente = false;
  const actualizar = () => {
    pendiente = false;
    const h = document.documentElement;
    barra.style.transform = `scaleX(${Math.min(1, h.scrollTop / Math.max(1, h.scrollHeight - h.clientHeight))})`;
    const y = window.scrollY + 120;
    let activo = -1;
    secciones.forEach((s, i) => { if (s && s.offsetTop <= y) activo = i; });
    links.forEach((a, i) => a.classList.toggle("activo", i === activo));
  };
  window.addEventListener("scroll", () => { if (!pendiente) { pendiente = true; requestAnimationFrame(actualizar); } }, { passive: true });
  actualizar();
}

function pintar() {
  const f = filtros();
  document.querySelectorAll(".chip-cadena").forEach(b => b.classList.toggle("activo", b.dataset.cadena === f.cadena));
  $("f-limpiar").classList.toggle("hay-filtro", !!(f.cadena || f.region || f.cerradas));
  const prom = kpis(f);
  gSucursales(f, prom); gTrimestre(f); gTemas(f); tablaPredicciones();
}

window.addEventListener("DOMContentLoaded", async () => {
  try {
    if (typeof Chart === "undefined") throw new Error("No se pudo cargar Chart.js");
    await cargar();
    configurarChart();
    portada();
    $("contenido").hidden = false;
    llenarFiltros(); modelo(); hallazgos(); monitoreo();
    montarHistoria();
    pintar();
    alVer($("kpis"), () => { kpisVistos = true; kpis(filtros()); });
    tablaPredicciones();
    document.querySelectorAll(".revela").forEach(e => revelador.observe(e));
    navegacion();
  } catch (e) {
    const box = $("error");
    box.hidden = false;
    box.textContent = "Error al cargar los datos del tablero: " + e.message + ". No se muestran resultados para no confundir un error con valores en cero.";
    $("meta").textContent = "Datos no disponibles";
    $("cifras").innerHTML = "";
    console.error(e);
  }
});
