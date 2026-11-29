"""Gera MapaSeguro/js/bairros-limites.js: o limite oficial (IBGE, Censo 2022) dos bairros do app.

O app usa 11 bairros (lista BAIRROS em js/app.js). Para cada um, este script pega o limite na
Malha de Bairros do IBGE (Censo Demográfico 2022), no formato do pacote geobr (IPEA):
https://github.com/ipea/geobr_prep_data/releases (arquivo neighborhoods_2022.parquet).

Nomes do app que não são nome oficial no IBGE:
  - "CPA": os conjuntos CPA I a IV ficam no bairro oficial Morada da Serra -> usa o limite dele;
  - "Verdão": nome popular da região do antigo estádio (hoje Arena Pantanal). O IBGE não tem esse
    bairro (a arena fica em Cidade Alta), então ele fica sem limite e o app mostra uma área aproximada.

Como rodar (na raiz do projeto):
    pip install geopandas pyarrow shapely
    npm install -g mapshaper            # ou deixe o script usar "npx mapshaper"
    python ferramentas/gerar_bairros.py caminho/para/neighborhoods_2022.parquet

O script também mostra o ponto do rótulo de cada bairro (centro "visual", sempre dentro dele),
que é o que está em BAIRROS no js/app.js.
"""
import json, os, shutil, subprocess, sys, tempfile
import geopandas as gpd
from shapely.geometry import shape, MultiPolygon, Point
from shapely.ops import polylabel

CUIABA = 5103403
RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SAIDA = os.path.join(RAIZ, 'MapaSeguro', 'js', 'bairros-limites.js')
TOLERANCIA_M = 5          # simplificação dos limites (metros)
# nome no app -> nome oficial no IBGE
APP = {
    'Centro Norte': 'Centro Norte', 'Coxipó': 'Coxipó', 'CPA': 'Morada da Serra',
    'Jardim das Palmeiras': 'Jardim das Palmeiras', 'Boa Esperança': 'Boa Esperança',
    'Osmar Cabral': 'Osmar Cabral', 'Pascoal Ramos': 'Pascoal Ramos', 'Grande Terceiro': 'Grande Terceiro',
    'Bandeirantes': 'Bandeirantes', 'Quilombo': 'Quilombo',
}


def arred(coords):
    if isinstance(coords[0], (int, float)):
        return [round(coords[0], 5), round(coords[1], 5)]
    return [arred(c) for c in coords]


def ponto_do_rotulo(geo):
    """Centro "visual": o centroide, se cai bem dentro do bairro; senão, o ponto mais perto do
    centroide que ainda fica longe da divisa (metade da folga máxima do polylabel)."""
    maior = max(geo.geoms, key=lambda x: x.area) if isinstance(geo, MultiPolygon) else geo
    pl = polylabel(maior, tolerance=0.00002)
    folga_max = maior.exterior.distance(pl)
    ce = geo.centroid
    if maior.contains(ce) and maior.boundary.distance(ce) >= 0.3 * folga_max:
        return ce
    w, s, e, n = maior.bounds
    melhor, dist = pl, ce.distance(pl)
    for i in range(61):
        for j in range(61):
            p = Point(w + (e - w) * i / 60, s + (n - s) * j / 60)
            if maior.contains(p) and maior.boundary.distance(p) >= 0.5 * folga_max and ce.distance(p) < dist:
                melhor, dist = p, ce.distance(p)
    return melhor


def main(parquet):
    g = gpd.read_parquet(parquet)
    c = g[g['code_muni'] == CUIABA].to_crs(4326)
    d = c.dissolve('name_neighborhood').reset_index()
    d = d[d['name_neighborhood'].isin(APP.values())]
    faltando = set(APP.values()) - set(d['name_neighborhood'])
    if faltando:
        sys.exit(f'Não achei no IBGE: {faltando}')
    with tempfile.TemporaryDirectory() as tmp:
        ent, sai = os.path.join(tmp, 'b.geojson'), os.path.join(tmp, 's.geojson')
        d[['name_neighborhood', 'geometry']].to_file(ent, driver='GeoJSON')
        cmd = shutil.which('mapshaper')
        base = [cmd] if cmd else ['npx', '--yes', 'mapshaper']
        subprocess.run(base + [ent, '-simplify', 'dp', f'interval={TOLERANCIA_M}', 'keep-shapes',
                               '-o', 'precision=0.00001', 'format=geojson', sai], check=True)
        simples = {f['properties']['name_neighborhood']: f['geometry'] for f in json.load(open(sai, encoding='utf-8'))['features']}
    originais = dict(zip(d['name_neighborhood'], d.geometry))
    dados = {}
    for app, oficial in APP.items():
        geo = shape(simples[oficial])
        w, s, e, n = geo.bounds
        rot = ponto_do_rotulo(originais[oficial])
        dados[app] = {'oficial': oficial, 'bbox': [round(w, 5), round(s, 5), round(e, 5), round(n, 5)],
                      'geometria': {'type': simples[oficial]['type'], 'coordinates': arred(simples[oficial]['coordinates'])}}
        print(f'{app:22s} rótulo lat {rot.y:.5f}  lng {rot.x:.5f}' + ('' if app == oficial else f'  (oficial: {oficial})'))
    corpo = json.dumps(dados, ensure_ascii=False, separators=(',', ':')).replace('},"', '},\n"')
    with open(SAIDA, 'w', encoding='utf-8') as out:
        out.write('/* Limite oficial (IBGE, Malha de Bairros do Censo 2022, via geobr/IPEA) dos bairros do app.\n'
                  '   Simplificado (~5 m) com o mapshaper. "CPA" usa o bairro oficial Morada da Serra (CPA I a IV);\n'
                  '   "Verdão" não existe no IBGE e fica sem limite. Gerado por ferramentas/gerar_bairros.py. */\n'
                  'window.BAIRROS_LIMITES = ' + corpo + ';\n')
    print(f'{len(dados)} limites -> {os.path.relpath(SAIDA, RAIZ)} ({os.path.getsize(SAIDA) // 1024} KB)')


if __name__ == '__main__':
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(sys.argv[1])
