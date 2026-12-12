"""Pruebas de la simulación de drift: Evidently debe detectar exactamente las columnas alteradas."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import simular_drift as sd  # noqa: E402
from monitoreo import cargar  # noqa: E402


@pytest.fixture(scope="module")
def referencia():
    fechas = sorted(p.name for p in sd.PREPARADO.iterdir() if p.is_dir())
    return cargar(fechas[0])


@pytest.mark.parametrize("escenario", list(sd.ESCENARIOS))
def test_drift_solo_en_columnas_alteradas(referencia, escenario):
    act, _ = sd.alterar(referencia, sd.ESCENARIOS[escenario])
    _, pvals = sd.comparar(referencia, act)
    detectadas = sorted(c for c, p in pvals.items() if p < sd.UMBRAL_P)
    assert detectadas == sorted(sd.ESCENARIOS[escenario])


def test_la_simulacion_no_toca_la_referencia(referencia):
    copia = referencia.copy()
    sd.alterar(referencia, sd.COLUMNAS)
    assert referencia.equals(copia)
