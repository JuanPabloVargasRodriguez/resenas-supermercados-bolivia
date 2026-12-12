# Qué genera las quejas en los supermercados de Bolivia

[![Validar, procesar y publicar](https://github.com/JuanPabloVargasRodriguez/resenas-supermercados-bolivia/actions/workflows/pipeline.yml/badge.svg)](https://github.com/JuanPabloVargasRodriguez/resenas-supermercados-bolivia/actions/workflows/pipeline.yml)

**Dashboard en vivo:** https://juanpablovargasrodriguez.github.io/resenas-supermercados-bolivia/
· **Informe de monitoreo (Evidently):** https://juanpablovargasrodriguez.github.io/resenas-supermercados-bolivia/monitoreo/

> **In English:** an end-to-end data pipeline on Google Maps reviews of Bolivia's main supermarket chains (Hipermaxi, Fidalga, Ketal, IC Norte). Raw batches scraped with Apify are validated, cleaned, scored with a text classifier that flags complaints (TF-IDF + logistic regression, explained with SHAP), monitored for data drift with Evidently, and published to GitHub Pages by GitHub Actions only when every check passes.

## El problema

Las cadenas de supermercados reciben miles de reseñas públicas y casi no las responden (solo el **1,3 %** de las reseñas negativas capturadas tiene respuesta). Este proyecto responde:

- ¿Qué sucursales concentran las quejas y cómo evolucionan?
- ¿De qué se quejan los clientes?
- ¿Se puede detectar una queja solo por su texto, para usarlo con comentarios que llegan sin estrellas?

## Resultados principales (captura del 11 de diciembre de 2026)

| | |
|---|---|
| Sucursales activas analizadas | 39 (más 7 de Ketal, todas cerradas) |
| Reseñas en Google de esas sucursales | 80.796 |
| Reseñas negativas (1 o 2 estrellas) | 7,2 % |
| Rango entre sucursales con 100+ reseñas | 2,2 % a 13,5 % de negativas |
| Modelo en prueba (reseñas más recientes) | F1 0,71 frente a 0,32 de la referencia por cadena |

El caso **Ketal** muestra el valor de las reseñas como alerta temprana: sus últimas reseñas hablaban de estantes vacíos y productos por vencer antes de que todas sus sucursales cerraran.

## Arquitectura

```
Apify (Google Maps Scraper)  ──►  data/lotes/AAAA-MM-DD/supermercados_resenas_AAAA-MM-DD.json
        manual                              │ git push
                                            ▼
GitHub Actions ─ CI ─ pytest ─► validar.py ─► procesar.py ─► monitoreo.py ─► site/
                       │            │ (falla: se detiene,      (Evidently)
                       │            │  no se publica nada)
                       └─ CD ─ deploy-pages (solo si CI pasó) ─► GitHub Pages
Colab ─ limpieza, exploración, entrenamiento y SHAP ─► models/modelo_resenas.joblib
```

| Carpeta | Contenido |
|---|---|
| `data/lotes/` | Lotes crudos de Apify, uno por fecha de captura. El primero es la referencia. |
| `data/preparado/` | Tablas limpias de cada lote (las genera `procesar.py`). |
| `src/limpieza.py` | Reglas de limpieza; las mismas que usa el Colab. |
| `src/validar.py` | Reglas de calidad sobre el lote crudo, antes de limpiar. |
| `src/modelo.py` | Definición del modelo y métricas. |
| `src/procesar.py` | Limpia, aplica el modelo guardado y genera `site/data/*.json`. |
| `src/monitoreo.py` | Compara referencia y actualización con Evidently. |
| `src/simular_drift.py` | Simulación controlada de drift con datos sintéticos: altera columnas a propósito y comprueba que Evidently detecta exactamente esas. Informe en `/monitoreo/simulacion/`. |
| `models/` | Modelo entrenado en Colab, metadatos y pesos SHAP. |
| `notebooks/` | Cuaderno de Colab (etapas 2 y 3). |
| `site/` | Dashboard: HTML, CSS, JavaScript y Chart.js. |
| `tests/` | Pruebas del validador. |

## Reproducir

```bash
python -m venv .venv && source .venv/bin/activate   # en Windows: .venv\Scripts\activate
pip install -r requirements.txt
pytest -q tests
python src/validar.py data/lotes
python src/procesar.py
python src/monitoreo.py
python src/simular_drift.py          # o --escenario todas --intensidad 0.3
cd site && python -m http.server 8000                 # abrir http://localhost:8000
```

Para reentrenar el modelo, abre `notebooks/Colab_resenas_supermercados.ipynb` en Colab, ejecútalo completo y copia `modelo_resenas.joblib`, `metadata.json` y `shap_global.csv` a `models/`. El cuaderno instala las mismas versiones de `requirements.txt` para que el modelo se pueda cargar en Actions.

## Datos y extracción

Actor `compass/crawler-google-places`, búsquedas `Hipermaxi`, `Fidalga`, `Ketal` e `IC Norte` en Bolivia, hasta 25 lugares por búsqueda y 50 reseñas por lugar (las más recientes), sin datos personales de los autores. La segunda captura usa la misma configuración con `reviewsStartDate` igual a la hora de la primera, para traer solo reseñas nuevas. El registro completo está en el informe.

## Qué valida el pipeline

`validar.py` revisa el lote crudo y detiene todo si falla una regla: campos obligatorios, búsqueda dentro de las cuatro cadenas, `totalScore` entre 1 y 5, `reviewsCount` entero no negativo, `stars` entero entre 1 y 5, `reviewId` único, fecha de publicación válida y no posterior a la captura, cobertura de las cuatro cadenas y nombre de archivo correcto.

## Límites y ética

- Una reseña es una opinión pública: no mide ventas, demanda ni la satisfacción de todos los clientes.
- El 60 % de las reseñas no tiene texto; el modelo se entrenó con unas 720 y comete errores con textos muy cortos o en otros idiomas.
- SHAP explica qué palabras usa el modelo; no demuestra causalidad.
- No se extrajeron nombres ni perfiles de los autores. Sin credenciales en el repositorio.
- Estudio académico independiente, sin vínculo con las cadenas.
- Se usó IA (Claude) como apoyo para el código y la redacción; los resultados se verificaron ejecutando el pipeline y contrastando los indicadores del dashboard con Python.

Autor: Juan Pablo Vargas Rodríguez · Big Data Analytics · 2026
