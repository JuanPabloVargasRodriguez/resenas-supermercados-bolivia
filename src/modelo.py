"""Modelo: ¿la reseña es negativa (1 o 2 estrellas)? Se predice desde el texto y la cadena.

Uso real: clasificar comentarios que llegan sin estrellas (WhatsApp, Facebook, buzón)
y medir qué palabras se asocian a las quejas.
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (average_precision_score, balanced_accuracy_score, f1_score,
                             precision_score, recall_score)
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder

from limpieza import sin_tildes

SEMILLA = 42
VARIABLES = ["texto", "cadena"]
OBJETIVO = "negativa"
# Palabras vacías en español. "no", "nunca" y "sin" se dejan a propósito: cambian el sentido.
VACIAS = sorted(set("""
a al algo algunas algunos ante antes como con contra cual cuando de del desde donde durante e el ella
ellas ellos en entre era eran es esa esas ese eso esos esta estaba estan estar este esto estos fue fueron
ha hay la las le les lo los mas me mi mis mucho muy nos o os otra otro para pero por porque que quien se
ser si sobre son su sus te tiene tienen todo todos tu un una uno unos y ya yo
""".split()))


def preparar_texto(texto: str) -> str:
    return sin_tildes(texto).replace("<br>", " ")


def construir_pipeline(alpha: float = 1.0) -> Pipeline:
    """Todo lo que se aprende (vocabulario, pesos IDF, categorías) se ajusta solo con entrenamiento."""
    pre = ColumnTransformer([
        ("texto", TfidfVectorizer(preprocessor=preparar_texto, stop_words=VACIAS,
                                  ngram_range=(1, 2), min_df=2, sublinear_tf=True), "texto"),
        ("cadena", OneHotEncoder(handle_unknown="ignore"), ["cadena"]),
    ])
    clf = LogisticRegression(alpha=alpha, class_weight="balanced", max_iter=5000, random_state=SEMILLA)
    return Pipeline([("pre", pre), ("clf", clf)])


def separar_por_tiempo(df: pd.DataFrame, entrenamiento=0.70, validacion=0.15):
    """Entrenamiento con las reseñas más antiguas, validación con las siguientes y prueba con las más recientes.

    Así se simula el uso real (predecir reseñas futuras) y ninguna reseña (entidad) aparece en dos conjuntos.
    """
    df = df.sort_values("fecha_publicacion").reset_index(drop=True)
    n = len(df)
    a, b = int(n * entrenamiento), int(n * (entrenamiento + validacion))
    return df.iloc[:a], df.iloc[a:b], df.iloc[b:]


def metricas(y, prob, umbral=0.5) -> dict:
    pred = (np.asarray(prob) >= umbral).astype(int)
    return {
        "f1_negativa": round(f1_score(y, pred, zero_division=0), 3),
        "precision_negativa": round(precision_score(y, pred, zero_division=0), 3),
        "recall_negativa": round(recall_score(y, pred, zero_division=0), 3),
        "exactitud_balanceada": round(balanced_accuracy_score(y, pred), 3),
        "precision_promedio_AP": round(average_precision_score(y, prob), 3),
    }
