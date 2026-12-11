"use strict";
const COLORES = { "Hipermaxi": "#d62728", "Fidalga": "#1f77b4", "Ketal": "#7f7f7f", "IC Norte": "#2ca02c" };
const ARCHIVOS = ["meta", "indicadores", "sucursales", "trimestral", "temas", "modelo", "predicciones", "monitoreo"];
const D = {};
const graficos = {};
const fmt = (v, dec = 1) => v === null || v === undefined || Number.isNaN(v) ? "—" : Number(v).toLocaleString("es-BO", { minimumFractionDigits: dec, maximumFractionDigits: dec });
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function cargar() {
  // Un error de lectura se muestra como error, nunca como ceros.
  const respuestas = await Promise.all(ARCHIVOS.map(async n => {
    const r = await fetch(`data/${n}.json`, { cache: "no-store" });
    if (!r.ok) throw new Error(`No se pudo leer data/${n}.json (HTTP ${r.status})`);
    try { return [n, await r.json()]; } catch (e) { throw new Error(`data/${n}.json no es un JSON válido`); }
  }));
  respuestas.forEach(([n, v]) => { D[n] = v; });
  if (!Array.isArray(D.sucursales) || !D.sucursales.length) throw new Error("data/sucursales.json no tiene sucursales");
}

function filtros() {
  return {
    cadena: document.getElementById("f-cadena").value,
    region: document.getElementById("f-region").value,
    cerradas: document.getElementById("f-cerradas").checked,
  };
}
const pasa = (x, f) => (!f.cadena || x.cadena === f.cadena) && (!f.region || x.region === f.region);

function llenarFiltros() {
  const cad = [...new Set(D.sucursales.map(s => s.cadena))].sort();
  const reg = [...new Set(D.sucursales.map(s => s.region))].sort();
  for (const [id, vals] of [["f-cadena", cad], ["f-region", reg]]) {
    const sel = document.getElementById(id);
    vals.forEach(v => sel.insertAdjacentHTML("beforeend", `<option>${esc(v)}</option>`));
    sel.addEventListener("change", pintar);
  }
  document.getElementById("f-cerradas").addEventListener("change", pintar);
  document.getElementById("f-errores").addEventListener("change", tablaPredicciones);
}

function encabezado() {
  const m = D.meta;
  const gen = new Date(m.generado).toLocaleString("es-BO", { dateStyle: "long", timeStyle: "short" });
  document.getElementById("meta").innerHTML =
    `Capturas: ${m.capturas.map(esc).join(" y ")} · Reseñas publicadas entre ${esc(m.periodo_resenas[0])} y ${esc(m.periodo_resenas[1])} · ` +
    `Generado el ${esc(gen)} · Commit <a href="${esc(m.commit_url)}">${esc(m.commit_corto)}</a>`;
  document.getElementById("pie").innerHTML =
    `Fuente: ${esc(m.fuente)}. Estudio independiente, sin vínculo con las cadenas. ` +
    `<a href="${esc(m.repositorio)}">Código en GitHub</a> · Commit ${esc(m.commit_corto)}.`;
  document.getElementById("fuentes").innerHTML = [
    `<li><strong>Fuente:</strong> ${esc(m.fuente)}, búsquedas ${m.cadenas.map(esc).join(", ")} en Bolivia.</li>`,
    `<li><strong>Periodo:</strong> reseñas publicadas entre ${esc(m.periodo_resenas[0])} y ${esc(m.periodo_resenas[1])}; capturas del ${m.capturas.map(esc).join(" y ")}.</li>`,
    `<li><strong>Unidades:</strong> porcentajes de reseñas; calificación en estrellas de 1 a 5.</li>`,
    `<li><strong>Limpieza:</strong> se excluyen bancos, cafeterías, farmacias y tiendas que comparten el nombre de la cadena; las reglas y sus conteos están en <code>data/reglas_calidad.json</code>.</li>`,
  ].join("");
}

// ---- Indicadores (se recalculan con los filtros, con las mismas fórmulas que en Python) ----
function kpis(f) {
  const suc = D.sucursales.filter(s => pasa(s, f) && !s.cerrado);
  const tot = suc.reduce((a, s) => a + (s.total_resenas || 0), 0);
  const neg = suc.reduce((a, s) => a + (s.pct_negativas ?? 0) / 100 * (s.total_resenas || 0), 0);
  const cal = tot ? suc.reduce((a, s) => a + s.calificacion * s.total_resenas, 0) / tot : null;
  const pred = D.predicciones.filter(p => pasa(p, f) && p.negativa === 1);
  const I = D.indicadores;
  const tarjetas = [
    { v: tot ? neg / tot * 100 : null, suf: " %", n: "Reseñas negativas", fo: I.pct_negativas.formula },
    { v: cal, suf: " ★", n: "Calificación ponderada", fo: I.calificacion_ponderada.formula, dec: 2 },
    { v: I.pct_respuesta_negativas.valor, suf: " %", n: "Negativas con respuesta del negocio", fo: I.pct_respuesta_negativas.formula + " (todas las cadenas)" },
    { v: suc.length, suf: "", n: "Sucursales activas analizadas", fo: `${fmt(tot, 0)} reseñas en Google · ${fmt(pred.length, 0)} reseñas negativas con texto capturadas`, dec: 0 },
  ];
  document.getElementById("kpis").innerHTML = tarjetas.map(t =>
    `<div class="kpi"><div class="valor">${fmt(t.v, t.dec ?? 1)}${t.v === null ? "" : t.suf}</div><div class="nombre">${esc(t.n)}</div><div class="formula">${esc(t.fo)}</div></div>`).join("");
}

function grafico(id, cfg) {
  if (graficos[id]) graficos[id].destroy();
  graficos[id] = new Chart(document.getElementById(id), cfg);
}

function gSucursales(f) {
  const d = D.sucursales.filter(s => pasa(s, f) && (f.cerradas || !s.cerrado) && s.total_resenas >= 100)
    .sort((a, b) => b.pct_negativas - a.pct_negativas);
  grafico("g-sucursales", {
    type: "bar",
    data: { labels: d.map(s => s.sucursal + (s.cerrado ? " (cerrada)" : "")),
      datasets: [{ data: d.map(s => s.pct_negativas), backgroundColor: d.map(s => COLORES[s.cadena] + (s.cerrado ? "66" : "")) }] },
    options: { indexAxis: "y", maintainAspectRatio: false, plugins: { legend: { display: false },
      tooltip: { callbacks: { label: c => { const s = d[c.dataIndex];
        return [`${fmt(s.pct_negativas)} % negativas`, `Calificación ${fmt(s.calificacion)} con ${fmt(s.total_resenas, 0)} reseñas`,
          s.pct_alerta_modelo !== null ? `Modelo: ${fmt(s.pct_alerta_modelo)} % de alertas en ${s.resenas_con_texto} reseñas con texto` : ""]; } } } },
      scales: { x: { title: { display: true, text: "% de reseñas con 1 o 2 estrellas" } }, y: { ticks: { autoSkip: false, font: { size: 11 } } } } },
  });
}

function gTrimestre(f) {
  const d = D.trimestral.filter(t => (!f.cadena || t.cadena === f.cadena) && t.resenas >= 5);
  const tri = [...new Set(D.trimestral.map(t => t.trimestre))].sort();
  const cad = [...new Set(d.map(t => t.cadena))];
  grafico("g-trimestre", {
    type: "line",
    data: { labels: tri, datasets: cad.map(c => ({ label: c, borderColor: COLORES[c], backgroundColor: COLORES[c], spanGaps: true, tension: .25,
      data: tri.map(q => { const x = d.find(t => t.cadena === c && t.trimestre === q); return x ? x.pct_negativas : null; }) })) },
    options: { maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
      plugins: { tooltip: { callbacks: { label: c => { const x = d.find(t => t.cadena === c.dataset.label && t.trimestre === c.label);
        return x ? `${c.dataset.label}: ${fmt(x.pct_negativas)} % (${x.resenas} reseñas)` : ""; } } } },
      scales: { y: { beginAtZero: true, title: { display: true, text: "% negativas" } } } },
  });
}

function gTemas(f) {
  const d = D.temas.filter(t => pasa(t, f));
  const suma = {};
  d.forEach(t => { suma[t.tema] = (suma[t.tema] || 0) + t.menciones; });
  const top = Object.entries(suma).sort((a, b) => b[1] - a[1]).slice(0, 10);
  grafico("g-temas", {
    type: "bar",
    data: { labels: top.map(t => t[0]), datasets: [{ data: top.map(t => t[1]), backgroundColor: "#1d4ed8" }] },
    options: { indexAxis: "y", maintainAspectRatio: false, plugins: { legend: { display: false } },
      scales: { x: { title: { display: true, text: "menciones" } } } },
  });
}

function modelo() {
  const m = D.modelo;
  document.getElementById("modelo-sub").textContent =
    `Regresión logística con TF-IDF del texto y la cadena. Objetivo: reseña de 1 o 2 estrellas. Separación ${m.separacion}: ` +
    `${m.n.entrenamiento} reseñas de entrenamiento, ${m.n.validacion} de validación y ${m.n.prueba} de prueba. Entrenado el ${m.fecha_entrenamiento}.`;
  const filas = Object.entries(m.metricas_prueba);
  const cols = [["f1_negativa", "F1"], ["precision_negativa", "Precisión"], ["recall_negativa", "Recall"], ["precision_promedio_AP", "AP"]];
  document.getElementById("t-metricas").innerHTML =
    `<thead><tr><th>Método (mismos casos de prueba)</th>${cols.map(c => `<th>${c[1]}</th>`).join("")}</tr></thead><tbody>` +
    filas.map(([n, v], i) => `<tr class="${i === 0 ? "mejor" : ""}"><td>${esc(n)}</td>${cols.map(c => `<td class="num">${fmt(v[c[0]], 2)}</td>`).join("")}</tr>`).join("") + "</tbody>";
  const pal0 = m.palabras.filter(p => !p.variable.startsWith("cadena=")).sort((a, b) => b.coeficiente - a.coeficiente);
  const pal = [...pal0.filter(p => p.coeficiente > 0).slice(0, 8), ...pal0.filter(p => p.coeficiente < 0).slice(-8)];
  grafico("g-palabras", {
    type: "bar",
    data: { labels: pal.map(p => p.variable), datasets: [{ data: pal.map(p => p.coeficiente), backgroundColor: pal.map(p => p.coeficiente > 0 ? "#c2410c" : "#15803d") }] },
    options: { indexAxis: "y", maintainAspectRatio: false, plugins: { legend: { display: false },
      title: { display: true, text: "Palabras con más peso (naranja = empuja a queja)" },
      tooltip: { callbacks: { label: c => `coeficiente ${fmt(pal[c.dataIndex].coeficiente, 2)} · SHAP medio ${fmt(pal[c.dataIndex].shap_medio_abs, 3)}` } } } },
  });
}

function tablaPredicciones() {
  const f = filtros();
  const soloErr = document.getElementById("f-errores").checked;
  const d = D.predicciones.filter(p => pasa(p, f) && (!soloErr || p.prediccion !== p.negativa));
  const aciertos = D.predicciones.filter(p => pasa(p, f)).filter(p => p.prediccion === p.negativa).length;
  const total = D.predicciones.filter(p => pasa(p, f)).length;
  document.getElementById("pred-resumen").textContent =
    `${fmt(total, 0)} reseñas con texto · el modelo coincide con las estrellas en ${fmt(total ? aciertos / total * 100 : null)} % ` +
    `(incluye reseñas usadas para entrenar, así que es optimista; la medida honesta es la tabla de prueba).`;
  document.getElementById("t-pred").innerHTML =
    `<thead><tr><th>Fecha</th><th>Sucursal</th><th>★</th><th>Real</th><th>Prob. queja</th><th>Texto</th></tr></thead><tbody>` +
    d.slice(0, 300).map(p => {
      const real = p.negativa ? `<span class="chip neg">negativa</span>` : `<span class="chip pos">no negativa</span>`;
      const err = p.prediccion !== p.negativa ? ` <span class="chip err">error</span>` : "";
      return `<tr><td>${esc(p.fecha)}${p.nueva ? " <span class='chip pos'>nueva</span>" : ""}</td><td>${esc(p.sucursal)}</td><td class="num">${p.estrellas}</td>` +
        `<td>${real}</td><td class="num">${fmt(p.prob_negativa * 100, 0)} %${err}</td><td>${esc(p.texto)}</td></tr>`;
    }).join("") + "</tbody>";
}

function hallazgos() {
  const act = D.sucursales.filter(s => !s.cerrado && s.total_resenas >= 100).sort((a, b) => a.pct_negativas - b.pct_negativas);
  const mejor = act[0], peor = act[act.length - 1];
  const m = D.modelo.metricas_prueba;
  const nombres = Object.keys(m);
  const I = D.indicadores;
  document.getElementById("hallazgos").innerHTML = [
    `El ${fmt(I.pct_negativas.valor)} % de las ${fmt(I.resenas_google, 0)} reseñas de las sucursales activas es negativo, con una calificación ponderada de ${fmt(I.calificacion_ponderada.valor, 2)}.`,
    `La sucursal importa más que la cadena: va de ${fmt(mejor.pct_negativas)} % de negativas (${esc(mejor.sucursal)}) a ${fmt(peor.pct_negativas)} % (${esc(peor.sucursal)}).`,
    `Solo el ${fmt(I.pct_respuesta_negativas.valor)} % de las reseñas negativas capturadas tiene respuesta del negocio.`,
    `El modelo alcanza un F1 de ${fmt(m[nombres[0]].f1_negativa, 2)} en reseñas recientes, frente a ${fmt(m[nombres[1]].f1_negativa, 2)} de la referencia por cadena. Las palabras que más pesan hablan de atención, faltantes y limpieza.`,
    `Las ${I.sucursales_cerradas} sucursales de Ketal están cerradas y sus últimas reseñas ya describían estantes vacíos.`,
  ].map(t => `<li>${t}</li>`).join("");
}

function monitoreo() {
  const m = D.monitoreo;
  document.getElementById("monitoreo-texto").textContent = m.misma_captura
    ? `Por ahora solo hay una captura (${m.referencia}). Cuando se procese la siguiente, aquí se compararán calificaciones, cantidad de reseñas y cobertura de sucursales.`
    : `Referencia ${m.referencia} frente a actualización ${m.actualizacion}: ${m.sucursales_en_ambas} sucursales en ambas capturas, ` +
      `${m.nuevas_sucursales} nuevas y ${m.sucursales_que_desaparecen} que ya no aparecen. Sumaron ${fmt(m.resenas_nuevas_total, 0)} reseñas nuevas en Google ` +
      `y ${m.sucursales_con_cambio_calificacion} sucursales cambiaron su calificación (cambio medio ${fmt(m.cambio_calificacion_medio, 3)}). ` +
      `Un cambio en los datos no demuestra por sí solo que el modelo haya perdido desempeño.`;
}

function pintar() {
  const f = filtros();
  kpis(f); gSucursales(f); gTrimestre(f); gTemas(f); tablaPredicciones();
}

window.addEventListener("DOMContentLoaded", async () => {
  try {
    if (typeof Chart === "undefined") throw new Error("No se pudo cargar Chart.js");
    await cargar();
    Chart.defaults.font.family = "system-ui, -apple-system, Segoe UI, Roboto, sans-serif";
    encabezado(); llenarFiltros(); modelo(); hallazgos(); monitoreo();
    document.getElementById("contenido").hidden = false;
    pintar();
  } catch (e) {
    const box = document.getElementById("error");
    box.hidden = false;
    box.textContent = "Error al cargar los datos del tablero: " + e.message + ". No se muestran resultados para no confundir un error con valores en cero.";
    document.getElementById("meta").textContent = "Datos no disponibles";
    console.error(e);
  }
});
