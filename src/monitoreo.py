"""Compara la captura de referencia con la actualización usando Evidently.

Uso: python src/monitoreo.py
Salida: site/monitoreo/index.html (informe de Evidently) y site/data/monitoreo.json (resumen para el dashboard)
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pandas as pd
from evidently import DataDefinition, Dataset, Report
from evidently.presets import DataDriftPreset, DataSummaryPreset

RAIZ = Path(__file__).resolve().parents[1]
PREPARADO = RAIZ / "data" / "preparado"
SALIDA = RAIZ / "site" / "monitoreo"
COLUMNAS_NUM = ["calificacion", "total_resenas", "pct_negativas"]
COLUMNAS_CAT = ["cadena", "region"]


def cargar(fecha: str) -> pd.DataFrame:
    s = pd.read_csv(PREPARADO / fecha / f"sucursales_{fecha}.csv")
    return s[~s["cerrado"]][["place_id"] + COLUMNAS_NUM + COLUMNAS_CAT]


def main() -> int:
    fechas = sorted(p.name for p in PREPARADO.iterdir() if p.is_dir())
    SALIDA.mkdir(parents=True, exist_ok=True)
    ref_f, act_f = fechas[0], fechas[-1]
    ref, act = cargar(ref_f), cargar(act_f)
    definicion = DataDefinition(numerical_columns=COLUMNAS_NUM, categorical_columns=COLUMNAS_CAT)
    reporte = Report([DataDriftPreset(), DataSummaryPreset()])
    snap = reporte.run(
        current_data=Dataset.from_pandas(act.drop(columns="place_id"), data_definition=definicion),
        reference_data=Dataset.from_pandas(ref.drop(columns="place_id"), data_definition=definicion),
    )
    snap.save_html(str(SALIDA / "index.html"))

    # Cambios por sucursal que sí se pueden emparejar (mismo place_id en ambas capturas)
    par = ref.merge(act, on="place_id", suffixes=("_ref", "_act"))
    resumen = {
        "referencia": ref_f, "actualizacion": act_f, "misma_captura": ref_f == act_f,
        "sucursales_referencia": int(len(ref)), "sucursales_actualizacion": int(len(act)),
        "sucursales_en_ambas": int(len(par)),
        "nuevas_sucursales": int(len(set(act.place_id) - set(ref.place_id))),
        "sucursales_que_desaparecen": int(len(set(ref.place_id) - set(act.place_id))),
        "resenas_nuevas_total": int((par["total_resenas_act"] - par["total_resenas_ref"]).clip(lower=0).sum()),
        "cambio_calificacion_medio": round(float((par["calificacion_act"] - par["calificacion_ref"]).mean()), 3) if len(par) else None,
        "sucursales_con_cambio_calificacion": int((par["calificacion_act"] != par["calificacion_ref"]).sum()),
        "medias": {c: {"referencia": round(float(ref[c].mean()), 3), "actualizacion": round(float(act[c].mean()), 3)} for c in COLUMNAS_NUM},
    }
    (RAIZ / "site" / "data" / "monitoreo.json").write_text(json.dumps(resumen, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps(resumen, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
