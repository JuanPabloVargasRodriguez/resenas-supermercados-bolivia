"""Convierte un lote crudo de Google Maps Scraper (Apify) en tablas limpias.

Se usa igual en el Colab y en GitHub Actions, para que la limpieza sea una sola.
"""
from __future__ import annotations

import json
import re
import unicodedata
from pathlib import Path

import pandas as pd

CADENAS = ["Hipermaxi", "Fidalga", "Ketal", "IC Norte"]
# Categorías de Google Maps que cuentan como supermercado.
CATEGORIAS_SUPER = {"Supermercado", "Hipermercado", "Gran superficie", "Tienda de alimentación"}
# Negocios que contienen el nombre de la cadena pero no son la sala de ventas.
EXCLUIR_NOMBRE = re.compile(r"farmacia|starbucks|sombrer|dep[oó]sito|distribuci|óptica|optica", re.I)
# Ciudades de Google Maps agrupadas en su área metropolitana.
REGION = {
    "Santa Cruz de la Sierra": "Santa Cruz", "Colinas del Urubó": "Santa Cruz", "La Guardia": "Santa Cruz",
    "Cotoca": "Santa Cruz", "Montero": "Santa Cruz", "Warnes": "Santa Cruz", "Porongo": "Santa Cruz",
    "La Paz": "La Paz", "El Alto": "La Paz", "Viacha": "La Paz",
    "Cochabamba": "Cochabamba", "Quillacollo": "Cochabamba", "Sacaba": "Cochabamba", "Tiquipaya": "Cochabamba",
    "Colcapirhua": "Cochabamba",
}


def sin_tildes(texto: str) -> str:
    texto = unicodedata.normalize("NFKD", str(texto).lower())
    return "".join(c for c in texto if not unicodedata.combining(c))


def cargar_lote(ruta: str | Path) -> list[dict]:
    with open(ruta, encoding="utf-8") as f:
        return json.load(f)


def fecha_de_lote(ruta: str | Path) -> str:
    """La fecha de captura sale de la carpeta del lote: data/lotes/AAAA-MM-DD/."""
    return Path(ruta).parent.name


def a_tablas(items: list[dict], fecha_captura: str) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Una fila por lugar y una fila por reseña. No limpia nada todavía."""
    lugares, resenas = [], []
    for x in items:
        dist = x.get("reviewsDistribution") or {}
        loc = x.get("location") or {}
        lugares.append({
            "place_id": x.get("placeId"),
            "nombre": x.get("title"),
            "cadena": x.get("searchString"),
            "ciudad_maps": x.get("city"),
            "barrio": x.get("neighborhood"),
            "calle": x.get("street"),
            "categoria": x.get("categoryName"),
            "categorias": "|".join(x.get("categories") or []),
            "calificacion": x.get("totalScore"),
            "total_resenas": x.get("reviewsCount"),
            "estrellas_1": dist.get("oneStar"), "estrellas_2": dist.get("twoStar"),
            "estrellas_3": dist.get("threeStar"), "estrellas_4": dist.get("fourStar"),
            "estrellas_5": dist.get("fiveStar"),
            "temas": "|".join(f"{t['title']}:{t['count']}" for t in (x.get("reviewsTags") or [])),
            "lat": loc.get("lat"), "lng": loc.get("lng"),
            "cerrado": bool(x.get("permanentlyClosed") or x.get("temporarilyClosed")),
            "url": x.get("url"),
            "fecha_captura": fecha_captura,
        })
        for r in x.get("reviews") or []:
            resenas.append({
                "review_id": r.get("reviewId"),
                "place_id": x.get("placeId"),
                "estrellas": r.get("stars"),
                "texto": (r.get("text") or "").strip(),
                "fecha_publicacion": r.get("publishedAtDate"),
                "tiene_respuesta": bool(r.get("responseFromOwnerText")),
                "likes": r.get("likesCount") or 0,
                "guia_local": bool(r.get("isLocalGuide")),
                "fecha_captura": fecha_captura,
            })
    return pd.DataFrame(lugares), pd.DataFrame(resenas)


def es_supermercado(fila: pd.Series) -> bool:
    cats = set(str(fila["categorias"]).split("|")) | {fila["categoria"]}
    nombre = str(fila["nombre"])
    return (
        bool(cats & CATEGORIAS_SUPER)
        and sin_tildes(fila["cadena"]) in sin_tildes(nombre)
        and not EXCLUIR_NOMBRE.search(nombre)
    )


TITULO_ALTERADO = re.compile(r"quiebra|gratis|cerrad", re.I)


def etiqueta_sucursal(fila: pd.Series) -> str:
    """Nombre legible de la sucursal.

    Se usa el título de Maps si dice algo más que la cadena ("Hipermaxi - Las Palmas").
    Si solo repite la cadena o fue alterado por usuarios ("Ketal (entramos en quiebra...)"),
    se arma con la cadena y la calle o el barrio.
    """
    titulo = str(fila["nombre"]).strip()
    resto = re.sub(rf"(?i)supermercado|{re.escape(fila['cadena'])}|[-·()]", " ", titulo).strip()
    if resto and not TITULO_ALTERADO.search(titulo):
        resto = re.sub(r"\s+", " ", resto)
        return f"{fila['cadena']} · {resto.title() if resto.isupper() else resto}"
    lugar = fila["calle"] or fila["barrio"] or fila["ciudad_maps"] or "sin ubicación"
    lugar = re.sub(r"^[0-9A-Z]{4}\+[0-9A-Z]{2,3},?\s*", "", str(lugar)).split(",")[0].strip() or str(fila["barrio"])
    return f"{fila['cadena']} · {lugar}"


def limpiar(lugares: pd.DataFrame, resenas: pd.DataFrame):
    """Devuelve (sucursales, reseñas, tabla de reglas con conteos)."""
    reglas = []

    def regla(nombre, antes, despues, accion):
        reglas.append({"regla": nombre, "antes": antes, "despues": despues,
                       "afectados": antes - despues, "accion": accion})

    n = len(lugares)
    lugares = lugares.drop_duplicates("place_id")
    regla("Lugar repetido (mismo place_id)", n, len(lugares), "Se conserva uno")

    n = len(lugares)
    lugares = lugares[lugares.apply(es_supermercado, axis=1)].copy()
    regla("Lugar que no es sala de supermercado de la cadena", n, len(lugares),
          "Excluido (bancos, cafeterías, farmacias, depósitos, tiendas dentro de malls)")

    n = len(lugares)
    lugares = lugares[lugares["calificacion"].notna() & (lugares["total_resenas"].fillna(0) > 0)]
    regla("Sucursal sin calificación ni reseñas", n, len(lugares), "Excluida")

    # Las sucursales cerradas (todo Ketal quebró entre 2024 y 2025) se conservan como caso
    # histórico: sus reseñas sirven para el modelo y para ver cómo se deterioró la cadena.
    reglas.append({"regla": "Sucursal cerrada", "antes": len(lugares), "despues": len(lugares),
                   "afectados": int(lugares["cerrado"].sum()),
                   "accion": "Se conserva como caso histórico; fuera de los indicadores de sucursales activas"})

    lugares["region"] = lugares["ciudad_maps"].map(REGION).fillna("Otra")
    lugares["sucursal"] = lugares.apply(etiqueta_sucursal, axis=1)
    # Si dos sucursales quedan con la misma etiqueta, se numeran.
    dup = lugares.groupby("sucursal").cumcount()
    lugares.loc[dup > 0, "sucursal"] = lugares["sucursal"] + " (" + (dup + 1).astype(str) + ")"
    cols = [f"estrellas_{i}" for i in range(1, 6)]
    total = lugares[cols].sum(axis=1)
    lugares["pct_negativas"] = (lugares["estrellas_1"] + lugares["estrellas_2"]) / total.where(total > 0) * 100

    n = len(resenas)
    resenas = resenas[resenas["place_id"].isin(lugares["place_id"])]
    regla("Reseña de un lugar excluido", n, len(resenas), "Excluida")

    n = len(resenas)
    resenas = resenas.drop_duplicates("review_id")
    regla("Reseña repetida (mismo review_id)", n, len(resenas), "Se conserva una")

    n = len(resenas)
    resenas = resenas[resenas["estrellas"].between(1, 5)]
    regla("Estrellas fuera de 1 a 5", n, len(resenas), "Excluida")

    resenas = resenas.copy()
    resenas["fecha_publicacion"] = pd.to_datetime(resenas["fecha_publicacion"], utc=True, errors="coerce")
    n = len(resenas)
    resenas = resenas[resenas["fecha_publicacion"].notna()]
    regla("Fecha de publicación inválida", n, len(resenas), "Excluida")

    resenas = resenas.merge(lugares[["place_id", "cadena", "region", "sucursal"]], on="place_id")
    resenas["negativa"] = (resenas["estrellas"] <= 2).astype(int)
    resenas["con_texto"] = resenas["texto"].str.len() > 0
    resenas["largo_texto"] = resenas["texto"].str.split().str.len().fillna(0).astype(int)
    reglas.append({"regla": "Reseña sin texto (solo estrellas)", "antes": len(resenas),
                   "despues": int(resenas["con_texto"].sum()),
                   "afectados": int((~resenas["con_texto"]).sum()),
                   "accion": "Se usa en indicadores; no entra al modelo"})
    return lugares.reset_index(drop=True), resenas.reset_index(drop=True), pd.DataFrame(reglas)
