"""Valida un lote crudo de Apify ANTES de limpiarlo.

Si una regla falla, el proceso termina con código 1: GitHub Actions se detiene y no publica.
La limpieza nunca corrige en silencio un dato que viole estas reglas.

Uso: python src/validar.py data/lotes --salida reporte_validacion.json
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import datetime, timedelta
from pathlib import Path

CADENAS = {"Hipermaxi", "Fidalga", "Ketal", "IC Norte"}
PATRON_CARPETA = re.compile(r"^\d{4}-\d{2}-\d{2}$")
PATRON_ARCHIVO = re.compile(r"^supermercados_resenas_(\d{4}-\d{2}-\d{2})\.json$")
CAMPOS_LUGAR = ["placeId", "title", "searchString", "reviews"]


def _fecha(texto):
    try:
        return datetime.fromisoformat(str(texto).replace("Z", "+00:00"))
    except ValueError:
        return None


def validar_items(items, fecha_lote: str) -> list[str]:
    """Devuelve la lista de errores; vacía si el lote es válido."""
    errores = []
    if not isinstance(items, list) or not items:
        return ["El lote no es una lista JSON con elementos"]
    limite = datetime.fromisoformat(fecha_lote + "T00:00:00+00:00") + timedelta(days=2)
    vistos = set()
    for i, x in enumerate(items):
        donde = f"lugar {i} ({x.get('title', '?')})" if isinstance(x, dict) else f"lugar {i}"
        if not isinstance(x, dict):
            errores.append(f"{donde}: no es un objeto")
            continue
        for c in CAMPOS_LUGAR:
            if c not in x or x[c] in (None, "") and c != "reviews":
                errores.append(f"{donde}: falta el campo obligatorio '{c}'")
        if x.get("searchString") not in CADENAS:
            errores.append(f"{donde}: búsqueda '{x.get('searchString')}' no es una de las cadenas del estudio")
        score = x.get("totalScore")
        if score is not None and not (isinstance(score, (int, float)) and 1 <= score <= 5):
            errores.append(f"{donde}: totalScore={score} fuera de 1 a 5")
        cnt = x.get("reviewsCount")
        if cnt is not None and not (isinstance(cnt, int) and cnt >= 0):
            errores.append(f"{donde}: reviewsCount={cnt} no es un entero mayor o igual a 0")
        for j, r in enumerate(x.get("reviews") or []):
            d = f"{donde}, reseña {j}"
            rid = r.get("reviewId")
            if not rid:
                errores.append(f"{d}: falta reviewId")
            elif rid in vistos:
                errores.append(f"{d}: reviewId repetido {rid}")
            vistos.add(rid)
            s = r.get("stars")
            if not (isinstance(s, int) and not isinstance(s, bool) and 1 <= s <= 5):
                errores.append(f"{d}: stars={s!r} debe ser un entero de 1 a 5")
            f = _fecha(r.get("publishedAtDate"))
            if f is None:
                errores.append(f"{d}: publishedAtDate inválida ({r.get('publishedAtDate')!r})")
            elif f > limite:
                errores.append(f"{d}: publishedAtDate {f:%Y-%m-%d} es posterior a la captura {fecha_lote}")
    for cadena in CADENAS:
        if not any(isinstance(x, dict) and x.get("searchString") == cadena for x in items):
            errores.append(f"Cobertura: no hay ningún lugar de la cadena {cadena}")
    return errores


def validar_carpeta(carpeta: Path) -> dict:
    errores = []
    if not PATRON_CARPETA.match(carpeta.name):
        errores.append(f"La carpeta {carpeta.name} no tiene el formato AAAA-MM-DD")
    archivos = sorted(carpeta.glob("*.json"))
    if len(archivos) != 1:
        errores.append(f"{carpeta}: debe haber exactamente 1 archivo JSON (hay {len(archivos)})")
    n_lugares = n_resenas = 0
    for a in archivos:
        m = PATRON_ARCHIVO.match(a.name)
        if not m or m.group(1) != carpeta.name:
            errores.append(f"{a.name}: el nombre debe ser supermercados_resenas_{carpeta.name}.json")
        try:
            items = json.loads(a.read_text(encoding="utf-8"))
        except json.JSONDecodeError as e:
            errores.append(f"{a.name}: JSON inválido ({e})")
            continue
        errores += validar_items(items, carpeta.name)
        if isinstance(items, list):
            n_lugares = len(items)
            n_resenas = sum(len(x.get("reviews") or []) for x in items if isinstance(x, dict))
    return {"lote": carpeta.name, "lugares": n_lugares, "resenas": n_resenas,
            "valido": not errores, "errores": errores[:200], "total_errores": len(errores)}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("lotes", type=Path)
    ap.add_argument("--salida", type=Path, default=Path("reporte_validacion.json"))
    args = ap.parse_args(argv)
    carpetas = sorted(p for p in args.lotes.iterdir() if p.is_dir())
    reporte = {"lotes": [validar_carpeta(c) for c in carpetas]}
    if not carpetas:
        reporte["lotes"].append({"lote": None, "valido": False, "errores": ["No hay lotes en " + str(args.lotes)]})
    reporte["valido"] = all(l["valido"] for l in reporte["lotes"])
    args.salida.write_text(json.dumps(reporte, ensure_ascii=False, indent=2), encoding="utf-8")
    for l in reporte["lotes"]:
        estado = "OK" if l["valido"] else f"FALLA ({l.get('total_errores', 1)} errores)"
        print(f"Lote {l['lote']}: {estado} | lugares={l.get('lugares')} reseñas={l.get('resenas')}")
        for e in l["errores"][:20]:
            print("   -", e)
    return 0 if reporte["valido"] else 1


if __name__ == "__main__":
    sys.exit(main())
