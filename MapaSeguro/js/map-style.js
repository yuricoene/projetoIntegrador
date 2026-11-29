/* =========================================================
   Estilo do mapa base: ruas, bairros, rios, prédios e pontos de apoio
   ---------------------------------------------------------
   Tiles vetoriais do OpenFreeMap (dados do OpenStreetMap, esquema OpenMapTiles)
   desenhados com as cores do próprio app, nos temas claro e escuro.

   Ideias adaptadas da análise do mapa do Waze (sem copiar código nem arquivos dele):
   - cada tipo de via tem uma TABELA DE LARGURA POR ZOOM: na cidade só as avenidas
     aparecem; no zoom de rua todas ficam largas e fáceis de ler;
   - a BORDA (casing) é desenhada embaixo e o PREENCHIMENTO em cima, ordenados pela
     importância da via: os cruzamentos se fundem como num mapa de navegação;
   - SETAS DE MÃO ÚNICA só no zoom de rua;
   - paletas DIA e NOITE (trocadas pela chave sol/lua do app);
   - cada camada pertence a um GRUPO, que o painel "Camadas do mapa" liga e desliga
     (o mapa recebe "o que mostrar", como o MapContent do Waze).
   Se os tiles vetoriais não carregarem, o mapa usa a imagem raster do OSM (reserva).
   ========================================================= */
(function(){
  'use strict';
  const CFG = window.MAP_CONFIG || {};
  const SRC = 'omt';            // fonte vetorial (OpenMapTiles)
  const RASTER = 'osm-base';    // camada de reserva: imagem pronta do OSM
  const ATRIBUICAO =
    '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> ' +
    '<a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">&copy; OpenMapTiles</a> ' +
    'Dados do <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';

  /* ---------- Paletas (cores próprias do app) ---------- */
  const PALETAS = {
    light: {
      fundo: '#f2efe9', residencial: 'rgba(232,225,212,0.6)',
      grama: '#d7ebc4', mata: '#c5e2ad', alagado: '#d2e9e2', campo: '#ecefd8', parque: '#cde8b5',
      usoSaude: '#f7e1e1', usoEscola: '#f4ecd6', usoCemiterio: '#dde7d4', usoEsporte: '#d3ecc0', usoIndustria: '#ebe5ec',
      agua: '#a3d0f1', rio: '#8ec5ec', aeroporto: '#e8e4ef', pista: '#d3cfdc',
      predio: '#e3ddd2', predioBorda: '#d4cdbf',
      via: {                    // [preenchimento, borda]
        motorway: ['#f6a945', '#c97c1e'], trunk: ['#f8bb57', '#cf8c2e'],
        primary: ['#fdd776', '#d5a843'], secondary: ['#fff0b0', '#d6c07c'],
        tertiary: ['#ffffff', '#cbc3b2'], minor: ['#ffffff', '#d5cebf'],
        service: ['#fcfbf8', '#dcd6ca'], track: ['#f5f0e4', '#d6cdbb']
      },
      caminho: '#c4b496', trilho: '#a49f96', limite: '#a597b5',
      halo: '#ffffff', rotuloVia: '#4b5159', rotuloViaForte: '#2f353d', rotuloAgua: '#3d76ab',
      rotuloBairro: '#6e7785', rotuloCidade: '#1d242e', rotuloApoio: '#4f5866',
      seta: '#6f7883', delegacia: '#1f6feb', hospital: '#e5372e'
    },
    dark: {
      fundo: '#161e2a', residencial: 'rgba(31,41,56,0.7)',
      grama: '#1c3529', mata: '#19321f', alagado: '#183236', campo: '#1e2b24', parque: '#1b3a2b',
      usoSaude: '#35232c', usoEscola: '#2e2a22', usoCemiterio: '#1f2d25', usoEsporte: '#1a3326', usoIndustria: '#262435',
      agua: '#102c48', rio: '#17406a', aeroporto: '#232536', pista: '#33374d',
      predio: '#212b39', predioBorda: '#2b3647',
      via: {
        motorway: ['#d08a33', '#6f4512'], trunk: ['#c58740', '#6a481d'],
        primary: ['#a98d50', '#5d4b28'], secondary: ['#7b7358', '#433e30'],
        tertiary: ['#4b586f', '#2a3344'], minor: ['#3e4a5d', '#252e3d'],
        service: ['#354050', '#222a37'], track: ['#333b46', '#212833']
      },
      caminho: '#56627a', trilho: '#5b6274', limite: '#6c6283',
      halo: '#101722', rotuloVia: '#c3ccd9', rotuloViaForte: '#e6ebf2', rotuloAgua: '#79a6d6',
      rotuloBairro: '#8d99ad', rotuloCidade: '#eef2f7', rotuloApoio: '#b0bac9',
      seta: '#8f9bb1', delegacia: '#4d8dff', hospital: '#ff5a52'
    }
  };

  /* ---------- Vias: tabela de largura (px) por zoom ----------
     Mesma ideia da tabela de larguras do Waze: a geometria chega uma vez e
     a largura muda com o zoom sem refazer nada. */
  const CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service', 'track'];
  const ZS = [5, 8, 10, 12, 13, 14, 15, 16, 17, 18, 20];
  const LARGURA = {
    motorway:  [0.8, 1.4, 2.2, 3.4, 4.5, 6.0, 8.0, 11,  15,   21,   40],
    trunk:     [0.6, 1.2, 2.0, 3.2, 4.2, 5.6, 7.5, 10,  14,   20,   38],
    primary:   [0,   0.8, 1.4, 2.6, 3.6, 5.0, 6.8, 9.0, 12.5, 18,   34],
    secondary: [0,   0.4, 1.0, 2.0, 3.0, 4.2, 5.8, 8.0, 11,   16,   30],
    tertiary:  [0,   0,   0.6, 1.4, 2.2, 3.4, 5.0, 7.4, 10.4, 15,   28],
    minor:     [0,   0,   0,   0.6, 1.2, 2.2, 3.6, 5.6, 8.2,  11.8, 22],
    service:   [0,   0,   0,   0,   0.4, 0.9, 1.7, 3.0, 4.6,  6.8,  13],
    track:     [0,   0,   0,   0,   0.4, 0.9, 1.7, 3.0, 4.6,  6.8,  13]
  };
  const BORDA = [0, 0.6, 0.8, 1.0, 1.2, 1.5, 1.8, 2.2, 2.6, 3.0, 4.0];   // borda total (os dois lados)
  const ORDEM = {motorway: 8, trunk: 7, primary: 6, secondary: 5, tertiary: 4, minor: 3, service: 2, track: 1};

  const classe = ['get', 'class'];
  const brunnel = ['coalesce', ['get', 'brunnel'], ''];
  const ehLinha = ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false];
  const ehPonto = ['match', ['geometry-type'], ['Point', 'MultiPoint'], true, false];
  const ehVia = ['match', classe, CLASSES, true, false];
  const nome = ['coalesce', ['get', 'name:pt'], ['get', 'name'], ['get', 'name:latin']];
  const ehDelegacia = ['any', ['==', classe, 'police'], ['==', ['get', 'subclass'], 'police']];
  const ehHospital = ['all', ['==', classe, 'hospital'], ['match', ['get', 'subclass'], ['hospital', 'clinic'], true, false]];

  function porClasse(valor, padrao){
    const m = ['match', classe];
    CLASSES.forEach(c => m.push(c, valor(c)));
    m.push(padrao);
    return m;
  }
  /* largura por zoom e por classe; acessos (ramp) ficam um pouco mais finos */
  function largura(comBorda){
    const e = ['interpolate', ['exponential', 1.5], ['zoom']];
    ZS.forEach((z, i) => {
      const m = porClasse(c => {
        const w = LARGURA[c][i];
        return comBorda ? (w > 0 ? +(w + BORDA[i]).toFixed(2) : 0) : w;
      }, 0);
      e.push(z, ['*', ['case', ['==', ['get', 'ramp'], 1], 0.7, 1], m]);
    });
    return e;
  }
  const corVia = (p, i) => porClasse(c => p.via[c][i], p.via.minor[i]);
  const ordem = porClasse(c => ORDEM[c], 0);
  const prioridadeRotulo = porClasse(c => 10 - ORDEM[c], 10);
  const opacidadeVia = ['interpolate', ['linear'], ['zoom'], 11, ['match', classe, ['minor', 'service', 'track'], 0, 1], 12.5, 1];
  function filtroVia(tipo){
    const b = tipo === 'ponte' ? ['==', brunnel, 'bridge']
      : tipo === 'tunel' ? ['==', brunnel, 'tunnel']
      : ['match', brunnel, ['bridge', 'tunnel'], false, true];
    return ['all', ehLinha, ehVia, b];
  }

  /* ---------- Camadas (de baixo para cima) ---------- */
  function camadas(p, opts){
    const excluir = (opts && opts.excluirBairros) || [];
    const L = [];
    const add = (grupo, camada) => { camada.metadata = {'ms:grupo': grupo}; camada.source = SRC; L.push(camada); };
    const via = (id, tipo, comBorda, extraPaint) => ({
      id, type: 'line', 'source-layer': 'transportation', filter: filtroVia(tipo),
      layout: {'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ordem},
      paint: Object.assign({'line-color': corVia(p, comBorda ? 1 : 0), 'line-width': largura(comBorda), 'line-opacity': opacidadeVia}, extraPaint || {})
    });

    // áreas
    add('base', {id: 'ms-residencial', type: 'fill', 'source-layer': 'landuse', minzoom: 10,
      filter: ['match', classe, ['residential', 'suburb', 'quarter', 'neighbourhood'], true, false],
      paint: {'fill-color': p.residencial}});
    add('base', {id: 'ms-cobertura', type: 'fill', 'source-layer': 'landcover',
      filter: ['match', classe, ['wood', 'grass', 'wetland', 'farmland'], true, false],
      paint: {'fill-color': ['match', classe, 'wood', p.mata, 'wetland', p.alagado, 'farmland', p.campo, p.grama], 'fill-opacity': 0.9}});
    add('base', {id: 'ms-parque', type: 'fill', 'source-layer': 'park',
      paint: {'fill-color': p.parque, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0.5, 12, 0.9]}});
    add('base', {id: 'ms-uso', type: 'fill', 'source-layer': 'landuse', minzoom: 11,
      filter: ['match', classe, ['hospital', 'school', 'university', 'college', 'kindergarten', 'cemetery', 'industrial', 'stadium', 'pitch', 'playground', 'military'], true, false],
      paint: {'fill-color': ['match', classe, 'hospital', p.usoSaude, ['school', 'university', 'college', 'kindergarten'], p.usoEscola,
        'cemetery', p.usoCemiterio, ['stadium', 'pitch', 'playground'], p.usoEsporte, p.usoIndustria]}});
    add('base', {id: 'ms-agua', type: 'fill', 'source-layer': 'water', filter: ['!=', brunnel, 'tunnel'],
      paint: {'fill-color': p.agua}});
    add('base', {id: 'ms-rio', type: 'line', 'source-layer': 'waterway', minzoom: 8,
      filter: ['all', ehLinha, ['!=', brunnel, 'tunnel']],
      layout: {'line-cap': 'round', 'line-join': 'round'},
      paint: {'line-color': p.rio, 'line-width': ['interpolate', ['exponential', 1.4], ['zoom'],
        8, ['match', classe, 'river', 0.8, 0.3], 13, ['match', classe, 'river', 2.5, 0.8], 18, ['match', classe, 'river', 8, 3]]}});
    add('base', {id: 'ms-aeroporto', type: 'fill', 'source-layer': 'aeroway', minzoom: 11,
      filter: ['match', ['geometry-type'], ['Polygon', 'MultiPolygon'], true, false],
      paint: {'fill-color': p.aeroporto}});
    add('base', {id: 'ms-pista', type: 'line', 'source-layer': 'aeroway', minzoom: 11,
      filter: ['all', ehLinha, ['match', classe, ['runway', 'taxiway'], true, false]],
      paint: {'line-color': p.pista, 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'],
        11, ['match', classe, 'runway', 2, 0.5], 17, ['match', classe, 'runway', 40, 8]]}});
    add('predios', {id: 'ms-predios', type: 'fill', 'source-layer': 'building', minzoom: 15,
      paint: {'fill-color': p.predio, 'fill-outline-color': p.predioBorda,
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 15, 0, 15.6, 1]}});

    // vias: túnel (tracejado) → caminhos e trilhos → bordas → preenchimentos → pontes
    add('base', via('ms-tunel-borda', 'tunel', true, {'line-dasharray': [0.7, 0.5]}));
    add('base', via('ms-tunel', 'tunel', false, {'line-opacity': 0.6}));
    add('base', {id: 'ms-caminho', type: 'line', 'source-layer': 'transportation', minzoom: 14,
      filter: ['all', ehLinha, ['==', classe, 'path'], ['!=', brunnel, 'tunnel']],
      paint: {'line-color': p.caminho, 'line-dasharray': [1.4, 1.1],
        'line-width': ['interpolate', ['linear'], ['zoom'], 14, 0.8, 18, 2.2]}});
    add('base', {id: 'ms-trilho', type: 'line', 'source-layer': 'transportation', minzoom: 11,
      filter: ['all', ehLinha, ['match', classe, ['rail', 'transit'], true, false]],
      paint: {'line-color': p.trilho, 'line-dasharray': [3, 2],
        'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.6, 18, 2.6]}});
    add('base', via('ms-via-borda', 'nivel', true));
    add('base', via('ms-via', 'nivel', false));
    add('base', via('ms-ponte-borda', 'ponte', true));
    add('base', via('ms-ponte', 'ponte', false));

    // setas de mão única (só no zoom de rua)
    const seta = (id, sentido) => ({
      id, type: 'symbol', 'source-layer': 'transportation', minzoom: 16,
      filter: ['all', ehLinha, ['==', ['get', 'oneway'], sentido],
        ['match', classe, ['trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service'], true, false]],
      layout: {'symbol-placement': 'line', 'symbol-spacing': 140, 'icon-image': 'ms-seta',
        'icon-size': ['interpolate', ['linear'], ['zoom'], 16, 0.9, 19, 1.25], 'icon-rotation-alignment': 'map',
        // a seta some onde há nome de rua (não escreve por cima do texto) e não bloqueia outros rótulos
        'icon-rotate': sentido === -1 ? 180 : 0, 'icon-allow-overlap': false, 'icon-ignore-placement': true, 'icon-padding': 1}
    });
    add('sentido', seta('ms-sentido', 1));
    add('sentido', seta('ms-sentido-inv', -1));

    // divisa entre municípios (Cuiabá × Várzea Grande)
    add('base', {id: 'ms-limite', type: 'line', 'source-layer': 'boundary', minzoom: 9,
      filter: ['all', ['==', ['get', 'admin_level'], 8], ['!=', ['get', 'maritime'], 1]],
      paint: {'line-color': p.limite, 'line-dasharray': [3, 2],
        'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.8, 16, 2]}});

    // faixa invisível sobre as ruas com nome: o app lê daqui o nome da rua onde você está
    add('leitura', {id: 'ms-rua-toque', type: 'line', 'source-layer': 'transportation_name', minzoom: 13,
      filter: ['all', ehLinha, ehVia],
      paint: {'line-color': '#000000', 'line-opacity': 0, 'line-width': 18}});

    // rótulos
    add('nomes', {id: 'ms-nome-rio', type: 'symbol', 'source-layer': 'waterway', minzoom: 13,
      filter: ['all', ehLinha, ['has', 'name']],
      layout: {'symbol-placement': 'line', 'symbol-spacing': 400, 'text-field': nome, 'text-font': ['Noto Sans Italic'],
        'text-size': 12, 'text-letter-spacing': 0.08},
      paint: {'text-color': p.rotuloAgua, 'text-halo-color': p.halo, 'text-halo-width': 1.2}});
    add('nomes', {id: 'ms-nome-via-local', type: 'symbol', 'source-layer': 'transportation_name', minzoom: 15,
      filter: ['all', ehLinha, ['match', classe, ['minor', 'service', 'track'], true, false]],
      layout: {'symbol-placement': 'line', 'symbol-spacing': 260, 'text-field': nome, 'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 15, 10.5, 17, 12.5, 19, 14], 'text-max-angle': 30, 'text-padding': 2},
      paint: {'text-color': p.rotuloVia, 'text-halo-color': p.halo, 'text-halo-width': 1.4, 'text-halo-blur': 0.3}});
    add('nomes', {id: 'ms-nome-via', type: 'symbol', 'source-layer': 'transportation_name', minzoom: 12.5,
      filter: ['all', ehLinha, ['match', classe, ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'], true, false]],
      layout: {'symbol-placement': 'line', 'symbol-spacing': 320, 'symbol-sort-key': prioridadeRotulo, 'text-field': nome,
        'text-font': ['Noto Sans Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 12.5, 10.5, 15, 12.5, 18, 15],
        'text-max-angle': 30, 'text-padding': 2},
      paint: {'text-color': p.rotuloViaForte, 'text-halo-color': p.halo, 'text-halo-width': 1.6, 'text-halo-blur': 0.3}});

    // delegacias e hospitais (pontos de apoio do OSM)
    add('apoio', {id: 'ms-apoio', type: 'symbol', 'source-layer': 'poi', minzoom: 13,
      filter: ['all', ehPonto, ['any', ehDelegacia, ehHospital]],
      layout: {'icon-image': ['case', ehDelegacia, 'ms-delegacia', 'ms-hospital'],
        'icon-size': ['interpolate', ['linear'], ['zoom'], 13, 0.72, 16, 1],
        'text-field': ['step', ['zoom'], '', 15.5, nome], 'text-font': ['Noto Sans Regular'], 'text-size': 11.5,
        'text-offset': [0, 1.25], 'text-anchor': 'top', 'text-optional': true, 'text-max-width': 9},
      paint: {'text-color': p.rotuloApoio, 'text-halo-color': p.halo, 'text-halo-width': 1.3}});

    // bairros do OSM (os bairros do protótipo têm rótulo próprio com contagem e saem daqui)
    const filtroBairro = ['all', ['match', classe, ['suburb', 'quarter', 'neighbourhood'], true, false]];
    if(excluir.length) filtroBairro.push(['!', ['in', ['get', 'name'], ['literal', excluir]]]);
    add('bairros', {id: 'ms-bairro-osm', type: 'symbol', 'source-layer': 'place', minzoom: 12,
      filter: filtroBairro,
      layout: {'text-field': nome, 'text-font': ['Noto Sans Bold'], 'text-transform': 'uppercase', 'text-letter-spacing': 0.12,
        'text-size': ['interpolate', ['linear'], ['zoom'], 12, 10, 15, 12.5], 'text-max-width': 8, 'text-padding': 6},
      paint: {'text-color': p.rotuloBairro, 'text-halo-color': p.halo, 'text-halo-width': 1.5,
        'text-opacity': ['interpolate', ['linear'], ['zoom'], 12, 0.75, 16, 0.9]}});

    // cidades
    add('base', {id: 'ms-cidade', type: 'symbol', 'source-layer': 'place', minzoom: 5, maxzoom: 15,
      filter: ['match', classe, ['city', 'town', 'village'], true, false],
      layout: {'text-field': nome, 'text-font': ['Noto Sans Bold'], 'text-max-width': 8,
        'text-size': ['interpolate', ['linear'], ['zoom'], 5, ['match', classe, 'city', 12, 10], 12, ['match', classe, 'city', 19, 14]]},
      paint: {'text-color': p.rotuloCidade, 'text-halo-color': p.halo, 'text-halo-width': 1.8}});
    return L;
  }

  /* ids de cada grupo (para o painel "Camadas do mapa" e para a reserva) */
  const IDS = camadas(PALETAS.light, {}).map(l => ({id: l.id, grupo: l.metadata['ms:grupo']}));
  const GRUPOS = ['nomes', 'sentido', 'bairros', 'apoio', 'predios'];

  /* estado por mapa: reserva ligada? grupos visíveis? último filtro de bairros? */
  const ESTADO = new WeakMap();
  function est(map){
    if(!ESTADO.has(map)) ESTADO.set(map, {reserva: false, grupos: {}, opts: {}});
    return ESTADO.get(map);
  }

  /* ---------- Estilo completo ---------- */
  function estilo(tema, opts){
    opts = opts || {};
    const p = PALETAS[tema] || PALETAS.light;
    const vetorial = opts.vetorial !== false && CFG.estilo !== 'raster' && !!CFG.vectorUrl;
    const sources = {
      osm: {type: 'raster', tiles: [CFG.tileUrl || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'}
    };
    const layers = [
      {id: 'ms-fundo', type: 'background', paint: {'background-color': p.fundo}},
      {id: RASTER, type: 'raster', source: 'osm', layout: {visibility: vetorial ? 'none' : 'visible'}}
    ];
    const s = {version: 8, sources, layers};
    if(vetorial){
      sources[SRC] = {type: 'vector', url: CFG.vectorUrl, attribution: ATRIBUICAO};
      layers.push(...camadas(p, opts));
      s.glyphs = CFG.glyphsUrl;
    }
    return s;
  }

  /* guarda as opções usadas (bairros a excluir) para repetir na troca de tema */
  function lembrar(map, opts){ est(map).opts = opts || {}; }

  /* ---------- Ícones desenhados pelo app (sem sprite externo) ---------- */
  function imagem(w, h, desenhar){
    const r = 2, c = document.createElement('canvas');
    c.width = w * r; c.height = h * r;
    const ctx = c.getContext('2d');
    ctx.scale(r, r);
    desenhar(ctx);
    return ctx.getImageData(0, 0, c.width, c.height);
  }
  function selo(ctx, cor){
    ctx.beginPath(); ctx.arc(13, 13, 11.5, 0, Math.PI * 2);
    ctx.fillStyle = cor; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = '#ffffff'; ctx.stroke();
    ctx.fillStyle = '#ffffff';
  }
  const ESCUDO = 'M13 6.4 18.6 8.5V12.9C18.6 16.3 16.3 18.6 13 19.8 9.7 18.6 7.4 16.3 7.4 12.9V8.5Z';
  const CRUZ = 'M11 7.4h4v4h4v4h-4v4h-4v-4H7v-4h4Z';
  function icones(p){
    return {
      'ms-seta': imagem(18, 10, ctx => {
        ctx.fillStyle = p.seta;
        ctx.beginPath();
        ctx.moveTo(1, 3.7); ctx.lineTo(10, 3.7); ctx.lineTo(10, 1); ctx.lineTo(17, 5);
        ctx.lineTo(10, 9); ctx.lineTo(10, 6.3); ctx.lineTo(1, 6.3); ctx.closePath(); ctx.fill();
      }),
      'ms-delegacia': imagem(26, 26, ctx => { selo(ctx, p.delegacia); ctx.fill(new Path2D(ESCUDO)); }),
      'ms-hospital': imagem(26, 26, ctx => { selo(ctx, p.hospital); ctx.fill(new Path2D(CRUZ)); })
    };
  }
  function desenharIcones(map, tema, atualizar){
    const imgs = icones(PALETAS[tema] || PALETAS.light);
    Object.keys(imgs).forEach(id => {
      try{
        if(map.hasImage(id)){ if(atualizar) map.updateImage(id, imgs[id]); }
        else map.addImage(id, imgs[id], {pixelRatio: 2});
      }catch(e){ console.warn('Ícone do mapa', id, e); }
    });
  }
  /* evento styleimagemissing: o mapa pediu um ícone que ainda não existe */
  function imagemFaltando(map, id, tema){
    if(/^ms-/.test(id)) desenharIcones(map, tema, false);
  }
  /* o mesmo selo em SVG, para o cabeçalho do painel de detalhes */
  function iconeApoioSvg(tipo, tema){
    const p = PALETAS[tema] || PALETAS.light;
    const cor = tipo === 'delegacia' ? p.delegacia : p.hospital;
    return `<svg class="ico" width="44" height="44" viewBox="0 0 26 26" aria-hidden="true">
      <circle cx="13" cy="13" r="11.5" fill="${cor}" stroke="#fff" stroke-width="2"/>
      <path d="${tipo === 'delegacia' ? ESCUDO : CRUZ}" fill="#fff"/></svg>`;
  }

  /* ---------- Tema dia/noite ---------- */
  function aplicarTema(map, tema){
    const p = PALETAS[tema] || PALETAS.light;
    const escuro = tema === 'dark';
    if(map.getLayer(RASTER)){
      map.setPaintProperty(RASTER, 'raster-brightness-max', escuro ? 0.48 : 1);
      map.setPaintProperty(RASTER, 'raster-saturation', escuro ? -0.8 : -0.15);
    }
    if(map.getLayer('ms-fundo')) map.setPaintProperty('ms-fundo', 'background-color', p.fundo);
    if(!map.getSource(SRC)) return;
    camadas(p, est(map).opts).forEach(l => {
      if(!map.getLayer(l.id)) return;
      Object.keys(l.paint || {}).forEach(k => map.setPaintProperty(l.id, k, l.paint[k]));
    });
    desenharIcones(map, tema, true);
  }

  /* ---------- Grupos (painel "Camadas do mapa") ---------- */
  function setGrupo(map, grupo, visivel){
    const st = est(map);
    st.grupos[grupo] = !!visivel;
    if(st.reserva) return;                       // no mapa simples as camadas vetoriais ficam escondidas
    IDS.forEach(l => {
      if(l.grupo === grupo && map.getLayer(l.id)) map.setLayoutProperty(l.id, 'visibility', visivel ? 'visible' : 'none');
    });
  }

  /* ---------- Reserva: imagem raster do OSM ---------- */
  function usarReserva(map){
    const st = est(map);
    if(st.reserva) return;
    st.reserva = true;
    IDS.forEach(l => { if(map.getLayer(l.id)) map.setLayoutProperty(l.id, 'visibility', 'none'); });
    if(map.getLayer(RASTER)) map.setLayoutProperty(RASTER, 'visibility', 'visible');
  }
  const emReserva = map => est(map).reserva || !map.getSource(SRC);
  const ehVetorial = map => !!map.getSource(SRC);

  /* troca para a reserva se a fonte vetorial falhar antes de mostrar o primeiro tile */
  function monitorar(map, aoFalhar, tempoMs){
    if(!map.getSource(SRC)) return;
    let ok = false, erros = 0, feito = false;
    const falhar = motivo => {
      if(ok || feito) return;
      feito = true;
      usarReserva(map);
      if(aoFalhar) aoFalhar(motivo);
    };
    map.on('sourcedata', e => { if(e.sourceId === SRC && e.tile) ok = true; });
    map.on('error', e => {
      if(e.sourceId !== SRC) return;
      erros++;
      if(erros >= 3) falhar('erros');
    });
    setTimeout(() => falhar('tempo'), tempoMs || 12000);
  }

  /* ---------- Nome da rua num ponto (pílula "rua atual") ---------- */
  function distSeg(p, a, b){
    const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
    let t = L ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / L : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }
  function ruaEm(map, lngLat, raio){
    if(emReserva(map) || !map.getLayer('ms-rua-toque')) return null;
    const r = raio || 24;
    const p = map.project(lngLat);
    let feats;
    try{ feats = map.queryRenderedFeatures([[p.x - r, p.y - r], [p.x + r, p.y + r]], {layers: ['ms-rua-toque']}); }
    catch(e){ return null; }
    let melhor = null, dMin = Infinity;
    feats.forEach(f => {
      const pr = f.properties || {};
      const nomeRua = pr['name:pt'] || pr.name;
      if(!nomeRua || !f.geometry) return;
      const g = f.geometry;
      const linhas = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
      linhas.forEach(l => {
        for(let i = 1; i < l.length; i++){
          const d = distSeg(p, map.project(l[i - 1]), map.project(l[i]));
          if(d < dMin){ dMin = d; melhor = {nome: nomeRua, classe: pr.class}; }
        }
      });
    });
    return dMin <= r ? melhor : null;
  }

  /* camadas do app (calor, rota, círculos) entram antes dos rótulos: os nomes ficam por cima */
  function antesDosRotulos(map){
    return map.getLayer('ms-rua-toque') ? 'ms-rua-toque' : undefined;
  }

  window.MapStyle = {
    estilo, lembrar, aplicarTema, setGrupo, usarReserva, emReserva, ehVetorial, monitorar,
    ruaEm, antesDosRotulos, imagemFaltando, iconeApoioSvg, PALETAS, GRUPOS,
    CAMADA_APOIO: 'ms-apoio'
  };
})();
