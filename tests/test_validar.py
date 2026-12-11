import copy
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import validar  # noqa: E402

FECHA = "2026-12-11"


def lote_valido():
    resena = {"reviewId": "r1", "stars": 4, "publishedAtDate": "2026-12-01T10:00:00.000Z", "text": "Buen surtido"}
    lugares = []
    for i, cadena in enumerate(["Hipermaxi", "Fidalga", "Ketal", "IC Norte"]):
        r = dict(resena, reviewId=f"r{i}")
        lugares.append({"placeId": f"p{i}", "title": f"{cadena} Centro", "searchString": cadena,
                        "totalScore": 4.1, "reviewsCount": 10, "reviews": [r]})
    return lugares


def test_lote_valido_no_tiene_errores():
    assert validar.validar_items(lote_valido(), FECHA) == []


def test_estrellas_fuera_de_rango_se_detectan():
    lote = lote_valido()
    lote[0]["reviews"][0]["stars"] = 7
    assert any("stars=7" in e for e in validar.validar_items(lote, FECHA))


def test_estrellas_como_texto_se_detectan():
    lote = lote_valido()
    lote[0]["reviews"][0]["stars"] = "5"
    assert validar.validar_items(lote, FECHA)


def test_review_id_repetido_se_detecta():
    lote = lote_valido()
    lote[1]["reviews"].append(copy.deepcopy(lote[0]["reviews"][0]))
    assert any("repetido" in e for e in validar.validar_items(lote, FECHA))


def test_fecha_futura_se_detecta():
    lote = lote_valido()
    lote[0]["reviews"][0]["publishedAtDate"] = "2027-03-01T00:00:00Z"
    assert any("posterior" in e for e in validar.validar_items(lote, FECHA))


def test_falta_place_id_se_detecta():
    lote = lote_valido()
    del lote[2]["placeId"]
    assert any("placeId" in e for e in validar.validar_items(lote, FECHA))


def test_calificacion_fuera_de_rango_se_detecta():
    lote = lote_valido()
    lote[0]["totalScore"] = 0
    assert any("totalScore" in e for e in validar.validar_items(lote, FECHA))


def test_falta_una_cadena_se_detecta():
    lote = [x for x in lote_valido() if x["searchString"] != "Ketal"]
    assert any("Ketal" in e for e in validar.validar_items(lote, FECHA))


def test_nombre_de_archivo_incorrecto_falla(tmp_path):
    carpeta = tmp_path / FECHA
    carpeta.mkdir()
    (carpeta / "datos.json").write_text(json.dumps(lote_valido()), encoding="utf-8")
    assert not validar.validar_carpeta(carpeta)["valido"]


def test_main_devuelve_1_si_hay_error(tmp_path):
    carpeta = tmp_path / "lotes" / FECHA
    carpeta.mkdir(parents=True)
    lote = lote_valido()
    lote[0]["reviews"][0]["stars"] = 0
    (carpeta / f"supermercados_resenas_{FECHA}.json").write_text(json.dumps(lote), encoding="utf-8")
    assert validar.main([str(tmp_path / "lotes"), "--salida", str(tmp_path / "r.json")]) == 1

