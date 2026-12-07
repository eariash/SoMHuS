# Visor de humedad de suelo · Red Polaris · SENAMHI

Visor web estático (GitHub Pages) de la humedad y la temperatura del suelo de las
estaciones SENAMHI de la red Polaris, a escala **diaria** y **decadiaria**
(días 1–10, 11–20 y 21 al fin de mes).

Vistas:

- **Serie temporal**: una estación, varias profundidades, último valor y cambio, lluvia como contexto, estadísticas del periodo.
- **Comparación interanual**: los años superpuestos de enero a diciembre, diferencia del año actual frente a los anteriores y resumen mensual.
- **Entre estaciones**: hasta 5 estaciones a la misma profundidad, con estadísticas sobre las mismas fechas.
- **Estaciones y método**: inventario, completitud y reglas de control de calidad.

Cálculo extra: **lámina de agua del perfil** (mm) = suma de la humedad volumétrica de cada capa de 10 cm hasta la profundidad elegida.

## Qué es público y qué no

| Público (en este repo / en la web) | Privado (no entra al repo) |
|---|---|
| `docs/data/diaria/*.json`, `docs/data/decadiaria/*.json`: valores agregados con control de calidad | CSV horarios crudos (`PolarisDiario/datos/horario`, en Google Drive) |
| `docs/data/estaciones.json`: inventario y reglas | Credenciales del portal Polaris (`.env` de PolarisDiario) |
| `docs/data/control_calidad.csv`: horas descartadas por variable | |

Los datos crudos **nunca se copian** a esta carpeta: `scripts/resumir.py` los lee desde PolarisDiario y escribe solo los agregados.

## Estructura

```
scripts/resumir.py   CSV horarios -> control de calidad -> diario -> decadiario -> docs/data/*.json
docs/                sitio publicado por GitHub Pages (HTML + CSS + JS sin dependencias)
  data/              productos generados (se regeneran, no editar a mano)
  img/logo-senamhi.png   (opcional) logo institucional; si no existe se muestra solo el texto
publicar.bat / .sh   regenera los datos y hace commit + push
```

## Actualizar los datos

```bash
python scripts/resumir.py                     # origen: ../Polaris_WebScrapping/PolarisDiario/datos
python scripts/resumir.py --origen "RUTA/PolarisDiario/datos"
```

También se puede fijar el origen con la variable de entorno `POLARIS_DATOS_DIR`.
Requiere Python 3.10+ y pandas.

Para publicar (regenerar + commit + push): `publicar.bat` en Windows o `./publicar.sh` en Mac/Linux.
En la PC Windows que ya corre PolarisDiario se puede programar `publicar.bat` una vez al día
en el Programador de tareas (por ejemplo a las 06:30), después de una corrida de `actualizar`.

## Ver el sitio en local

```bash
python -m http.server 8000 -d docs     # abrir http://localhost:8000
```

(Abrir `docs/index.html` con doble clic no funciona: el navegador bloquea la lectura de los JSON.)

## Publicar en GitHub Pages (una sola vez)

1. Crear el repositorio en GitHub y hacer el primer push de esta carpeta.
2. *Settings → Pages → Build and deployment*: **Deploy from a branch**, rama `main`, carpeta **`/docs`**.
3. El sitio queda en `https://<usuario-u-organizacion>.github.io/<repositorio>/`.

## Control de calidad (resumen)

- Horario: fuera de rango físico → descartado (humedad del suelo: 0 exacto o > 80 %); aire y lluvia (≠ 0) con ≥ 24 h idénticas → descartado.
- Diario: media si hay ≥ 18 h válidas; lluvia: suma con ≥ 22 h.
- Decadiario: media si ≥ 70 % de días válidos; lluvia: suma solo con todos los días.

Las reglas están al inicio de `scripts/resumir.py` y se muestran en la pestaña *Estaciones y método*.
