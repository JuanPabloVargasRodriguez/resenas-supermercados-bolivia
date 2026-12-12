"""Procesa los lotes validados, aplica el modelo guardado y genera los datos del dashboard.

Uso: python src/procesar.py
Entrada: data/lotes/AAAA-MM-DD/*.json (el primero es la referencia; el último, la actualización)
         models/modelo_resenas.joblib, models/metadata.json, models/shap_global.csv
Salida:  site/data/*.json y data/preparado/AAAA-MM-DD/*.csv
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

RAIZ = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RAIZ / "src"))
import limpieza as L  # noqa: E402
import modelo as M  # noqa: E402

LOTES = RAIZ / "data" / "lotes"
PREPARADO = RAIZ / "data" / "preparado"
MODELOS = RAIZ / "models"
SALIDA = RAIZ / "site" / "data"
REPO = os.environ.get("GITHUB_REPOSITORY", "JuanPabloVargasRodriguez/resenas-supermercados-bolivia")


def commit_actual() -> str:
    if os.environ.get("GITHUB_SHA"):
        return os.environ["GITHUB_SHA"]
    try:
        return subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=RAIZ, text=True).strip()
    except Exception:
        return "local"


def guardar(nombre: str, datos) -> None:
    (SALIDA / nombre).write_text(json.dumps(datos, ensure_ascii=False, indent=1, default=str), encoding="utf-8")


def procesar_lote(carpeta: Path):
    archivo = next(carpeta.glob("*.json"))
    fecha = carpeta.name
    lug, res = L.a_tablas(L.cargar_lote(archivo), fecha)
    suc, res, reglas = L.limpiar(lug, res)
    destino = PREPARADO / fecha
    destino.mkdir(parents=True, exist_ok=True)
    suc.to_csv(destino / f"sucursales_{fecha}.csv", index=False)
    res.to_csv(destino / f"resenas_{fecha}.csv", index=False)
    reglas.to_csv(destino / f"reglas_calidad_{fecha}.csv", index=False)
    return suc, res, reglas


def indicadores(suc: pd.DataFrame, res: pd.DataFrame) -> dict:
    act = suc[~suc["cerrado"]]
    est = act[[f"estrellas_{i}" for i in range(1, 6)]].fillna(0)
    total = float(est.values.sum())
    neg = res[res["negativa"] == 1]
    return {
        "pct_negativas": {
            "valor": round(float(est[["estrellas_1", "estrellas_2"]].values.sum()) / total * 100, 1) if total else None,
            "unidad": "%",
            "formula": "Σ reseñas de 1 y 2 estrellas / Σ reseñas totales × 100, en sucursales activas (distribución completa de Google)",
        },
        "calificacion_ponderada": {
            "valor": round(float((act["calificacion"] * act["total_resenas"]).sum() / act["total_resenas"].sum()), 2),
            "unidad": "estrellas (1 a 5)",
            "formula": "Σ (calificación × total de reseñas) / Σ total de reseñas, en sucursales activas",
        },
        "pct_respuesta_negativas": {
            "valor": round(float(neg["tiene_respuesta"].mean() * 100), 1) if len(neg) else None,
            "unidad": "%",
            "formula": "Reseñas negativas capturadas con respuesta del negocio / reseñas negativas capturadas × 100",
        },
        "negativas_capturadas": int(len(neg)),
        "negativas_con_respuesta": int(neg["tiene_respuesta"].sum()),
        "sucursales_activas": int(len(act)),
        "sucursales_cerradas": int(suc["cerrado"].sum()),
        "resenas_google": int(total),
        "resenas_capturadas": int(len(res)),
    }


def main() -> int:
    SALIDA.mkdir(parents=True, exist_ok=True)
    carpetas = sorted(p for p in LOTES.iterdir() if p.is_dir())
    if not carpetas:
        raise SystemExit("No hay lotes en data/lotes")
    procesados = {c.name: procesar_lote(c) for c in carpetas}
    ref_fecha, act_fecha = carpetas[0].name, carpetas[-1].name
    _, res_ultimo, reglas = procesados[act_fecha]

    # Sucursales: la última observación de cada place_id. Google Maps no devuelve siempre los
    # mismos lugares para una búsqueda; una sucursal que no aparece en la actualización conserva
    # sus datos de la captura anterior (fecha_captura indica de cuándo son).
    suc = pd.concat([s for s, _, _ in procesados.values()]).sort_values("fecha_captura")
    suc = suc.drop_duplicates("place_id", keep="last").reset_index(drop=True)
    dup = suc.groupby("sucursal").cumcount()
    suc.loc[dup > 0, "sucursal"] = suc["sucursal"] + " (" + (dup + 1).astype(str) + ")"

    # Reseñas: unión de todas las capturas sin repetir review_id (la más reciente gana).
    res = pd.concat([r for _, r, _ in procesados.values()]).sort_values("fecha_captura")
    res = res.drop_duplicates("review_id", keep="last")
    # Las reseñas viejas toman la etiqueta de sucursal vigente.
    res = res.drop(columns=["sucursal", "cadena", "region"]).merge(
        suc[["place_id", "sucursal", "cadena", "region"]], on="place_id", how="inner")
    nuevas = set(res_ultimo["review_id"]) - (set() if act_fecha == ref_fecha else set(procesados[ref_fecha][1]["review_id"]))

    # Modelo guardado (entrenado en Colab): se aplica, no se reentrena.
    modelo = joblib.load(MODELOS / "modelo_resenas.joblib")
    meta_modelo = json.loads((MODELOS / "metadata.json").read_text(encoding="utf-8"))
    con_texto = res[res["con_texto"]].copy()
    con_texto["prob_negativa"] = modelo.predict_proba(con_texto[M.VARIABLES])[:, 1]
    umbral = meta_modelo.get("umbral", 0.5)
    con_texto["prediccion"] = (con_texto["prob_negativa"] >= umbral).astype(int)
    con_texto["nueva"] = con_texto["review_id"].isin(nuevas)

    # ---- Archivos del dashboard ----
    ind = indicadores(suc, res)
    guardar("indicadores.json", ind)

    cols = ["sucursal", "cadena", "region", "calificacion", "total_resenas", "pct_negativas", "cerrado", "lat", "lng", "url"]
    s = suc[cols].copy()
    s["pct_negativas"] = s["pct_negativas"].round(1)
    pred_suc = con_texto.groupby("sucursal")["prediccion"].agg(["mean", "count"]).rename(
        columns={"mean": "pct_alerta_modelo", "count": "resenas_con_texto"})
    s = s.merge(pred_suc, left_on="sucursal", right_index=True, how="left")
    s["pct_alerta_modelo"] = (s["pct_alerta_modelo"] * 100).round(1)
    guardar("sucursales.json", s.replace({np.nan: None}).to_dict(orient="records"))

    r = res.copy()
    r["trimestre"] = r["fecha_publicacion"].dt.tz_convert(None).dt.to_period("Q").astype(str)
    tri = r[r["trimestre"] >= "2023Q1"].groupby(["trimestre", "cadena"])["negativa"].agg(["mean", "count"]).reset_index()
    tri["pct_negativas"] = (tri["mean"] * 100).round(1)
    guardar("trimestral.json", tri[["trimestre", "cadena", "pct_negativas", "count"]].rename(columns={"count": "resenas"}).to_dict(orient="records"))

    temas = []
    for _, fila in suc.iterrows():
        for par in filter(None, str(fila["temas"]).split("|")):
            tema, n = par.rsplit(":", 1)
            temas.append({"cadena": fila["cadena"], "region": fila["region"], "tema": tema, "menciones": int(n)})
    guardar("temas.json", temas)

    pal = pd.read_csv(MODELOS / "shap_global.csv")
    guardar("modelo.json", {
        "metricas_prueba": meta_modelo["prueba"], "n": meta_modelo["n"], "umbral": umbral,
        "fecha_entrenamiento": meta_modelo["fecha_entrenamiento"], "separacion": meta_modelo["separacion"],
        "palabras": pal.head(40).round(4).to_dict(orient="records"),
    })

    p = con_texto.sort_values("fecha_publicacion", ascending=False)
    p = p.assign(fecha=p["fecha_publicacion"].dt.strftime("%Y-%m-%d"), prob_negativa=p["prob_negativa"].round(3),
                 texto=p["texto"].str.replace("<br>", " ").str.slice(0, 280))
    guardar("predicciones.json", p[["fecha", "sucursal", "cadena", "region", "estrellas", "negativa", "prob_negativa",
                                    "prediccion", "nueva", "texto"]].to_dict(orient="records"))
    guardar("reglas_calidad.json", reglas.to_dict(orient="records"))

    commit = commit_actual()
    guardar("meta.json", {
        "generado": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "commit": commit, "commit_corto": commit[:7], "commit_url": f"https://github.com/{REPO}/commit/{commit}",
        "repositorio": f"https://github.com/{REPO}",
        "capturas": [c.name for c in carpetas], "referencia": ref_fecha, "actualizacion": act_fecha,
        "periodo_resenas": [res["fecha_publicacion"].min().strftime("%Y-%m-%d"), res["fecha_publicacion"].max().strftime("%Y-%m-%d")],
        "resenas_nuevas_ultima_captura": int(len(nuevas)) if act_fecha != ref_fecha else 0,
        "fuente": "Google Maps vía Apify (compass/crawler-google-places)",
        "cadenas": L.CADENAS,
    })
    print(f"Lotes: {[c.name for c in carpetas]} | sucursales {len(suc)} | reseñas {len(res)} | con texto {len(con_texto)}")
    print("Indicadores:", {k: v["valor"] if isinstance(v, dict) else v for k, v in ind.items()})
    return 0


if __name__ == "__main__":
    sys.exit(main())
