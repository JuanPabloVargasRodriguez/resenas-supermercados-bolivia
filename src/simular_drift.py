"""Simulación controlada de drift con Evidently (datos SINTÉTICOS).

Toma las sucursales activas de la captura de referencia y genera una copia
alterada a propósito, para comprobar que Evidently detecta el cambio en las
columnas que se tocaron y no lo detecta en las demás. No modifica los datos
reales ni los indicadores del dashboard.

Uso:
  python src/simular_drift.py                      # todos los escenarios
  python src/simular_drift.py --escenario todas    # uno solo
  python src/simular_drift.py --escenario calificacion --intensidad 0.3

Salida: site/monitoreo/simulacion/<escenario>.html, index.html y resultados.json
"""
from __future__ import annotations

import argparse
import json
import sys
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
from evidently import DataDefinition, Dataset, Report
from evidently.presets import DataDriftPreset

from monitoreo import COLUMNAS_CAT, COLUMNAS_NUM, PREPARADO, RAIZ, cargar

SALIDA = RAIZ / "site" / "monitoreo" / "simulacion"
COLUMNAS = COLUMNAS_NUM + COLUMNAS_CAT
UMBRAL_P = 0.05  # Evidently declara drift en una columna si p < 0,05

# Qué columnas altera cada escenario
ESCENARIOS: dict[str, list[str]] = {
    "control": [],
    "calificacion": ["calificacion"],
    "total_resenas": ["total_resenas"],
    "pct_negativas": ["pct_negativas"],
    "cadena": ["cadena"],
    "region": ["region"],
    "numericas": COLUMNAS_NUM,
    "categoricas": COLUMNAS_CAT,
    "todas": COLUMNAS,
}

DESCRIPCION = {
    "calificacion": "la calificación baja {:.2f} estrellas en todas las sucursales",
    "total_resenas": "el total de reseñas se multiplica por {:.1f}",
    "pct_negativas": "el porcentaje de negativas sube {:.1f} puntos",
    "cadena": "el {:.0%} de las sucursales pasa a ser de IC Norte",
    "region": "el {:.0%} de las sucursales pasa a estar en Cochabamba",
}


def alterar(ref: pd.DataFrame, columnas: list[str], intensidad: float = 1.0, semilla: int = 42) -> tuple[pd.DataFrame, list[str]]:
    """Devuelve una copia de la referencia con las columnas indicadas desplazadas."""
    rng = np.random.default_rng(semilla)
    act = ref.sample(frac=1, random_state=semilla).reset_index(drop=True)
    # Ruido mínimo en todas las numéricas, para que la copia no sea idéntica
    act["calificacion"] = (act["calificacion"] + rng.normal(0, .02, len(act))).clip(1, 5).round(2)
    act["total_resenas"] = (act["total_resenas"] * rng.normal(1, .01, len(act))).round().clip(lower=1)
    act["pct_negativas"] = (act["pct_negativas"] + rng.normal(0, .05, len(act))).clip(0, 100).round(2)
    cambios = []
    n = len(act)
    if "calificacion" in columnas:
        d = .6 * intensidad
        act["calificacion"] = (act["calificacion"] - d).clip(1, 5)
        cambios.append(DESCRIPCION["calificacion"].format(d))
    if "total_resenas" in columnas:
        f = 1 + 3 * intensidad
        act["total_resenas"] = (act["total_resenas"] * f).round()
        cambios.append(DESCRIPCION["total_resenas"].format(f))
    if "pct_negativas" in columnas:
        d = 10 * intensidad
        act["pct_negativas"] = (act["pct_negativas"] + d).clip(0, 100)
        cambios.append(DESCRIPCION["pct_negativas"].format(d))
    if "cadena" in columnas:
        p = .7 * intensidad
        idx = rng.choice(n, int(round(n * p)), replace=False)
        act.loc[idx, "cadena"] = "IC Norte"
        cambios.append(DESCRIPCION["cadena"].format(p))
    if "region" in columnas:
        p = .7 * intensidad
        idx = rng.choice(n, int(round(n * p)), replace=False)
        act.loc[idx, "region"] = "Cochabamba"
        cambios.append(DESCRIPCION["region"].format(p))
    return act, cambios


def comparar(ref: pd.DataFrame, act: pd.DataFrame):
    """Ejecuta Evidently y devuelve (snapshot, {columna: p_valor})."""
    definicion = DataDefinition(numerical_columns=COLUMNAS_NUM, categorical_columns=COLUMNAS_CAT)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        snap = Report([DataDriftPreset()]).run(
            current_data=Dataset.from_pandas(act[COLUMNAS], data_definition=definicion),
            reference_data=Dataset.from_pandas(ref[COLUMNAS], data_definition=definicion),
        )
    pvals = {}
    for m in snap.dict()["metrics"]:
        nombre = m.get("metric_name", "")
        if nombre.startswith("ValueDrift(column="):
            col = nombre.split("column=")[1].split(",")[0]
            pvals[col] = float(m["value"])
    return snap, pvals


def ejecutar(nombre: str, ref: pd.DataFrame, intensidad: float = 1.0) -> dict:
    esperadas = ESCENARIOS[nombre]
    act, cambios = alterar(ref, esperadas, intensidad)
    snap, pvals = comparar(ref, act)
    detectadas = sorted(c for c, p in pvals.items() if p < UMBRAL_P)
    SALIDA.mkdir(parents=True, exist_ok=True)
    archivo = SALIDA / f"{nombre}.html"
    snap.save_html(str(archivo))
    aviso = ("<div style=\"position:sticky;top:0;z-index:9999;background:#dc3c3d;color:#fff;"
             "font:600 16px/1.4 Inter,Arial,sans-serif;padding:12px 20px\">SIMULACIÓN CON DATOS SINTÉTICOS · "
             f"escenario «{nombre}» · cambios: {'; '.join(cambios) or 'ninguno (control)'}</div>")
    html = archivo.read_text(encoding="utf-8")
    archivo.write_text(html.replace("<body>", "<body>" + aviso, 1), encoding="utf-8")
    return {"escenario": nombre, "intensidad": intensidad, "cambios": cambios,
            "columnas_alteradas": sorted(esperadas), "columnas_con_drift": detectadas,
            "p_valores": {c: round(p, 4) for c, p in pvals.items()},
            "coincide": sorted(esperadas) == detectadas, "archivo": archivo.name}


def indice(resultados: list[dict]) -> None:
    filas = ""
    for r in resultados:
        celdas = "".join(
            f"<td class='{'si' if c in r['columnas_con_drift'] else 'no'}'>{'drift' if c in r['columnas_con_drift'] else '—'}"
            f"<small>p = {r['p_valores'].get(c, float('nan')):.3f}</small></td>" for c in COLUMNAS)
        estado = "✓ esperado" if r["coincide"] else "✗ no coincide"
        filas += (f"<tr><td><a href='{r['archivo']}'>{r['escenario']}</a><small>{'; '.join(r['cambios']) or 'sin cambios'}</small></td>"
                  f"{celdas}<td class='{'ok' if r['coincide'] else 'mal'}'>{estado}</td></tr>")
    cab = "".join(f"<th>{c}</th>" for c in COLUMNAS)
    (SALIDA / "index.html").write_text(f"""<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Simulación de drift · Evidently</title><style>
body{{font-family:Inter,system-ui,sans-serif;background:#f4f6f9;color:#1b2333;margin:0;padding:40px}}
.aviso{{background:#dc3c3d;color:#fff;padding:12px 18px;border-radius:12px;font-weight:600;display:inline-block}}
h1{{font-size:34px;margin:18px 0 6px}}p{{color:#5d6779;max-width:900px;line-height:1.5}}
table{{border-collapse:separate;border-spacing:0;background:#fff;border-radius:16px;overflow:hidden;margin-top:20px;box-shadow:0 10px 30px -20px #1b2333}}
th,td{{padding:12px 16px;border-bottom:1px solid #e3e7ee;text-align:center;font-size:15px}}th{{background:#1b2333;color:#fff;font-weight:600}}
td:first-child{{text-align:left}}td small{{display:block;color:#8a94a6;font-size:12px;margin-top:3px}}
td.si{{background:#fde2e2;color:#b42324;font-weight:700}}td.ok{{color:#00805f;font-weight:700}}td.mal{{color:#b42324;font-weight:700}}
a{{color:#257de0;font-weight:700}}</style></head><body>
<span class="aviso">Datos sintéticos · no son una captura real</span>
<h1>Simulación de drift con Evidently</h1>
<p>Cada escenario parte de las sucursales activas de la captura de referencia y altera a propósito algunas columnas.
Evidently compara la referencia con la copia alterada: una columna tiene drift si el p-valor de su prueba (K-S para numéricas, chi-cuadrado para categóricas) es menor que {UMBRAL_P}.
La última columna indica si las columnas con drift son exactamente las que se alteraron. Abrí cada escenario para ver el informe completo.</p>
<table><tr><th>Escenario</th>{cab}<th>Resultado</th></tr>{filas}</table>
<p><a href="../index.html">← Informe real (captura 1 frente a captura 2)</a></p></body></html>""", encoding="utf-8")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--escenario", choices=list(ESCENARIOS), help="un solo escenario (por defecto, todos)")
    ap.add_argument("--intensidad", type=float, default=1.0, help="0 = sin cambio, 1 = cambio completo")
    a = ap.parse_args()
    ref_f = sorted(p.name for p in PREPARADO.iterdir() if p.is_dir())[0]
    ref = cargar(ref_f)
    nombres = [a.escenario] if a.escenario else list(ESCENARIOS)
    resultados = [ejecutar(n, ref, a.intensidad) for n in nombres]
    for r in resultados:
        print(f"{r['escenario']:<14} alteradas={r['columnas_alteradas']} drift={r['columnas_con_drift']} "
              f"{'OK' if r['coincide'] else 'NO COINCIDE'}")
    if not a.escenario:
        indice(resultados)
        (SALIDA / "resultados.json").write_text(json.dumps(resultados, ensure_ascii=False, indent=1), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
