/* Configure o provedor do mapa aqui.

   estilo: 'vetorial' (padrão) — ruas, bairros, rios e pontos de apoio são desenhados pelo
           próprio app a partir dos tiles vetoriais do OpenFreeMap (dados do OpenStreetMap,
           esquema OpenMapTiles). É o que permite as cores dia/noite, as larguras por zoom,
           as setas de mão única, o nome da rua atual e o painel "Camadas do mapa".
   estilo: 'raster' — usa só a imagem pronta do OpenStreetMap (como era antes).
           Se o vetorial falhar ao abrir, o app troca para o raster sozinho.

   O servidor público do OSM (tileUrl) é destinado a uso moderado: preserve a atribuição,
   o Referer e o cache HTTP; não faça download em massa. */
window.MAP_CONFIG = Object.freeze({
  estilo: 'vetorial',
  vectorUrl: 'https://tiles.openfreemap.org/planet',
  glyphsUrl: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  tileUrl: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
});
