"""Gera tiles vetoriais SINTÉTICOS (esquema OpenMapTiles) em volta do Quilombo (e um pedaço de
Várzea Grande), só para testes.
Não é geografia real: é uma grade de ruas inventada com os mesmos campos que o OpenFreeMap envia."""
import math, os, json
import mapbox_vector_tile
from shapely.geometry import LineString, Polygon, Point, box, mapping
from shapely.ops import transform  # noqa: E402 (aviso de depreciação é inofensivo)

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'tiles')
R = 6378137.0

def merc(lon, lat):
    x = math.radians(lon) * R
    y = math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) * R
    return x, y

def to_merc(geom):
    return transform(lambda x, y, z=None: merc(x, y), geom)

def tile_bounds(z, x, y):
    n = 2 ** z
    def lon(xx): return xx / n * 360 - 180
    def lat(yy): return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * yy / n))))
    w, e = lon(x), lon(x + 1)
    nlat, slat = lat(y), lat(y + 1)
    x0, y0 = merc(w, slat)
    x1, y1 = merc(e, nlat)
    return x0, y0, x1, y1

def tile_xy(lon, lat, z):
    n = 2 ** z
    x = int((lon + 180) / 360 * n)
    y = int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)
    return x, y

W, E, S, N = -56.120, -56.060, -15.610, -15.555
feats = {k: [] for k in ['transportation', 'transportation_name', 'water', 'waterway', 'park', 'landuse',
                         'landcover', 'building', 'place', 'poi', 'boundary']}

def add(layer, geom, **props):
    feats[layer].append((to_merc(geom), props))

def road(coords, cls, name=None, oneway=0, brunnel=None, ramp=0):
    g = LineString(coords)
    p = {'class': cls, 'oneway': oneway}
    if brunnel: p['brunnel'] = brunnel
    if ramp: p['ramp'] = 1
    add('transportation', g, **p)
    if name:
        add('transportation_name', g, **{'class': cls, 'name': name})

# área residencial grande
add('landuse', box(W, S, E, N), **{'class': 'residential'})
# avenida principal passando pelo centro do Quilombo (-15.5821)
road([(W, -15.5821), (E, -15.5821)], 'primary', 'Avenida Teste das Palmeiras')
# avenida secundária vertical
road([(-56.0925, S), (-56.0925, N)], 'secondary', 'Rua Teste Barão de Melgaço')
# rodovia em diagonal
road([(W, -15.560), (-56.095, -15.575), (E, -15.600)], 'trunk', 'Rodovia Teste MT-010')
# grade de ruas locais
nomes = ['Rua Um', 'Rua Dois', 'Rua Três', 'Rua Quatro', 'Rua Cinco', 'Rua Seis', 'Rua Sete', 'Rua Oito']
i = 0
lat = -15.606
while lat < N:
    if abs(lat - -15.5821) > 0.001:
        road([(W, lat), (E, lat)], 'minor', nomes[i % len(nomes)] + ' (horizontal)', oneway=1 if i % 3 == 0 else (-1 if i % 3 == 1 else 0))
    lat += 0.0035
    i += 1
lon = -56.118
while lon < E:
    if abs(lon - -56.0925) > 0.001:
        road([(lon, S), (lon, N)], 'minor', nomes[i % len(nomes)] + ' (vertical)', oneway=1 if i % 4 == 0 else 0)
    lon += 0.0042
    i += 1
road([(-56.090, -15.585), (-56.087, -15.587)], 'service')
road([(-56.104, -15.5900), (-56.098, -15.5880)], 'tertiary', 'Rua Teste Terciária')
road([(-56.110, -15.565), (-56.100, -15.595)], 'path')
# trilho
add('transportation', LineString([(W, -15.570), (E, -15.566)]), **{'class': 'rail'})
# rio (polígono + linha) e ponte da avenida vertical sobre ele
add('water', box(W, -15.6035, E, -15.6005), **{'class': 'river'})
add('waterway', LineString([(W, -15.602), (E, -15.602)]), **{'class': 'river', 'name': 'Rio Teste Cuiabá'})
road([(-56.0925, -15.6045), (-56.0925, -15.5995)], 'secondary', 'Rua Teste Barão de Melgaço', brunnel='bridge')
road([(-56.075, -15.585), (-56.072, -15.580)], 'minor', 'Túnel Teste', brunnel='tunnel')
# parque e mata
add('park', box(-56.083, -15.573, -56.077, -15.568), **{'class': 'park', 'name': 'Parque Teste'})
add('landcover', box(-56.115, -15.598, -56.108, -15.592), **{'class': 'wood'})
add('landuse', box(-56.0872, -15.5908, -56.0848, -15.5892), **{'class': 'hospital'})
# prédios perto do Quilombo
for dx in range(-3, 4):
    for dy in range(-2, 3):
        cx, cy = -56.0925 + dx * 0.0011 + 0.0005, -15.5821 + dy * 0.0009 + 0.0004
        add('building', box(cx - 0.00025, cy - 0.0002, cx + 0.00025, cy + 0.0002), render_height=6)
# bairros (place): Quilombo deve sumir (o app tem rótulo próprio); os outros aparecem
add('place', Point(-56.0925, -15.5810), **{'class': 'suburb', 'name': 'Quilombo'})
add('place', Point(-56.0830, -15.5780), **{'class': 'suburb', 'name': 'Duque de Caxias'})
add('place', Point(-56.1020, -15.5905), **{'class': 'neighbourhood', 'name': 'Goiabeiras'})
add('place', Point(-56.0979, -15.6010), **{'class': 'city', 'name': 'Cuiabá'})
# bairro de Várzea Grande (fora da área dos bairros do IBGE de Cuiabá): o nome do OSM deve continuar aparecendo
VG = (-56.1350, -15.6480)
add('place', Point(*VG), **{'class': 'suburb', 'name': 'Bairro Teste de Várzea Grande'})
# pontos de apoio
add('poi', Point(-56.0905, -15.5835), **{'class': 'police', 'subclass': 'police', 'name': 'Delegacia Teste do Quilombo', 'rank': 1})
add('poi', Point(-56.0860, -15.5900), **{'class': 'hospital', 'subclass': 'hospital', 'name': 'Hospital Teste', 'rank': 1})
add('poi', Point(-56.0950, -15.5790), **{'class': 'cafe', 'subclass': 'cafe', 'name': 'Café Teste (não deve aparecer)', 'rank': 1})
# divisa municipal
add('boundary', LineString([(-56.112, S), (-56.112, N)]), admin_level=8, maritime=0)

count = 0
AREAS = [(W, E, S, N), (VG[0] - 0.004, VG[0] + 0.004, VG[1] - 0.004, VG[1] + 0.004)]
for z in range(10, 15):
    tiles = set()
    for (aw, ae, as_, an) in AREAS:
        x0, y0 = tile_xy(aw, an, z)
        x1, y1 = tile_xy(ae, as_, z)
        tiles.update((x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1))
    for x, y in sorted(tiles):
        if True:
            bx0, by0, bx1, by1 = tile_bounds(z, x, y)
            buf = (bx1 - bx0) * 64 / 4096
            clip = box(bx0 - buf, by0 - buf, bx1 + buf, by1 + buf)
            layers = []
            for name, items in feats.items():
                fs = []
                for g, props in items:
                    if name == 'building' and z < 14:
                        continue
                    if name in ('transportation', 'transportation_name') and props.get('class') in ('minor', 'service', 'path') and z < 12:
                        continue
                    c = g.intersection(clip)
                    if c.is_empty:
                        continue
                    fs.append({'geometry': c.wkt, 'properties': props})
                if fs:
                    layers.append({'name': name, 'features': fs})
            data = mapbox_vector_tile.encode(layers, default_options={'quantize_bounds': (bx0, by0, bx1, by1), 'extents': 4096})
            os.makedirs(os.path.join(OUT, str(z), str(x)), exist_ok=True)
            open(os.path.join(OUT, str(z), str(x), f'{y}.pbf'), 'wb').write(data)
            count += 1
print('tiles', count)
