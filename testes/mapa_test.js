/* Testes do mapa (navegador de verdade, internet simulada).
   Como rodar (dentro de testes/):
     npm install
     npx playwright install chromium
     node mapa_test.js
   - Os tiles vetoriais são SINTÉTICOS (pasta tiles/, gerados por gerar_tiles.py): uma grade de
     ruas inventada em volta do Quilombo, no mesmo formato OpenMapTiles do OpenFreeMap.
   - Nominatim, Photon, Valhalla, OSRM e a API da Polícia Civil são respondidos aqui mesmo
     (nada sai para a internet). As rotas falsas seguem a grade de ruas de teste.
   - Na parte de rotas, as ocorrências são de TESTE (12 em volta de um foco), para o trecho
     perigoso ficar sempre no mesmo lugar; o resto usa os dados fictícios do app.
   - MapLibre e SweetAlert2 vêm do node_modules quando instalados (funciona sem internet);
     as fontes dos rótulos vêm do OpenFreeMap, ou de FONTES_DIR se você apontar uma pasta local.
   Variáveis opcionais: CHROME_PATH (Chrome já instalado), PORT (padrão 8765), FONTES_DIR. */
'use strict';
const { chromium } = require('playwright');
const fs = require('fs');
const http = require('http');
const path = require('path');
const vm = require('vm');

const RAIZ = path.resolve(__dirname, '..', 'MapaSeguro');
const PORT = Number(process.env.PORT || 8765);
const SITE = `http://127.0.0.1:${PORT}/index.html?debug=1`;
const NM = path.join(__dirname, 'node_modules');
const TILES = path.join(__dirname, 'tiles');
const CAPTURAS = path.join(__dirname, 'capturas');
const USUARIO = { latitude: -15.58213, longitude: -56.0941 };   // em cima da "Avenida Teste das Palmeiras"
fs.mkdirSync(CAPTURAS, { recursive: true });

/* ---------- bairros do app (lidos dos mesmos arquivos que o app usa) ---------- */
const LIMITES = (() => { const ctx = { window: {} }; vm.runInNewContext(fs.readFileSync(path.join(RAIZ, 'js', 'bairros-limites.js'), 'utf8'), ctx); return ctx.window.BAIRROS_LIMITES; })();
const BAIRROS = [...fs.readFileSync(path.join(RAIZ, 'js', 'app.js'), 'utf8').matchAll(/\{nome:"([^"]+)", lat:(-?[\d.]+), lng:(-?[\d.]+)\}/g)]
  .map(m => ({ nome: m[1], lat: +m[2], lng: +m[3] }));
function dentroDoAnel(lng, lat, anel) {
  let d = false;
  for (let i = 0, j = anel.length - 1; i < anel.length; j = i++) {
    const [xi, yi] = anel[i], [xj, yj] = anel[j];
    if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) d = !d;
  }
  return d;
}
function dentroDoLimite(nome, lat, lng) {
  const l = LIMITES[nome]; if (!l) return false;
  const g = l.geometria, pols = g.type === 'MultiPolygon' ? g.coordinates : [g.coordinates];
  return pols.some(aneis => aneis.reduce((d, anel) => d !== dentroDoAnel(lng, lat, anel), false));
}
const metros = (a, b) => Math.hypot((a[0] - b[0]) * 107100, (a[1] - b[1]) * 110800);
const GOOGLE_PASCOAL_RAMOS = [-55.9810753, -15.641094];   // só a coordenada do link que o grupo mandou, para conferir
/* o sorteio de antes (mesma semente): quantidade, tipo e dias de cada ocorrência */
function sorteioDeAntes() {
  let a = 20260905;
  const rnd = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const tipos = ['Furto', 'Roubo', 'Agressão', 'Vandalismo', 'Ameaça'], lista = [];
  BAIRROS.forEach(b => {
    const n = 12 + Math.floor(rnd() * 14);
    for (let i = 0; i < n; i++) {
      const dias = Math.floor(rnd() * 365), tipo = tipos[Math.floor(rnd() * 5)];
      const dlat = (rnd() - 0.5) * 0.018, dlng = (rnd() - 0.5) * 0.018;
      lista.push({ bairro: b.nome, dias, tipo, lat: b.lat + dlat, lng: b.lng + dlng });
    }
  });
  return lista;
}

/* ---------- rota de teste ----------
   A = partida (GPS), B = destino ("Supermercado Teste"), C = foco com 12 ocorrências de teste.
   A rota principal falsa passa por C; a alternativa (só de carro) e o desvio passam longe. */
const A = [-56.0800, -15.5635], B = [-56.1100, -15.6050], C = [-56.0950, -15.5900];
function ocorrenciasTeste() {
  const lista = [], tipos = ['Furto', 'Roubo', 'Agressão', 'Vandalismo', 'Ameaça'];
  const hoje = new Date().toISOString().slice(0, 10);
  const add = (id, lng, lat, i) => lista.push({ id, data_hora: hoje, dias_atras: 3 + i, tipo_ocorrencia: tipos[i % 5], bairro: 'Quilombo',
    lat, lng, descricao_resumida: 'Registro de teste.', fonte: 'Teste', data_atualizacao: hoje, status: 'ativo' });
  for (let i = 0; i < 12; i++) {                       // 12 a até ~140 m do foco
    const ang = i / 12 * Math.PI * 2, r = 40 + (i % 4) * 30;
    add('T' + i, C[0] + Math.cos(ang) * r / 107100, C[1] + Math.sin(ang) * r / 110800, i);
  }
  [[-56.066, -15.572], [-56.117, -15.558], [-56.064, -15.609], [-56.118, -15.575], [-56.072, -15.556], [-56.1, -15.609]]
    .forEach((p, i) => add('E' + i, p[0], p[1], i));   // espalhadas, longe das rotas
  return lista;
}
function codificar6(pts) {
  let out = '', plat = 0, plng = 0;
  const enc = v => { v = v < 0 ? ~(v << 1) : v << 1; let s = ''; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
  for (const [lng, lat] of pts) { const la = Math.round(lat * 1e6), ln = Math.round(lng * 1e6); out += enc(la - plat) + enc(ln - plng); plat = la; plng = ln; }
  return out;
}
const rumo = (a, b) => (Math.atan2((b[0] - a[0]) * 107100, (b[1] - a[1]) * 110800) * 180 / Math.PI + 360) % 360;
function viagem(pts, ruas, costing) {
  const vel = costing === 'pedestrian' ? 1.4 : costing === 'bicycle' ? 4.5 : 9;
  const ms = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const len = metros(pts[i], pts[i + 1]);
    total += len;
    let tipo = 1, texto = `Siga pela ${ruas[i]}.`;
    if (i > 0) {
      const cruz = (pts[i][0] - pts[i - 1][0]) * (pts[i + 1][1] - pts[i][1]) - (pts[i][1] - pts[i - 1][1]) * (pts[i + 1][0] - pts[i][0]);
      tipo = cruz > 0 ? 15 : 10;
      texto = `Vire à ${cruz > 0 ? 'esquerda' : 'direita'} na ${ruas[i]}.`;
    }
    ms.push({ type: tipo, instruction: texto, verbal_pre_transition_instruction: texto, verbal_transition_alert_instruction: texto,
      street_names: [ruas[i]], begin_shape_index: i, end_shape_index: i + 1, length: len / 1000, time: len / vel, bearing_after: Math.round(rumo(pts[i], pts[i + 1])) });
  }
  ms.push({ type: 4, instruction: 'Você chegou ao destino.', verbal_pre_transition_instruction: 'Você chegou ao destino.', street_names: [],
    begin_shape_index: pts.length - 1, end_shape_index: pts.length - 1, length: 0, time: 0 });
  return { status: 0, status_message: 'Found route between points', units: 'kilometers', language: 'pt-BR',
    summary: { length: total / 1000, time: total / vel }, legs: [{ shape: codificar6(pts), maneuvers: ms, summary: { length: total / 1000, time: total / vel } }] };
}
function rotaFalsa(req) {
  const a = [req.locations[0].lon, req.locations[0].lat], b = [req.locations[1].lon, req.locations[1].lat];
  if (req.exclude_polygons && req.exclude_polygons.length) {
    const norte = Math.max(...req.exclude_polygons.flat().map(p => p[1])) + 0.0025;
    return { trip: viagem([a, [a[0], norte], [b[0], norte], b], ['Rua Teste Norte', 'Avenida Teste do Desvio', 'Rua Teste Oeste'], req.costing) };
  }
  const principal = viagem([a, [a[0], C[1]], [b[0], C[1]], b], ['Rua Teste Norte', 'Avenida Teste do Foco', 'Rua Teste Oeste'], req.costing);
  const alternativa = viagem([a, [a[0], b[1]], b], ['Rua Teste Leste', 'Avenida Teste Sul'], req.costing);
  return req.alternates && req.costing === 'auto' ? { trip: principal, alternates: [{ trip: alternativa }] } : { trip: principal };
}
function osrmFalso(url) {
  const m = url.match(/driving\/([-\d.]+),([-\d.]+);([-\d.]+),([-\d.]+)/);
  const a = [+m[1], +m[2]], b = [+m[3], +m[4]];
  const pts = [a, [a[0], b[1]], b], d1 = metros(pts[0], pts[1]), d2 = metros(pts[1], pts[2]);
  return { code: 'Ok', routes: [{ geometry: { type: 'LineString', coordinates: pts }, distance: d1 + d2, duration: (d1 + d2) / 9, legs: [{ steps: [
    { maneuver: { type: 'depart', location: pts[0], bearing_after: 180 }, name: 'Rua Teste Leste', distance: d1, duration: d1 / 9 },
    { maneuver: { type: 'turn', modifier: 'right', location: pts[1], bearing_after: 270 }, name: 'Avenida Teste Sul', distance: d2, duration: d2 / 9 },
    { maneuver: { type: 'arrive', location: pts[2] }, name: '', distance: 0, duration: 0 }] }] }] };
}

/* ---------- servidor estático do site ---------- */
const TIPOS = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const servidor = http.createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
  const arq = path.join(RAIZ, rel);
  if (!arq.startsWith(RAIZ) || !fs.existsSync(arq) || fs.statSync(arq).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TIPOS[path.extname(arq)] || 'application/octet-stream' });
  fs.createReadStream(arq).pipe(res);
});

/* ---------- internet simulada ---------- */
const local = arq => fs.existsSync(arq) ? arq : null;
/* imagem cinza de 256×256 no lugar dos tiles raster do OSM (PNG montado aqui, sem arquivo) */
function png(w, h, rgb) {
  const zlib = require('zlib');
  const tabela = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = b => { let c = 0xffffffff; for (const x of b) c = tabela[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const bloco = (tipo, dados) => {
    const tam = Buffer.alloc(4); tam.writeUInt32BE(dados.length);
    const td = Buffer.concat([Buffer.from(tipo), dados]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([tam, td, c]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const linha = Buffer.alloc(1 + w * 3);
  for (let i = 0; i < w; i++) { linha[1 + i * 3] = rgb[0]; linha[2 + i * 3] = rgb[1]; linha[3 + i * 3] = rgb[2]; }
  const bruto = Buffer.concat(Array(h).fill(linha));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), bloco('IHDR', ihdr), bloco('IDAT', zlib.deflateSync(bruto)), bloco('IEND', Buffer.alloc(0))]);
}
const PNG_RESERVA = png(256, 256, [214, 210, 200]);
const pedidos = { nominatim: [], photon: [], valhalla: [], osrm: [] };

async function rotas(ctx, opts = {}) {
  await ctx.route('https://cdn.jsdelivr.net/**', r => {
    const u = r.request().url();
    const pares = [
      ['maplibre-gl@5.6.2/dist/maplibre-gl.js', NM + '/maplibre-gl/dist/maplibre-gl.js', 'application/javascript'],
      ['maplibre-gl@5.6.2/dist/maplibre-gl.css', NM + '/maplibre-gl/dist/maplibre-gl.css', 'text/css'],
      ['sweetalert2.min.js', NM + '/sweetalert2/dist/sweetalert2.min.js', 'application/javascript'],
      ['sweetalert2.min.css', NM + '/sweetalert2/dist/sweetalert2.min.css', 'text/css']
    ];
    for (const [trecho, arq, tipo] of pares) if (u.includes(trecho) && local(arq)) return r.fulfill({ path: arq, contentType: tipo });
    if (u.includes('deck.gl')) return r.fulfill({ body: '/* trajetos fora do teste */', contentType: 'application/javascript' });
    return r.continue();
  });
  await ctx.route('https://tiles.openfreemap.org/**', r => {
    const u = decodeURIComponent(r.request().url());
    if (u.endsWith('/planet')) {
      if (opts.vetorFalha) return r.fulfill({ status: 503, body: 'fora do ar (simulado)' });
      return r.fulfill({ contentType: 'application/json', body: JSON.stringify({
        tilejson: '3.0.0', tiles: [`http://127.0.0.1:${PORT}/__tiles/{z}/{x}/{y}.pbf`], minzoom: 0, maxzoom: 14 }) });
    }
    const m = u.match(/fonts\/([^/]+)\/(\d+-\d+)\.pbf/);
    if (m && process.env.FONTES_DIR) {
      const pilha = m[1].split(',')[0].replace('Noto Sans Bold', 'Noto Sans Medium');
      const arq = path.join(process.env.FONTES_DIR, pilha, m[2] + '.pbf');
      return local(arq) ? r.fulfill({ path: arq, contentType: 'application/x-protobuf' }) : r.fulfill({ body: Buffer.alloc(0) });
    }
    return r.continue();
  });
  await ctx.route(`http://127.0.0.1:${PORT}/__tiles/**`, r => {
    const m = r.request().url().match(/__tiles\/(\d+)\/(\d+)\/(\d+)\.pbf/);
    const arq = m && local(path.join(TILES, m[1], m[2], m[3] + '.pbf'));
    return arq ? r.fulfill({ path: arq, contentType: 'application/x-protobuf' }) : r.fulfill({ body: Buffer.alloc(0), contentType: 'application/x-protobuf' });
  });
  await ctx.route('https://tile.openstreetmap.org/**', r => r.fulfill({ body: PNG_RESERVA, contentType: 'image/png' }));
  await ctx.route('https://nominatim.openstreetmap.org/**', r => {
    pedidos.nominatim.push(r.request().url());
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify([{ lat: '-15.5900', lon: '-56.0880', name: 'Rua Teste', display_name: 'Rua Teste, 100, Quilombo, Cuiabá', category: 'highway', type: 'residential', address: { road: 'Rua Teste', suburb: 'Quilombo', city: 'Cuiabá' } }]) });
  });
  await ctx.route('https://photon.komoot.io/**', r => {
    const u = r.request().url();
    pedidos.photon.push(u);
    const q = new URL(u).searchParams.get('q') || '';
    const f = (nome, p, k, v, rua) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: p },
      properties: { name: nome, osm_key: k, osm_value: v, street: rua, district: 'Quilombo', city: 'Cuiabá' } });
    const feats = /super/i.test(q) ? [f('Supermercado Teste', B, 'shop', 'supermarket', 'Rua Teste Oeste'), f('Supermercado Teste Dois', [-56.07, -15.6], 'shop', 'supermarket', 'Rua Teste Leste')] : [];
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ type: 'FeatureCollection', features: feats }) });
  });
  await ctx.route('https://valhalla1.openstreetmap.de/**', r => {
    const req = JSON.parse(new URL(r.request().url()).searchParams.get('json'));
    pedidos.valhalla.push(req);
    if (opts.valhallaFora) return r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"fora do ar (simulado)"}' });
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify(rotaFalsa(req)) });
  });
  await ctx.route('https://routing.openstreetmap.de/**', r => {
    pedidos.osrm.push(r.request().url());
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify(osrmFalso(r.request().url())) });
  });
  await ctx.route('https://abitus-api.pjc.mt.gov.br/**', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ content: [], last: true, totalPages: 1 }) }));
}

/* ---------- ajudantes ---------- */
let falhas = 0, total = 0;
function ok(cond, rotulo, detalhe) {
  total++;
  if (!cond) falhas++;
  console.log((cond ? '  ✓ ' : '  ✗ ') + rotulo + (cond || detalhe === undefined ? '' : '  → ' + JSON.stringify(detalhe)));
}
const errosPagina = [];
function vigiar(page, nome) {
  page.on('pageerror', e => errosPagina.push(`[${nome}] ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && !/503|Failed to load resource/.test(m.text())) errosPagina.push(`[${nome}] ${m.text()}`); });
}
const pronto = page => page.waitForFunction(() => window.__mapa && window.__mapa.isStyleLoaded(), null, { timeout: 30000 });
const ocioso = page => page.evaluate(() => new Promise(res => {
  const m = window.__mapa;
  if (m.loaded() && !m.isMoving()) return setTimeout(res, 250);
  m.once('idle', () => setTimeout(res, 250));
  setTimeout(res, 8000);
}));
const voar = (page, lng, lat, z) => page.evaluate(([lng, lat, z]) => window.__mapa.jumpTo({ center: [lng, lat], zoom: z, bearing: 0 }), [lng, lat, z]);
const camada = (page, id) => page.evaluate(id => window.__mapa.getLayoutProperty(id, 'visibility') || 'visible', id);
const desenhados = (page, ids) => page.evaluate(ids => window.__mapa.queryRenderedFeatures({ layers: ids }).map(f => f.properties.name || ''), ids);
/* rótulos de bairro visíveis: [nome, esquerda, topo, direita, base] */
const rotulosVisiveis = page => page.evaluate(() => [...document.querySelectorAll('.bairro-marker:not(.bl-oculto) .bairro-label')]
  .map(e => { const r = e.getBoundingClientRect(); return [e.querySelector('.bl-nome').textContent, r.left, r.top, r.right, r.bottom]; })
  .filter(([, l, t, r, b]) => r > 0 && b > 0 && l < innerWidth && t < innerHeight));
const atropelos = rs => { const n = []; rs.forEach((a, i) => rs.slice(i + 1).forEach(b => { if (a[1] < b[3] - 1 && a[3] > b[1] + 1 && a[2] < b[4] - 1 && a[4] > b[2] + 1) n.push(a[0] + ' × ' + b[0]); })); return n; };
async function buscar(page, texto) {
  await page.fill('#searchInput', texto); await page.keyboard.press('Enter');
  await page.waitForTimeout(1200); await ocioso(page);
}
const itensRota = page => page.$$eval('.rota-item', els => els.map(e => ({ sel: e.getAttribute('aria-pressed') === 'true', txt: e.textContent.replace(/\s+/g, ' ').trim() })));
async function escolherDestino(page, texto) {
  await page.fill('#rotaDestino', texto);
  await page.waitForSelector('#rotaSugestoes.show .suggest-item[data-i]', { timeout: 8000 });
  await page.click('#rotaSugestoes .suggest-item[data-i="0"]');
}

(async () => {
  await new Promise(r => servidor.listen(PORT, '127.0.0.1', r));
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  try {
    /* ===== computador: mapa e bairros ===== */
    console.log('Computador (1440×900)');
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, geolocation: USUARIO, permissions: ['geolocation'], locale: 'pt-BR' });
    await rotas(ctx);
    const page = await ctx.newPage();
    vigiar(page, 'computador');
    await page.goto(SITE);
    await pronto(page);
    await page.waitForTimeout(1200);
    ok(await camada(page, 'osm-base') === 'none', 'mapa vetorial ativo (raster de reserva escondido)');
    const ordem = await page.evaluate(() => { const ids = window.__mapa.getStyle().layers.map(l => l.id); return ['ms-via', 'bairro-mascara', 'occ-heat', 'ms-rua-toque'].map(id => ids.indexOf(id)); });
    ok(ordem.every((v, i) => v >= 0 && (i === 0 || v > ordem[i - 1])), 'ordem: vias < destaque < calor < nomes das ruas', ordem);
    await page.screenshot({ path: CAPTURAS + '/01-cidade.png' });

    // --- os 11 bairros de antes, no lugar certo, com as mesmas ocorrências ---
    ok(BAIRROS.length === 11 && await page.evaluate(() => document.querySelectorAll('.bairro-marker').length) === 11, 'os 11 bairros de antes no mapa', BAIRROS.map(b => b.nome));
    const pr = BAIRROS.find(b => b.nome === 'Pascoal Ramos');
    ok(dentroDoLimite('Pascoal Ramos', pr.lat, pr.lng) && metros([pr.lng, pr.lat], GOOGLE_PASCOAL_RAMOS) < 600,
      'Pascoal Ramos no lugar certo (dentro do limite do IBGE, perto do ponto do link)', Math.round(metros([pr.lng, pr.lat], GOOGLE_PASCOAL_RAMOS)));
    ok(BAIRROS.filter(b => LIMITES[b.nome]).every(b => dentroDoLimite(b.nome, b.lat, b.lng)), 'cada rótulo fica dentro do limite do próprio bairro');
    const occ = await page.evaluate(() => JSON.parse(localStorage.getItem('occurrences_v5') || '[]'));
    const antes = sorteioDeAntes();
    const iguais = occ.length === antes.length && occ.every((o, i) => o.bairro === antes[i].bairro && o.tipo_ocorrencia === antes[i].tipo &&
      o.dias_atras === antes[i].dias && Math.abs(o.lat - antes[i].lat) < 1e-9 && Math.abs(o.lng - antes[i].lng) < 1e-9);
    ok(iguais, 'mesmas ocorrências de antes (quantidade, tipos e datas), em volta da posição certa', { app: occ.length, antes: antes.length });
    ok(await page.evaluate(() => ['occurrences_v3', 'occurrences_v4'].every(k => localStorage.getItem(k) === null)), 'dados antigos apagados do navegador');
    const cidade = await rotulosVisiveis(page);
    ok(cidade.length >= 5 && atropelos(cidade).length === 0, 'vista da cidade: rótulos sem atropelo', { visiveis: cidade.length, atropelos: atropelos(cidade) });

    await voar(page, -56.0900, -15.5800, 14.3); await ocioso(page);
    const bairrosOsm = await desenhados(page, ['ms-bairro-osm']);
    ok(bairrosOsm.includes('Duque de Caxias'), 'bairros do OSM aparecem', bairrosOsm);
    ok(!bairrosOsm.includes('Quilombo'), 'bairro do protótipo não se repete no rótulo do OSM', bairrosOsm);
    const classe = await page.evaluate(() => [...document.querySelectorAll('.bairro-label')].find(e => /quilombo/i.test(e.textContent))?.className || '');
    ok(/nivel-[1-4]/.test(classe), 'rótulo do bairro tem selo de intensidade', classe);

    await voar(page, -56.0915, -15.5835, 16.6); await ocioso(page);
    ok((await desenhados(page, ['ms-apoio'])).includes('Delegacia Teste do Quilombo'), 'delegacia (ponto de apoio) aparece');
    ok(!(await desenhados(page, ['ms-apoio'])).some(n => /Café/.test(n)), 'outros pontos (café) não aparecem como apoio');
    ok((await desenhados(page, ['ms-sentido', 'ms-sentido-inv'])).length > 0, 'setas de mão única no zoom de rua');
    await page.screenshot({ path: CAPTURAS + '/02-rua.png' });
    const pDel = await page.evaluate(() => window.__mapa.project([-56.0905, -15.5835]));
    await page.mouse.click(pDel.x, pDel.y); await page.waitForTimeout(600);
    ok(await page.textContent('#detailContent h3') === 'Delegacia Teste do Quilombo', 'tocar na delegacia abre o painel de apoio');
    await page.click('#detailClose');

    await page.click('#btnTheme'); await page.waitForTimeout(600);
    ok(await page.evaluate(() => window.__mapa.getPaintProperty('ms-fundo', 'background-color')) === '#161e2a', 'tema escuro troca a paleta do mapa');
    await ocioso(page); await page.screenshot({ path: CAPTURAS + '/03-noite.png' });
    await page.click('#btnTheme'); await page.waitForTimeout(400);

    await voar(page, -56.0979, -15.601, 12.5); await ocioso(page);
    await buscar(page, 'Quilombo');
    const contorno = await page.evaluate(() => window.__mapa.getSource('bairro-contorno')._data.features[0]?.geometry.coordinates || []);
    const lq = LIMITES.Quilombo.geometria, aneisQ = lq.type === 'Polygon' ? [lq.coordinates[0]] : lq.coordinates.map(p => p[0]);
    ok(JSON.stringify(contorno) === JSON.stringify(aneisQ), 'buscar bairro: limite oficial do IBGE destacado');
    ok(/IBGE/.test(await page.textContent('#limiteNota')), 'painel diz de onde vem o limite');
    await page.screenshot({ path: CAPTURAS + '/04-bairro-destacado.png' });
    await page.click('#btnBairroChipClear'); await page.click('#detailClose').catch(() => {}); await page.waitForTimeout(400);
    ok(await page.evaluate(() => window.__mapa.getSource('bairro-mascara')._data.features.length) === 0, 'limpar o filtro tira o destaque');
    await buscar(page, 'verdao');
    ok(await page.textContent('#bairroChipNome') === 'Verdão' && /aproximada/.test(await page.textContent('#limiteNota')), 'Verdão (sem bairro no IBGE): área aproximada');
    await page.click('#btnBairroChipClear');
    await buscar(page, 'morada da serra');
    ok(await page.textContent('#bairroChipNome') === 'CPA' && /Morada da Serra/.test(await page.textContent('#limiteNota')), 'CPA usa o limite oficial do Morada da Serra');
    await page.click('#btnBairroChipClear'); await page.click('#detailClose').catch(() => {}); await page.waitForTimeout(300);

    const antesDaLocalizacao = pedidos.nominatim.length;
    await page.click('#btnGeo');
    await page.waitForTimeout(3500); await ocioso(page); await page.waitForTimeout(600);
    ok(await page.textContent('#geoStreet') === 'Avenida Teste das Palmeiras', 'localização: nome da rua atual na barra');
    ok(/bairro: Quilombo/.test(await page.textContent('#geoStatus')), 'localização: bairro pelo limite do IBGE', await page.textContent('#geoStatus'));
    ok(pedidos.nominatim.length === antesDaLocalizacao, 'RN-G2: a localização não dispara consulta ao Nominatim');
    await page.screenshot({ path: CAPTURAS + '/05-rua-atual.png' });
    ok(await page.evaluate(() => document.getElementById('btnCompass').hidden), 'bússola escondida com o norte para cima');
    await page.evaluate(() => window.__mapa.setBearing(35)); await page.waitForTimeout(300);
    await page.click('#btnCompass'); await page.waitForTimeout(800);
    ok(await page.evaluate(() => Math.abs(window.__mapa.getBearing()) < 0.5), 'bússola volta o norte');
    await page.click('#geoBarOff');

    await page.evaluate(() => document.getElementById('secCamadas').scrollIntoView());
    await page.click('#layerList input[data-camada="nomes"]', { force: true });
    await page.click('#layerList input[data-camada="calor"]', { force: true });
    await page.waitForTimeout(300);
    ok(await camada(page, 'ms-nome-via') === 'none' && await camada(page, 'occ-heat') === 'none', 'camadas: desligar nomes e calor');
    await page.reload(); await pronto(page); await page.waitForTimeout(800);
    ok(await camada(page, 'ms-nome-via') === 'none', 'camadas: escolha continua depois de recarregar');
    await page.evaluate(() => localStorage.removeItem('mapa_camadas_v1'));
    await ctx.close();

    /* ===== rotas: destino, modos, rota perigosa, rota mais segura e navegação ===== */
    console.log('Rotas (1440×900)');
    const rc = await browser.newContext({ viewport: { width: 1440, height: 900 }, geolocation: { latitude: A[1], longitude: A[0] }, permissions: ['geolocation'], locale: 'pt-BR' });
    await rc.addInitScript(dados => { if (!sessionStorage.getItem('teste')) { localStorage.setItem('occurrences_v5', dados); sessionStorage.setItem('teste', '1'); } }, JSON.stringify(ocorrenciasTeste()));
    await rotas(rc);
    const rp = await rc.newPage();
    vigiar(rp, 'rotas');
    await rp.goto(SITE); await pronto(rp); await rp.waitForTimeout(1200);
    await rp.click('#btnRotasTopo');
    ok(await rp.isVisible('#rotaPanel') && !(await rp.isVisible('#sidebar .search')), 'botão de rotas abre o painel (no lugar do painel da esquerda)');
    ok(await rp.evaluate(() => document.querySelectorAll('.rota-modo').length) === 6 &&
      await rp.getAttribute('.rota-modo[data-modo="melhor"]', 'aria-checked') === 'true', 'seis modos (Melhor, Carro, Moto, Ônibus, A pé, Bicicleta), "Melhor" escolhido');
    ok(await rp.inputValue('#rotaOrigem') === 'Sua localização', 'partida padrão: a localização do usuário');
    ok(/500 m/.test(await rp.textContent('#rotaAlertaResumo')) && /7 ou mais/.test(await rp.textContent('#rotaAlertaResumo')), 'alerta padrão: 500 m e 7 ocorrências');
    await escolherDestino(rp, 'super');
    ok(pedidos.photon.length > 0 && /bbox=-56\.3/.test(decodeURIComponent(pedidos.photon[pedidos.photon.length - 1])), 'sugestões enquanto digita (Photon), só em Cuiabá e Várzea Grande');
    await rp.waitForSelector('.rota-item', { timeout: 20000 });
    const r0 = pedidos.valhalla[0];
    ok(r0 && r0.costing === 'auto' && r0.directions_options.language === 'pt-BR' && r0.alternates === 2, 'rota de carro com alternativas e instruções em português', r0);
    ok(r0 && Math.abs(r0.locations[0].lat - A[1]) < 1e-4 && Math.abs(r0.locations[0].lon - A[0]) < 1e-4, 'a rota parte da geolocalização do usuário');
    ok(r0 && Math.abs(r0.locations[1].lat - B[1]) < 1e-4 && Math.abs(r0.locations[1].lon - B[0]) < 1e-4, 'e vai até o comércio escolhido');
    let itens = await itensRota(rp);
    ok(itens.length === 2 && /Sem trechos com 7\+/.test((itens.find(i => i.sel) || {}).txt), '"Melhor": entre as opções, escolhe a sem trecho perigoso', itens);
    ok(itens.some(i => /1 trecho perigoso · até 12 ocorrências/.test(i.txt)), 'a outra opção aparece como perigosa', itens);
    ok(/min/.test(await rp.textContent('[data-tempo="melhor"]')), 'o tempo aparece no modo escolhido');
    ok(await rp.evaluate(() => window.__mapa.getSource('rota-alt')._data.features.length) === 1, 'alternativa desenhada em cinza');
    await ocioso(rp); await rp.screenshot({ path: CAPTURAS + '/06-rota-melhor.png' });

    const n0 = pedidos.valhalla.length;
    await rp.click('.rota-modo[data-modo="a_pe"]');
    await rp.waitForSelector('.swal2-popup', { timeout: 20000 });
    ok(pedidos.valhalla[n0] && pedidos.valhalla[n0].costing === 'pedestrian', 'modo "A pé" pede rota a pé');
    const alerta = (await rp.textContent('.swal2-popup')).replace(/\s+/g, ' ');
    ok(/Rota perigosa/.test(alerta) && /500 m/.test(alerta) && /12 ocorrências/.test(alerta), 'alerta: rota perigosa (raio, mínimo e o pior trecho)', alerta);
    ok(/Avenida Teste do Foco/.test(alerta) && /Quilombo/.test(alerta), 'o alerta diz a rua e o bairro do trecho');
    ok(/rota mais segura/i.test(await rp.textContent('.swal2-confirm')), 'pergunta se quer traçar uma rota mais segura');
    await rp.screenshot({ path: CAPTURAS + '/07-alerta-rota-perigosa.png' });
    await rp.click('.swal2-confirm');
    await rp.waitForFunction(() => window.__rotas.estado.zonas.length > 0, null, { timeout: 20000 });
    const rs = pedidos.valhalla[pedidos.valhalla.length - 1];
    ok(Array.isArray(rs.exclude_polygons) && rs.exclude_polygons.length === 1 && rs.costing === 'pedestrian', 'rota mais segura: pede um caminho que evita a área perigosa');
    const anel = rs.exclude_polygons[0];
    ok(dentroDoAnel(C[0], C[1], anel) && !dentroDoAnel(A[0], A[1], anel) && !dentroDoAnel(B[0], B[1], anel), 'a área evitada cobre o foco, não a partida nem o destino');
    await rp.waitForTimeout(400);
    itens = await itensRota(rp);
    const segura = itens.find(i => i.sel);
    ok(segura && /Mais segura/.test(segura.txt) && /Sem trechos com 7\+/.test(segura.txt), 'a rota nova é a escolhida e não tem trecho perigoso', itens);
    ok(await rp.evaluate(() => window.__mapa.getSource('rota-zonas')._data.features.length) === 1, 'a área evitada aparece no mapa');
    await ocioso(rp); await rp.screenshot({ path: CAPTURAS + '/08-rota-mais-segura.png' });

    await rp.click('#btnRotaAjustar');
    await rp.fill('#rotaMinimo', '13'); await rp.dispatchEvent('#rotaMinimo', 'change'); await rp.waitForTimeout(300);
    itens = await itensRota(rp);
    ok(itens.every(i => /Sem trechos com 13\+/.test(i.txt)), 'mínimo ajustável: com 13, nenhuma opção é perigosa', itens);
    await rp.evaluate(() => { const r = document.getElementById('rotaRaio'); r.value = '100'; r.dispatchEvent(new Event('input')); r.dispatchEvent(new Event('change')); });
    ok(/100 m/.test(await rp.textContent('#rotaAlertaResumo')), 'raio ajustável');
    ok(await rp.evaluate(() => JSON.parse(localStorage.getItem('rota_ajustes_v1')).minimo) === 13, 'os ajustes ficam salvos no aparelho');
    await rp.click('#btnRotaPadrao'); await rp.waitForTimeout(200);
    ok(/500 m/.test(await rp.textContent('#rotaAlertaResumo')) && /7 ou mais/.test(await rp.textContent('#rotaAlertaResumo')), 'voltar ao padrão');

    // navegação simulada pela rota perigosa: mapa inclinado, instrução, aviso à frente, chegada
    itens = await itensRota(rp);
    await rp.click(`.rota-item[data-i="${itens.findIndex(i => /trecho perigoso/.test(i.txt))}"]`);
    await rp.evaluate(() => { window.__rotas.fatorSimulacao = 150; });   // a pé, 150× mais rápido (só no teste)
    await rp.click('#btnRotaSimular');
    await rp.waitForFunction(() => document.body.classList.contains('navegando'), null, { timeout: 5000 });
    await rp.waitForTimeout(2600);
    const cam = await rp.evaluate(() => ({ pitch: window.__mapa.getPitch(), bearing: window.__mapa.getBearing() }));
    ok(cam.pitch > 40, 'navegação: mapa inclinado (3D)', cam);
    ok(Math.abs(((cam.bearing + 360) % 360) - 180) < 25, 'direção para cima (a rota começa indo para o sul)', cam);
    ok(await rp.isVisible('#navBase') && await rp.isVisible('#navTopo') && !(await rp.isVisible('#sidebar')) && !(await rp.isVisible('.legend-card')) && !(await rp.isVisible('.bairro-marker')), 'só a interface de navegação fica na tela');
    ok(/Siga pela Rua Teste Norte|Vire à/.test(await rp.textContent('#navTexto')), 'instrução no topo', await rp.textContent('#navTexto'));
    ok(+(await rp.textContent('#navVel b')) > 0 && /:/.test(await rp.textContent('#navChegada')), 'velocímetro e horário de chegada');
    ok(await rp.evaluate(() => { const m = document.querySelector('.nav-seta-usuario'); return !!m && m.closest('.maplibregl-marker') !== null; }), 'seta do usuário no mapa');
    await rp.waitForSelector('#navPerigo:not([hidden])', { timeout: 30000 });
    ok(/12 ocorrências/.test(await rp.textContent('#navPerigo')), 'aviso de trecho perigoso à frente', await rp.textContent('#navPerigo'));
    await rp.screenshot({ path: CAPTURAS + '/09-navegacao-3d.png' });
    await rp.evaluate(() => { window.__rotas.fatorSimulacao = 8; });     // devagar, para conferir as vistas antes de chegar
    await rp.click('#navVista'); await rp.waitForTimeout(2000);
    ok(await rp.textContent('#navVista') === '2D' && await rp.evaluate(() => window.__mapa.getPitch()) < 2, 'vista 2D (plana, direção para cima)');
    await rp.click('#navVista'); await rp.waitForTimeout(2000);
    const vistaN = await rp.evaluate(() => ({ rotulo: document.getElementById('navVista').textContent, bearing: window.__mapa.getBearing(), chegou: window.__rotas.nav && window.__rotas.nav.chegou, seguindo: window.__rotas.nav && window.__rotas.nav.seguindo }));
    ok(vistaN.rotulo === 'N' && Math.abs(vistaN.bearing) < 2, 'vista com o norte para cima', vistaN);
    await rp.click('#navVista');
    await rp.evaluate(() => { window.__rotas.fatorSimulacao = 150; });
    await rp.waitForFunction(() => /Chegou/.test(document.getElementById('navDist').textContent), null, { timeout: 60000 });
    ok(true, 'chegada ao destino');
    await rp.waitForFunction(() => !document.body.classList.contains('navegando'), null, { timeout: 9000 });
    await rp.waitForTimeout(800);
    ok(await rp.evaluate(() => window.__mapa.getPitch() < 1 && window.__mapa.getMaxPitch() === 0), 'fim da navegação: mapa volta a ficar plano');
    ok(/chegou/i.test(await rp.textContent('#rotaStatus')) && await rp.isVisible('#rotaPanel'), 'volta para o painel de rotas');

    // navegação de verdade (GPS): sair da rota recalcula a partir da posição atual
    itens = await itensRota(rp);
    await rp.click(`.rota-item[data-i="${itens.findIndex(i => /Sem trechos/.test(i.txt))}"]`);
    await rp.click('#btnRotaIniciar');
    await rp.waitForFunction(() => document.body.classList.contains('navegando'), null, { timeout: 5000 });
    await rp.waitForTimeout(1500);
    const nAntes = pedidos.valhalla.length;
    await rc.setGeolocation({ latitude: -15.5700, longitude: -56.0650 }); await rp.waitForTimeout(2500);
    await rc.setGeolocation({ latitude: -15.5702, longitude: -56.0652 }); await rp.waitForTimeout(2500);
    await rc.setGeolocation({ latitude: -15.5704, longitude: -56.0654 }); await rp.waitForTimeout(4000);
    const recalc = pedidos.valhalla.slice(nAntes).find(q => Math.abs(q.locations[0].lat + 15.570) < 0.001);
    ok(!!recalc, 'saiu da rota: recalcula a partir da posição atual (GPS)', pedidos.valhalla.slice(nAntes).map(q => q.locations[0]));
    ok(recalc && Array.isArray(recalc.exclude_polygons) && recalc.exclude_polygons.length === 1, 'o recálculo continua evitando a área perigosa');
    await rp.click('#navEncerrar'); await rp.waitForTimeout(700);
    ok(!(await rp.evaluate(() => document.body.classList.contains('navegando'))), 'encerrar a navegação');

    const nOnibus = pedidos.valhalla.length;
    await rp.click('.rota-modo[data-modo="onibus"]'); await rp.waitForTimeout(500);
    const link = await rp.getAttribute('#rotaOnibusLink', 'href');
    ok(await rp.isVisible('#rotaOnibus') && /travelmode=transit/.test(link) && /destination=-15\.605/.test(link) && !/origin=/.test(link),
      'ônibus: explica e abre o Google Maps só com o destino', link);
    ok(pedidos.valhalla.length === nOnibus, 'ônibus não pede rota ao serviço');
    await rp.click('#rotaFechar'); await rp.waitForTimeout(400);
    ok(!(await rp.isVisible('#rotaPanel')) && await rp.isVisible('#sidebar .search') &&
      await rp.evaluate(() => window.__mapa.getSource('rota-principal')._data.features.length === 0), 'fechar o painel tira a rota do mapa');
    await rc.close();

    /* ===== celular ===== */
    console.log('Celular (390×844)');
    const mob = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, geolocation: { latitude: A[1], longitude: A[0] }, permissions: ['geolocation'], locale: 'pt-BR' });
    await rotas(mob, { valhallaFora: true });
    const mp = await mob.newPage();
    vigiar(mp, 'celular');
    await mp.goto(SITE); await pronto(mp); await mp.waitForTimeout(1200);
    await voar(mp, -56.0925, -15.5826, 14.6); await ocioso(mp);
    await mp.screenshot({ path: CAPTURAS + '/10-celular.png' });
    await mp.click('#chipRotas');
    ok(await mp.isVisible('#rotaTopo') && await mp.isVisible('#rotaCorpo'), 'celular: chip "Rotas" abre os campos no topo e a lista embaixo');
    await escolherDestino(mp, 'super');
    await mp.waitForSelector('.rota-item', { timeout: 20000 });
    ok(pedidos.osrm.some(u => /routed-car\/route\/v1\/driving\/-56\.08/.test(u)), 'sem Valhalla, a rota vem da reserva (OSRM)');
    ok(/OSRM/.test(await mp.textContent('#rotaFonte')), 'o painel diz de onde veio a rota');
    await ocioso(mp); await mp.screenshot({ path: CAPTURAS + '/11-celular-rota.png' });
    await mp.evaluate(() => { window.__rotas.fatorSimulacao = 4; });
    await mp.click('#btnRotaSimular');
    await mp.waitForTimeout(3000); await ocioso(mp);
    ok(await mp.isVisible('#navBase') && await mp.isVisible('#navTopo'), 'celular: navegação com instrução no topo e chegada embaixo');
    await mp.screenshot({ path: CAPTURAS + '/12-celular-navegacao.png' });
    await mp.click('#navEncerrar');
    await mob.close();

    /* ===== reserva ===== */
    console.log('Reserva (tiles vetoriais fora do ar)');
    const fb = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'pt-BR' });
    await rotas(fb, { vetorFalha: true });
    const fp = await fb.newPage();
    vigiar(fp, 'reserva');
    await fp.goto(SITE); await pronto(fp).catch(() => {});
    await fp.waitForTimeout(13500);
    ok(await camada(fp, 'osm-base') === 'visible' && await camada(fp, 'ms-via') === 'none', 'sem tiles vetoriais o mapa usa a imagem do OSM');
    ok(await fp.evaluate(() => !document.getElementById('layerNote').hidden), 'painel de camadas avisa que o mapa simples está ativo');
    await fp.screenshot({ path: CAPTURAS + '/13-reserva.png' });
    await fb.close();
  } finally {
    await browser.close();
    servidor.close();
  }
  ok(errosPagina.length === 0, 'nenhum erro de JavaScript nas páginas', errosPagina.slice(0, 5));
  console.log(`\n${total - falhas}/${total} verificações passaram. Capturas em testes/capturas/`);
  process.exit(falhas ? 1 : 0);
})().catch(e => { console.error('Falhou ao rodar:', e); servidor.close(); process.exit(1); });
