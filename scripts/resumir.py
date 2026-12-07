#!/usr/bin/env python3
"""Genera los productos publicos del visor a partir de los CSV horarios de PolarisDiario.

Los datos horarios crudos NO se copian al repositorio: este script los lee
desde la carpeta de PolarisDiario (Google Drive), aplica control de calidad,
agrega a escala diaria y decadiaria y escribe JSON livianos en docs/data/.

Uso:
    python scripts/resumir.py                       # origen por defecto
    python scripts/resumir.py --origen "D:/.../PolarisDiario/datos"

El origen tambien se puede fijar con la variable de entorno POLARIS_DATOS_DIR.

Reglas (documentadas tambien en docs/metodologia.md):
  Horario   - fuera de rango fisico -> NA; humedad de suelo = 0 exacto -> NA
              (sensor caido); temperatura/HR del aire con >= 24 h identicas -> NA;
              lluvia != 0 repetida >= 24 h -> NA.
  Diario    - media (lluvia: suma; tair_min: minimo; tair_max: maximo) si hay
              >= 18 h validas (lluvia: >= 22 h).
  Decadiario- decadas 1-10, 11-20, 21-fin de mes. Media de los valores diarios
              si hay >= 70 % de dias validos; lluvia: suma solo con todos los dias.
"""
from __future__ import annotations

import argparse
import json
import math
import os
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

RAIZ = Path(__file__).resolve().parents[1]
SALIDA = RAIZ / "docs" / "data"
ORIGEN_DEFECTO = RAIZ.parent / "Polaris_WebScrapping" / "PolarisDiario" / "datos"

# limites fisicos (min, max) por prefijo de variable; el minimo de hsuelo es exclusivo
RANGOS = {"tair": (-30, 50), "tsuelo": (-20, 70), "hr": (0, 100), "pp": (0, 150), "hsuelo": (0, 80)}
MIN_HORAS = 18          # de 24, para medias diarias
MIN_HORAS_PP = 22       # de 24, para la lluvia diaria
MIN_FRAC_DEC = 0.70     # fraccion de dias validos en la decada (medias)
PEGADO_H = 24           # horas identicas consecutivas -> sensor trabado (aire y lluvia)

ETIQUETAS = {
    "hsuelo": ("Humedad del suelo", "% VWC"),
    "tsuelo": ("Temperatura del suelo", "°C"),
    "tair_med": ("Temperatura del aire media", "°C"),
    "tair_min": ("Temperatura del aire mínima", "°C"),
    "tair_max": ("Temperatura del aire máxima", "°C"),
    "hr_med": ("Humedad relativa media", "%"),
    "pp": ("Precipitación", "mm"),
}


def leer(origen: Path) -> pd.DataFrame:
    files = sorted((origen / "horario").glob("*/polaris_*.csv"))
    if not files:
        raise SystemExit(f"No hay CSV horarios en {origen / 'horario'}")
    df = pd.concat((pd.read_csv(f, dtype={"estacion_id": str}) for f in files), ignore_index=True)
    df["fecha_hora"] = pd.to_datetime(df["fecha_hora"])
    df = df.drop_duplicates(["estacion_id", "fecha_hora"], keep="last")
    return df.sort_values(["estacion_id", "fecha_hora"]).reset_index(drop=True)


def _rachas(s: pd.Series, grupo: pd.Series) -> pd.Series:
    """Largo de la racha de valores identicos consecutivos (por estacion) de cada fila."""
    cambio = (s != s.groupby(grupo).shift()) | s.isna()
    rid = cambio.cumsum()
    return s.groupby(rid).transform("size").where(s.notna(), 0)


def control_calidad(df: pd.DataFrame, variables: list[str]) -> tuple[pd.DataFrame, pd.DataFrame]:
    filas = []
    for v in variables:
        x = df[v]
        n = int(x.notna().sum())
        if n == 0:
            continue
        lo, hi = RANGOS[v.split("_")[0]]
        malo_rango = (x <= lo) if v.startswith("hsuelo") else (x < lo)
        malo_rango = (malo_rango | (x > hi)) & x.notna()
        malo_pegado = pd.Series(False, index=df.index)
        if v.startswith(("tair", "hr")) or v == "pp":
            largo = _rachas(x, df["estacion_id"])
            malo_pegado = largo >= PEGADO_H
            if v == "pp":
                malo_pegado &= x != 0
        malo = malo_rango | malo_pegado
        for est, g in malo.groupby(df["estacion_id"]):
            nv = int(x[g.index].notna().sum())
            if nv:
                filas.append({"estacion_id": est, "variable": v, "horas": nv,
                              "fuera_rango": int(malo_rango[g.index].sum()),
                              "pegados": int(malo_pegado[g.index].sum())})
        df.loc[malo, v] = np.nan
    return df, pd.DataFrame(filas)


def agregar_diario(df: pd.DataFrame, variables: list[str]) -> pd.DataFrame:
    df = df.assign(fecha=df["fecha_hora"].dt.normalize())
    g = df.groupby(["estacion_id", "fecha"])
    cuentas = g[variables].count()
    out = {}
    for v in variables:
        if v == "pp":
            val, minimo = g[v].sum(min_count=1), MIN_HORAS_PP
        elif v == "tair_min" or v == "hr_min":
            val, minimo = g[v].min(), MIN_HORAS
        elif v == "tair_max" or v == "hr_max":
            val, minimo = g[v].max(), MIN_HORAS
        else:
            val, minimo = g[v].mean(), MIN_HORAS
        out[v] = val.where(cuentas[v] >= minimo)
    return pd.DataFrame(out).reset_index()


def agregar_decada(dia: pd.DataFrame, variables: list[str]) -> pd.DataFrame:
    f = dia["fecha"]
    d = np.select([f.dt.day <= 10, f.dt.day <= 20], [1, 11], 21)
    inicio = pd.to_datetime(dict(year=f.dt.year, month=f.dt.month, day=d))
    fin_mes = f + pd.offsets.MonthEnd(0)
    n_dias = np.where(d == 21, fin_mes.dt.day - 20, 10)
    dia = dia.assign(decada=inicio, n_dias=n_dias)
    g = dia.groupby(["estacion_id", "decada"])
    cuentas = g[variables].count()
    total = g["n_dias"].first()
    out = {}
    for v in variables:
        if v == "pp":
            out[v] = g[v].sum(min_count=1).where(cuentas[v] >= total)
        else:
            agg = {"tair_min": "min", "tair_max": "max", "hr_min": "min", "hr_max": "max"}.get(v, "mean")
            val = g[v].agg(agg)
            out[v] = val.where(cuentas[v] >= np.ceil(MIN_FRAC_DEC * total))
    return pd.DataFrame(out).reset_index().rename(columns={"decada": "fecha"})


def _lista(s: pd.Series, dec: int) -> list:
    return [None if (isinstance(x, float) and math.isnan(x)) else round(float(x), dec) for x in s]


def escribir_estacion(tabla: pd.DataFrame, variables: list[str], ruta: Path) -> list[str]:
    tabla = tabla.sort_values("fecha")
    utiles = [v for v in variables if tabla[v].notna().any()]
    tabla = tabla.dropna(subset=utiles, how="all")
    obj = {"fechas": tabla["fecha"].dt.strftime("%Y-%m-%d").tolist(),
           "series": {v: _lista(tabla[v], 1) for v in utiles}}
    ruta.parent.mkdir(parents=True, exist_ok=True)
    ruta.write_text(json.dumps(obj, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    return utiles


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--origen", type=Path,
                    default=Path(os.environ.get("POLARIS_DATOS_DIR") or ORIGEN_DEFECTO),
                    help="carpeta 'datos' de PolarisDiario (contiene horario/)")
    args = ap.parse_args()

    df = leer(args.origen)
    variables = [c for c in df.columns if c.split("_")[0] in RANGOS]
    nombres = df.groupby("estacion_id")["estacion"].last().str.strip()

    df, qc = control_calidad(df, variables)
    dia = agregar_diario(df, variables)
    dec = agregar_decada(dia, variables)

    estaciones = []
    for est in sorted(nombres.index, key=int):
        d = dia[dia.estacion_id == est]
        vd = escribir_estacion(d, variables, SALIDA / "diaria" / f"{est}.json")
        if not vd:
            continue
        escribir_estacion(dec[dec.estacion_id == est], variables, SALIDA / "decadiaria" / f"{est}.json")
        valid = d.dropna(subset=vd, how="all")["fecha"]
        hs = [v for v in vd if v.startswith("hsuelo")]
        dias_periodo = (valid.max() - valid.min()).days + 1
        q = qc[qc.estacion_id == est]
        estaciones.append({
            "id": est, "nombre": nombres[est],
            "inicio": valid.min().strftime("%Y-%m-%d"), "fin": valid.max().strftime("%Y-%m-%d"),
            "variables": vd,
            "profundidades": sorted(int(v.split("_")[1][:-2]) for v in hs),
            "completitud_hsuelo": (round(100 * d[hs].notna().any(axis=1).sum() / dias_periodo, 1) if hs else None),
            "horas_descartadas": int(q.fuera_rango.sum() + q.pegados.sum()),
        })

    # borrar JSON de estaciones que ya no tienen datos
    vigentes = {e["id"] for e in estaciones}
    for esc in ("diaria", "decadiaria"):
        for f in (SALIDA / esc).glob("*.json"):
            if f.stem not in vigentes:
                f.unlink()

    meta = {
        "generado": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ"),
        "fuente": "Red de estaciones SENAMHI en el portal Polaris (SIAP+Micros)",
        "etiquetas": ETIQUETAS,
        "reglas": {"min_horas": MIN_HORAS, "min_horas_pp": MIN_HORAS_PP,
                   "min_frac_decada": MIN_FRAC_DEC, "rangos": RANGOS, "pegado_horas": PEGADO_H},
        "estaciones": estaciones,
    }
    (SALIDA / "estaciones.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    qc[(qc.fuera_rango > 0) | (qc.pegados > 0)].to_csv(SALIDA / "control_calidad.csv", index=False)

    tam = sum(f.stat().st_size for f in SALIDA.rglob("*") if f.is_file())
    print(f"{len(estaciones)} estaciones | {len(dia)} filas diarias | {len(dec)} decadas | "
          f"{int(qc.fuera_rango.sum())} h fuera de rango, {int(qc.pegados.sum())} h pegadas | "
          f"{tam / 1e6:.1f} MB en {SALIDA}")


if __name__ == "__main__":
    main()
