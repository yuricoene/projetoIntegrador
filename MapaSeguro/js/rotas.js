/* ================== ROTAS E NAVEGAÇÃO (28/11) ==================
   O que este arquivo faz:
   1. Destino: endereço, comércio ou estabelecimento. Enquanto a pessoa digita, as sugestões vêm do
      Photon (komoot, feito para "buscar enquanto digita"); ao confirmar com Enter, do Nominatim (OSM).
   2. Partida: a localização da pessoa (ou um endereço digitado, se a localização estiver desligada).
   3. Modos de locomoção como no Google Maps: Melhor, Carro, Moto, Ônibus, A pé e Bicicleta.
   4. Rotas: Valhalla (FOSSGIS), com instruções em português; reserva: OSRM (FOSSGIS).
      Regra dos servidores da FOSSGIS: no máximo 1 pedido por segundo (fila abaixo).
   5. Rota perigosa: a rota passa a menos de RAIO (padrão 500 m) de um ponto com MÍNIMO (padrão 7)
      ocorrências ou mais. O app avisa e pergunta se a pessoa quer uma rota mais segura: primeiro olha
      as alternativas já calculadas; se nenhuma serve, pede ao Valhalla um caminho que evite essas áreas
      (exclude_polygons). Raio e mínimo são ajustáveis e ficam salvos no aparelho.
   6. Navegação no estilo do Waze (estudado no APK e na ajuda do Waze): mapa inclinado (3D), direção
      para cima, seta perto da base da tela, zoom automático pela velocidade, aproximação nas manobras,
      instrução no topo, chegada/tempo/distância embaixo, velocímetro, rua atual, recentralizar,
      visão geral, recálculo ao sair da rota, aviso de trecho perigoso à frente e voz em português.
   Nenhum código, ícone ou cor do Waze ou do Google foi copiado: só o comportamento serviu de modelo. */
window.Rotas = (() => {
  'use strict';

  /* ---------------- serviços ---------------- */
  const VALHALLA = 'https://valhalla1.openstreetmap.de/route';
  const OSRM = 'https://routing.openstreetmap.de/routed-';            // + car|bike|foot + /route/v1/driving/
  const PHOTON = 'https://photon.komoot.io/api/';
  const AREA = {oeste:-56.30, sul:-15.80, leste:-55.90, norte:-15.40};  // Cuiabá e Várzea Grande
  const CENTRO = {lat:-15.601, lng:-56.0979};

  /* ---------------- modos de locomoção ----------------
     costing = perfil do Valhalla; osrm = perfil da reserva; vel = velocidade da simulação (km/h).
     Ônibus: não existe serviço aberto com as linhas e horários de Cuiabá (GTFS), então o app explica
     e oferece abrir a rota de ônibus no Google Maps. */
  const MODOS = {
    melhor: {nome:'Melhor', dica:'Melhor opção: carro, pela rota com menos trechos perigosos', costing:'auto', osrm:'car', vel:45},
    carro:  {nome:'Carro', costing:'auto', osrm:'car', vel:45},
    moto:   {nome:'Moto', costing:'motorcycle', reserva:'auto', osrm:'car', vel:45},
    onibus: {nome:'Ônibus', transporte:true},
    a_pe:   {nome:'A pé', costing:'pedestrian', osrm:'foot', vel:5, pe:true},
    bike:   {nome:'Bicicleta', costing:'bicycle', osrm:'bike', vel:16}
  };
  /* distâncias de cada modo: voz (alerta e "agora"), aviso de perigo à frente, tolerância fora da rota */
  const DIST = {
    carro: {alerta:400, agora:110, perigo:600, fora:45, chegada:30},
    bike:  {alerta:150, agora:45,  perigo:300, fora:35, chegada:20},
    a_pe:  {alerta:70,  agora:22,  perigo:160, fora:28, chegada:15}
  };
  const distDo = modo => DIST[modo === 'a_pe' ? 'a_pe' : modo === 'bike' ? 'bike' : 'carro'];

  /* ---------------- ajustes (salvos neste aparelho) ---------------- */
  const KEY_AJUSTES = 'rota_ajustes_v1';
  const PADRAO = {raio:500, minimo:7, voz:true, vista:'3d', zoomAuto:true};
  const ajustes = Object.assign({}, PADRAO, (() => {
    try{ const v = JSON.parse(localStorage.getItem(KEY_AJUSTES) || 'null'); return v && typeof v === 'object' ? v : {}; }
    catch(e){ return {}; }
  })());
  function salvarAjustes(){ try{ localStorage.setItem(KEY_AJUSTES, JSON.stringify(ajustes)); }catch(e){} }

  /* ---------------- utilidades ---------------- */
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const semAcento = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const toR = Math.PI / 180;
  function distM(a, b){                       // a, b = [lng, lat]
    const dLat = (b[1] - a[1]) * toR, dLng = (b[0] - a[0]) * toR;
    const s = Math.sin(dLat/2) ** 2 + Math.cos(a[1]*toR) * Math.cos(b[1]*toR) * Math.sin(dLng/2) ** 2;
    return 2 * 6371000 * Math.asin(Math.sqrt(s));
  }
  function rumoEntre(a, b){                   // direção de a para b, em graus (0 = norte)
    const y = Math.sin((b[0]-a[0])*toR) * Math.cos(b[1]*toR);
    const x = Math.cos(a[1]*toR) * Math.sin(b[1]*toR) - Math.sin(a[1]*toR) * Math.cos(b[1]*toR) * Math.cos((b[0]-a[0])*toR);
    return (Math.atan2(y, x) / toR + 360) % 360;
  }
  /* projeção local em metros (boa para a escala de uma cidade) */
  const KX = 111320 * Math.cos(-15.6 * toR), KY = 110574;
  const emM = p => [p[0] * KX, p[1] * KY];
  const deM = q => [q[0] / KX, q[1] / KY];
  function fmtDist(m){
    if(m < 1000) return (m < 100 ? Math.max(10, Math.round(m / 10) * 10) : Math.round(m / 50) * 50) + ' m';
    return (m / 1000).toFixed(m < 10000 ? 1 : 0).replace('.', ',') + ' km';
  }
  function fmtTempo(s){
    const min = Math.max(1, Math.round(s / 60));
    if(min < 60) return min + ' min';
    const h = Math.floor(min / 60), r = min % 60;
    return h + ' h' + (r ? ' ' + r + ' min' : '');
  }
  const fmtHora = d => d.toLocaleTimeString('pt-BR', {hour:'2-digit', minute:'2-digit'});
  /* polyline com 6 casas (formato do Valhalla) -> [[lng, lat], ...] */
  function decodificar6(str){
    const pts = [];
    let i = 0, lat = 0, lng = 0;
    while(i < str.length){
      for(const eixo of [0, 1]){
        let res = 0, sh = 0, b;
        do { b = str.charCodeAt(i++) - 63; res |= (b & 0x1f) << sh; sh += 5; } while(b >= 0x20);
        const d = (res & 1) ? ~(res >> 1) : (res >> 1);
        if(eixo === 0) lat += d; else lng += d;
      }
      pts.push([lng / 1e6, lat / 1e6]);
    }
    return pts;
  }
  function dentroDoAnel(p, anel){
    let d = false;
    for(let i = 0, j = anel.length - 1; i < anel.length; j = i++){
      const [xi, yi] = anel[i], [xj, yj] = anel[j];
      if((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) d = !d;
    }
    return d;
  }

  /* ---------------- fila de pedidos (máx. 1 por segundo nos servidores da FOSSGIS) ---------------- */
  let filaRotas = Promise.resolve(), ultimoPedido = 0;
  function pedirRota(url, sinal){
    const vez = filaRotas.then(async () => {
      const espera = 1100 - (Date.now() - ultimoPedido);
      if(espera > 0) await new Promise(r => setTimeout(r, espera));
      ultimoPedido = Date.now();
      return fetch(url, {signal:sinal, headers:{'Accept':'application/json'}});
    });
    filaRotas = vez.catch(() => {});
    return vez;
  }

  /* ---------------- estado ---------------- */
  let cfg = null, map = null;
  const estado = {
    modo:'melhor', origem:{tipo:'gps'}, destino:null,
    rotas:[], escolhida:0, zonas:[], tempos:{}, pedido:null, fonte:'', aviso:''
  };
  let nav = null;                 // navegação em andamento
  let seta = null;                // marcador da seta (navegação)
  let pinDestino = null, pinOrigem = null;
  let camadasProntas = false;
  const atual = () => estado.rotas[estado.escolhida] || null;

  /* =====================================================================
     1. BUSCA DE LUGARES (destino e partida)
     ===================================================================== */
  const CATEGORIAS = {
    'shop:supermarket':'Supermercado', 'shop:convenience':'Conveniência', 'shop:mall':'Shopping', 'shop:bakery':'Padaria',
    'shop:clothes':'Loja de roupas', 'shop:hardware':'Material de construção', 'shop:butcher':'Açougue',
    'amenity:restaurant':'Restaurante', 'amenity:fast_food':'Lanchonete', 'amenity:cafe':'Café', 'amenity:bar':'Bar',
    'amenity:pub':'Bar', 'amenity:ice_cream':'Sorveteria', 'amenity:pharmacy':'Farmácia', 'amenity:hospital':'Hospital',
    'amenity:clinic':'Clínica', 'amenity:doctors':'Consultório', 'amenity:dentist':'Dentista', 'amenity:school':'Escola',
    'amenity:university':'Universidade', 'amenity:college':'Faculdade', 'amenity:kindergarten':'Creche',
    'amenity:bank':'Banco', 'amenity:atm':'Caixa eletrônico', 'amenity:fuel':'Posto de combustível',
    'amenity:police':'Polícia', 'amenity:fire_station':'Bombeiros', 'amenity:place_of_worship':'Igreja ou templo',
    'amenity:bus_station':'Rodoviária', 'amenity:marketplace':'Mercado', 'amenity:parking':'Estacionamento',
    'amenity:townhall':'Prefeitura', 'amenity:post_office':'Correios', 'amenity:library':'Biblioteca',
    'highway:bus_stop':'Ponto de ônibus', 'leisure:park':'Parque', 'leisure:stadium':'Estádio',
    'leisure:sports_centre':'Centro esportivo', 'tourism:hotel':'Hotel', 'tourism:museum':'Museu',
    'tourism:attraction':'Atração', 'place:suburb':'Bairro', 'place:neighbourhood':'Bairro', 'place:quarter':'Bairro',
    'place:city':'Cidade', 'place:town':'Cidade', 'building:yes':'Prédio', 'office:company':'Empresa',
    'office:government':'Órgão público', 'aeroway:aerodrome':'Aeroporto'
  };
  function categoria(chave, valor){
    return CATEGORIAS[chave + ':' + valor] ||
      ({highway:'Rua', shop:'Loja', amenity:'Serviço', place:'Lugar', office:'Escritório', tourism:'Turismo', leisure:'Lazer'})[chave] || '';
  }
  function lugarDoPhoton(f){
    const p = f.properties || {}, c = f.geometry && f.geometry.coordinates;
    if(!c) return null;
    const rua = [p.street, p.housenumber].filter(Boolean).join(', ');
    const nome = p.name || rua || p.district || p.city;
    if(!nome) return null;
    const partes = [p.name ? rua : '', p.district || p.locality, p.city].filter(Boolean);
    return {nome, detalhe:[...new Set(partes)].join(' · '), tipo:categoria(p.osm_key, p.osm_value), lat:c[1], lng:c[0]};
  }
  async function sugerirOnline(texto, sinal){
    const q = new URLSearchParams({q:texto, limit:'7', lat:String(CENTRO.lat), lon:String(CENTRO.lng),
      bbox:[AREA.oeste, AREA.sul, AREA.leste, AREA.norte].join(',')});
    const r = await fetch(PHOTON + '?' + q, {signal:sinal});
    if(!r.ok) throw new Error('Photon ' + r.status);
    const j = await r.json();
    return (j.features || []).map(lugarDoPhoton).filter(Boolean);
  }
  /* busca confirmada (Enter): Nominatim, pela fila de 1 consulta por segundo do app */
  async function buscarConfirmado(texto){
    const dados = await cfg.nominatim({
      q:texto, format:'jsonv2', limit:'7', countrycodes:'br', 'accept-language':'pt-BR',
      viewbox:[AREA.oeste, AREA.norte, AREA.leste, AREA.sul].join(','), bounded:'1', addressdetails:'1'
    });
    return (Array.isArray(dados) ? dados : []).map(r => {
      const a = r.address || {};
      const nome = r.name || (r.display_name || '').split(',')[0];
      const rua = [a.road, a.house_number].filter(Boolean).join(', ');
      const detalhe = [...new Set([r.name ? rua : '', a.suburb || a.neighbourhood, a.city || a.town].filter(Boolean))].join(' · ');
      return {nome, detalhe, tipo:categoria(r.category, r.type), lat:parseFloat(r.lat), lng:parseFloat(r.lon)};
    }).filter(l => l.nome && isFinite(l.lat));
  }
  /* bairros do protótipo também aparecem nas sugestões (sem internet) */
  function sugerirBairros(texto){
    const t = semAcento(texto);
    return cfg.bairros.filter(b => semAcento(b.nome).includes(t))
      .map(b => ({nome:b.nome, detalhe:'Bairro de Cuiabá', tipo:'Bairro', lat:b.lat, lng:b.lng}));
  }
  /* distância até a partida, para ordenar e mostrar ao lado da sugestão (calculada aqui no navegador) */
  function perto(lista){
    const o = posicaoDaOrigem();
    if(!o) return lista;
    return lista.map(l => Object.assign(l, {dist:distM([o.lng, o.lat], [l.lng, l.lat])}))
      .sort((a, b) => (a.tipo === 'Bairro') - (b.tipo === 'Bairro') || a.dist - b.dist);
  }

  /* campo de lugar com sugestões (destino e partida) */
  function campoLugar(input, lista, aoEscolher){
    let itens = [], idx = -1, timer = null, pedido = null, online = true;
    const fechar = () => { lista.classList.remove('show'); input.setAttribute('aria-expanded', 'false'); idx = -1; };
    function mostrar(novos, aviso){
      itens = novos; idx = -1;
      if(!itens.length && !aviso){ fechar(); return; }
      lista.innerHTML = itens.map((l, i) => `
        <li role="option" id="${lista.id}-${i}" class="suggest-item" data-i="${i}">
          <span class="suggest-ico" aria-hidden="true">${ICONE_LUGAR}</span>
          <span class="suggest-text"><span class="suggest-label">${esc(l.nome)}</span>
            <span class="suggest-sub">${esc([l.tipo, l.detalhe].filter(Boolean).join(' · '))}${l.dist != null ? ' · ' + fmtDist(l.dist) : ''}</span></span>
        </li>`).join('') + (aviso ? `<li class="suggest-item extra" aria-disabled="true"><span class="suggest-text"><span class="suggest-sub">${esc(aviso)}</span></span></li>` : '');
      lista.classList.add('show');
      input.setAttribute('aria-expanded', 'true');
    }
    function marcar(n){
      const els = lista.querySelectorAll('.suggest-item[data-i]');
      if(!els.length) return;
      idx = (n + els.length) % els.length;
      els.forEach((el, i) => el.classList.toggle('active', i === idx));
      input.setAttribute('aria-activedescendant', lista.id + '-' + idx);
    }
    function escolher(l){
      fechar();
      input.value = l.nome;
      aoEscolher(l);
    }
    input.addEventListener('input', () => {
      clearTimeout(timer);
      const t = input.value.trim();
      if(pedido){ pedido.abort(); pedido = null; }
      if(t.length < 2){ fechar(); return; }
      const locais = sugerirBairros(t);
      mostrar(perto(locais.slice()), t.length >= 3 ? 'Buscando lugares…' : '');
      if(t.length < 3 || !online) { if(!online) mostrar(perto(locais.slice()), 'Pressione Enter para buscar endereços e comércios.'); return; }
      timer = setTimeout(async () => {
        const c = new AbortController(); pedido = c;
        try{
          const achados = await sugerirOnline(t, c.signal);
          if(pedido !== c) return;
          mostrar(perto([...locais, ...achados]).slice(0, 8), achados.length ? '' : 'Nada encontrado ainda. Pressione Enter para buscar de outro jeito.');
        }catch(e){
          if(e.name === 'AbortError') return;
          online = false;                        // Photon fora: segue só com o Enter (Nominatim)
          mostrar(perto(locais.slice()), 'Pressione Enter para buscar endereços e comércios.');
        }
      }, 450);
    });
    input.addEventListener('keydown', async e => {
      if(e.key === 'ArrowDown'){ e.preventDefault(); marcar(idx + 1); }
      else if(e.key === 'ArrowUp'){ e.preventDefault(); marcar(idx - 1); }
      else if(e.key === 'Escape'){ fechar(); }
      else if(e.key === 'Enter'){
        e.preventDefault();
        if(idx >= 0 && itens[idx]) { escolher(itens[idx]); return; }
        const t = input.value.trim();
        if(t.length < 2) return;
        clearTimeout(timer);
        mostrar([], 'Buscando…');
        try{
          const achados = perto([...sugerirBairros(t), ...await buscarConfirmado(t)]).slice(0, 8);
          if(achados.length === 1) escolher(achados[0]);
          else mostrar(achados, achados.length ? '' : 'Nenhum lugar encontrado em Cuiabá e Várzea Grande.');
        }catch(err){
          mostrar([], 'A busca de lugares está indisponível agora. Tente de novo em instantes.');
        }
      }
    });
    lista.addEventListener('pointerdown', e => {
      const li = e.target.closest('.suggest-item[data-i]');
      if(!li) return;
      e.preventDefault();
      escolher(itens[+li.dataset.i]);
    });
    input.addEventListener('blur', () => setTimeout(fechar, 150));
    return {fechar, limpar(){ input.value = ''; fechar(); }};
  }

  /* =====================================================================
     2. ROTAS (Valhalla e reserva OSRM)
     ===================================================================== */
  class ErroRota extends Error {
    constructor(msg, tipo){ super(msg); this.tipo = tipo; }   // tipo: 'sem_caminho' | 'limite' | 'perfil' | 'servico'
  }
  function urlValhalla(costing, a, b, opcoes){
    const corpo = {
      locations:[{lat:+a.lat.toFixed(6), lon:+a.lng.toFixed(6)}, {lat:+b.lat.toFixed(6), lon:+b.lng.toFixed(6)}],
      costing, directions_options:{units:'kilometers', language:'pt-BR'}
    };
    if(opcoes.alternativas) corpo.alternates = opcoes.alternativas;
    if(opcoes.evitar && opcoes.evitar.length) corpo.exclude_polygons = opcoes.evitar;
    return VALHALLA + '?json=' + encodeURIComponent(JSON.stringify(corpo));
  }
  async function rotasValhalla(costing, a, b, opcoes, sinal){
    const r = await pedirRota(urlValhalla(costing, a, b, opcoes || {}), sinal);
    let j = null;
    try{ j = await r.json(); }catch(e){}
    if(!r.ok || !j || !j.trip){
      const msg = (j && (j.error || j.status_message)) || ('HTTP ' + r.status);
      const cod = j && j.error_code;
      if(cod === 442 || cod === 171 || /no path|no suitable edges/i.test(msg)) throw new ErroRota(msg, 'sem_caminho');
      if(/exclude|perimeter|polygon/i.test(msg)) throw new ErroRota(msg, 'limite');
      if(/costing|not supported|invalid/i.test(msg) && r.status === 400) throw new ErroRota(msg, 'perfil');
      throw new ErroRota(msg, 'servico');
    }
    const viagens = [j.trip, ...((j.alternates || []).map(x => x && x.trip ? x.trip : x))].filter(t => t && t.legs);
    return viagens.map(t => deValhalla(t));
  }
  function deValhalla(trip){
    const coords = [], manobras = [];
    trip.legs.forEach(perna => {
      const base = coords.length ? coords.length - 1 : 0;
      const pts = decodificar6(perna.shape);
      pts.forEach((p, i) => { if(!(coords.length && i === 0)) coords.push(p); });
      (perna.maneuvers || []).forEach(m => manobras.push({
        tipo:VALHALLA_TIPO[m.type] || 'seguir',
        texto:m.instruction || '',
        alerta:m.verbal_transition_alert_instruction || m.verbal_pre_transition_instruction || m.instruction || '',
        agora:m.verbal_pre_transition_instruction || m.instruction || '',
        ruas:m.street_names || m.begin_street_names || [],
        ini:base + (m.begin_shape_index || 0), fim:base + (m.end_shape_index || 0),
        tempo:m.time || 0, dist:(m.length || 0) * 1000, rumo:m.bearing_after
      }));
    });
    return completar({coords, manobras, distancia:trip.summary.length * 1000, duracao:trip.summary.time, fonte:'Valhalla'});
  }
  /* tipos de manobra do Valhalla -> ícone do app */
  const VALHALLA_TIPO = {
    1:'seguir', 2:'direita', 3:'esquerda', 4:'chegada', 5:'chegada', 6:'chegada', 7:'seguir', 8:'seguir',
    9:'leve_direita', 10:'direita', 11:'forte_direita', 12:'retorno', 13:'retorno', 14:'forte_esquerda', 15:'esquerda',
    16:'leve_esquerda', 17:'seguir', 18:'leve_direita', 19:'leve_esquerda', 20:'leve_direita', 21:'leve_esquerda',
    22:'seguir', 23:'leve_direita', 24:'leve_esquerda', 25:'leve_direita', 26:'rotatoria', 27:'rotatoria',
    37:'leve_direita', 38:'leve_esquerda'
  };
  /* reserva: OSRM (FOSSGIS). Não sabe desviar de áreas; o texto das instruções é montado aqui. */
  async function rotasOsrm(perfil, a, b, sinal){
    const url = OSRM + perfil + '/route/v1/driving/' + [a, b].map(p => p.lng.toFixed(6) + ',' + p.lat.toFixed(6)).join(';') +
      '?overview=full&geometries=geojson&steps=true&alternatives=true';
    const r = await pedirRota(url, sinal);
    const j = await r.json().catch(() => null);
    if(!r.ok || !j) throw new ErroRota('HTTP ' + r.status, 'servico');
    if(j.code === 'NoRoute') throw new ErroRota('Sem caminho', 'sem_caminho');
    if(j.code !== 'Ok' || !j.routes || !j.routes.length) throw new ErroRota(j.message || j.code, 'servico');
    return j.routes.map(deOsrm);
  }
  function deOsrm(r){
    const coords = r.geometry.coordinates;
    const passos = (r.legs || []).flatMap(l => l.steps || []);
    let busca = 0;
    const manobras = passos.map(st => {
      const loc = st.maneuver.location;
      let melhor = busca, dMin = Infinity;
      for(let i = busca; i < coords.length; i++){
        const d = distM(loc, coords[i]);
        if(d < dMin){ dMin = d; melhor = i; }
        if(d > dMin + 300) break;
      }
      busca = melhor;
      const t = st.maneuver.type, mod = st.maneuver.modifier || '';
      const tipo = t === 'arrive' ? 'chegada' : t === 'roundabout' || t === 'rotary' ? 'rotatoria'
        : /uturn/.test(mod) ? 'retorno' : /sharp right/.test(mod) ? 'forte_direita' : /sharp left/.test(mod) ? 'forte_esquerda'
        : /slight right/.test(mod) ? 'leve_direita' : /slight left/.test(mod) ? 'leve_esquerda'
        : /right/.test(mod) && t !== 'depart' ? 'direita' : /left/.test(mod) && t !== 'depart' ? 'esquerda' : 'seguir';
      const texto = textoOsrm(st, tipo);
      return {tipo, texto, alerta:texto, agora:texto, ruas:st.name ? [st.name] : [], ini:melhor, fim:melhor,
        tempo:st.duration || 0, dist:st.distance || 0, rumo:st.maneuver.bearing_after};
    });
    manobras.forEach((m, i) => { m.fim = i + 1 < manobras.length ? manobras[i + 1].ini : coords.length - 1; });
    return completar({coords, manobras, distancia:r.distance, duracao:r.duration, fonte:'OSRM'});
  }
  function textoOsrm(st, tipo){
    const na = st.name ? ' na ' + st.name : '', pela = st.name ? ' pela ' + st.name : '';
    const t = st.maneuver.type;
    if(t === 'depart') return 'Siga' + (pela || ' em frente') + '.';
    if(t === 'arrive') return 'Você chegou ao destino.';
    if(tipo === 'rotatoria') return 'Na rotatória, pegue a ' + (st.maneuver.exit || 1) + 'ª saída' + na + '.';
    return ({
      direita:'Vire à direita', esquerda:'Vire à esquerda', leve_direita:'Mantenha-se à direita', leve_esquerda:'Mantenha-se à esquerda',
      forte_direita:'Vire bem à direita', forte_esquerda:'Vire bem à esquerda', retorno:'Faça o retorno', seguir:'Continue'
    })[tipo] + (tipo === 'seguir' ? pela : na) + '.';
  }
  /* distância acumulada em cada ponto e o início (em metros) de cada manobra */
  function completar(rota){
    const cum = [0];
    for(let i = 1; i < rota.coords.length; i++) cum.push(cum[i - 1] + distM(rota.coords[i - 1], rota.coords[i]));
    rota.cum = cum;
    rota.comprimento = cum[cum.length - 1] || 0;
    if(!rota.distancia) rota.distancia = rota.comprimento;
    rota.manobras.forEach(m => { m.d0 = cum[Math.min(m.ini, cum.length - 1)] || 0; });
    // "via": as duas ruas mais longas, como no Google Maps
    const porRua = {};
    rota.manobras.forEach(m => { const r = m.ruas[0]; if(r) porRua[r] = (porRua[r] || 0) + m.dist; });
    rota.via = Object.entries(porRua).sort((a, b) => b[1] - a[1]).slice(0, 2).map(e => e[0]);
    return rota;
  }

  /* =====================================================================
     3. ROTA PERIGOSA: análise e áreas a evitar
     ===================================================================== */
  /* grade de ocorrências (células do tamanho do raio): cada consulta olha só as 9 células vizinhas */
  function indexar(lista, raio){
    const grade = new Map();
    lista.forEach(o => {
      const q = emM([o.lng, o.lat]);
      const k = Math.floor(q[0] / raio) + ':' + Math.floor(q[1] / raio);
      if(!grade.has(k)) grade.set(k, []);
      grade.get(k).push({o, x:q[0], y:q[1]});
    });
    return {
      perto(p, r){
        const q = emM(p), cx = Math.floor(q[0] / raio), cy = Math.floor(q[1] / raio), res = [];
        for(let dx = -1; dx <= 1; dx++) for(let dy = -1; dy <= 1; dy++){
          (grade.get((cx + dx) + ':' + (cy + dy)) || []).forEach(e => {
            if(Math.hypot(e.x - q[0], e.y - q[1]) <= r) res.push(e.o);
          });
        }
        return res;
      }
    };
  }
  /* pontos ao longo da rota a cada "passo" metros: {p:[lng,lat], d:metros desde a partida, i:segmento} */
  function amostrar(rota, passo){
    const res = [], c = rota.coords;
    if(!c.length) return res;
    res.push({p:c[0], d:0, i:0});
    let proxima = passo;
    for(let i = 1; i < c.length; i++){
      const d0 = rota.cum[i - 1], d1 = rota.cum[i];
      while(proxima <= d1){
        const t = d1 > d0 ? (proxima - d0) / (d1 - d0) : 0;
        res.push({p:[c[i-1][0] + (c[i][0] - c[i-1][0]) * t, c[i-1][1] + (c[i][1] - c[i-1][1]) * t], d:proxima, i:i - 1});
        proxima += passo;
      }
    }
    res.push({p:c[c.length - 1], d:rota.comprimento, i:c.length - 2});
    return res;
  }
  function ruaNoPonto(rota, i){
    let m = null;
    rota.manobras.forEach(x => { if(x.ini <= i && x.tipo !== 'chegada') m = x; });
    return m && m.ruas[0] ? m.ruas[0] : '';
  }
  const maisComum = lista => {
    const c = {};
    lista.forEach(x => { c[x] = (c[x] || 0) + 1; });
    return (Object.entries(c).sort((a, b) => b[1] - a[1])[0] || [''])[0];
  };
  /* Uma rota é perigosa se algum ponto dela fica a até RAIO de MÍNIMO ocorrências ou mais.
     Os pontos seguidos nessa situação formam um "trecho perigoso" (com rua, bairro e contagem). */
  function analisar(rota){
    const raio = ajustes.raio, minimo = ajustes.minimo;
    const lista = cfg.ocorrencias();
    const idx = indexar(lista, raio);
    const amostras = amostrar(rota, Math.max(12, Math.min(40, raio / 12)));
    const trechos = [], todas = new Set();
    let t = null;
    amostras.forEach(a => {
      const perto = idx.perto(a.p, raio);
      perto.forEach(o => todas.add(o.id));
      if(perto.length >= minimo){
        if(t && a.d - t.fim > 150){ trechos.push(t); t = null; }      // separa trechos distantes
        if(!t) t = {ini:a.d, fim:a.d, iIni:a.i, iFim:a.i, max:0, ids:new Set(), pico:null, doPico:[]};
        t.fim = a.d; t.iFim = a.i;
        perto.forEach(o => t.ids.add(o.id));
        if(perto.length > t.max){ t.max = perto.length; t.pico = a; t.doPico = perto; }
      } else if(t && a.d - t.fim > 150){ trechos.push(t); t = null; }
    });
    if(t) trechos.push(t);
    trechos.forEach(x => {
      x.rua = ruaNoPonto(rota, x.pico.i);
      x.bairro = maisComum(x.doPico.map(o => o.bairro));
      x.centro = [x.doPico.reduce((s, o) => s + o.lng, 0) / x.doPico.length, x.doPico.reduce((s, o) => s + o.lat, 0) / x.doPico.length];
      x.tipos = maisComum(x.doPico.map(o => o.tipo_ocorrencia));
    });
    const pior = trechos.reduce((m, x) => Math.max(m, x.max), 0);
    return {perigosa:trechos.length > 0, trechos, pior, total:todas.size, raio, minimo};
  }
  const ondeFica = x => x.rua ? x.rua + (x.bairro ? ' (bairro ' + x.bairro + ')' : '') : (x.bairro ? 'bairro ' + x.bairro : 'trecho da rota');

  /* Áreas a evitar: em volta de cada trecho perigoso, uma grade de pontos; ficam os pontos de onde
     se alcançam MÍNIMO ocorrências dentro do RAIO. O contorno (envoltória convexa) desses pontos é
     a área que a rota mais segura não deve cruzar. Áreas que encostam na partida ou no destino
     não têm como ser evitadas e ficam de fora. */
  function envoltoria(pts){
    const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if(p.length < 3) return p;
    const cruz = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const baixo = [], cima = [];
    p.forEach(q => { while(baixo.length >= 2 && cruz(baixo[baixo.length - 2], baixo[baixo.length - 1], q) <= 0) baixo.pop(); baixo.push(q); });
    for(let i = p.length - 1; i >= 0; i--){ const q = p[i]; while(cima.length >= 2 && cruz(cima[cima.length - 2], cima[cima.length - 1], q) <= 0) cima.pop(); cima.push(q); }
    cima.pop(); baixo.pop();
    return baixo.concat(cima);
  }
  function areasAEvitar(analise, origem, destino){
    const raio = analise.raio, minimo = analise.minimo;
    const lista = cfg.ocorrencias();
    const idx = indexar(lista, raio);
    const porId = new Map(lista.map(o => [o.id, o]));
    const passo = Math.max(30, raio / 7);
    const pontas = [emM([origem.lng, origem.lat]), emM([destino.lng, destino.lat])];
    const areas = [];
    analise.trechos.forEach(t => {
      const occ = [...t.ids].map(id => porId.get(id)).filter(Boolean).map(o => emM([o.lng, o.lat]));
      if(!occ.length) return;
      const xs = occ.map(q => q[0]), ys = occ.map(q => q[1]);
      const x0 = Math.min(...xs) - raio, x1 = Math.max(...xs) + raio, y0 = Math.min(...ys) - raio, y1 = Math.max(...ys) + raio;
      const quentes = [];
      for(let x = x0; x <= x1; x += passo) for(let y = y0; y <= y1; y += passo){
        if(idx.perto(deM([x, y]), raio).length >= minimo) quentes.push([x, y]);
      }
      if(!quentes.length) return;
      const casca = envoltoria(quentes);
      const cx = casca.reduce((s, q) => s + q[0], 0) / casca.length, cy = casca.reduce((s, q) => s + q[1], 0) / casca.length;
      const folga = passo * 0.75;
      const anelM = (casca.length >= 3 ? casca : quentes.slice(0, 1).flatMap(q => [[q[0] - folga, q[1] - folga], [q[0] + folga, q[1] - folga], [q[0] + folga, q[1] + folga], [q[0] - folga, q[1] + folga]]))
        .map(q => { const d = Math.hypot(q[0] - cx, q[1] - cy) || 1; return [q[0] + (q[0] - cx) / d * folga, q[1] + (q[1] - cy) / d * folga]; });
      // não dá para evitar uma área que encosta na partida ou no destino
      const encosta = pontas.some(q => dentroDoAnel(q, anelM) || anelM.some(v => Math.hypot(v[0] - q[0], v[1] - q[1]) < 80));
      if(encosta){ t.inevitavel = true; return; }
      let perimetro = 0;
      anelM.forEach((v, i) => { const w = anelM[(i + 1) % anelM.length]; perimetro += Math.hypot(w[0] - v[0], w[1] - v[1]); });
      const anel = anelM.map(deM).map(p => [+p[0].toFixed(6), +p[1].toFixed(6)]);
      anel.push(anel[0]);
      areas.push({anel, perimetro, max:t.max});
    });
    // o serviço aceita um perímetro total limitado (~10 km): ficam as áreas com mais ocorrências
    areas.sort((a, b) => b.max - a.max);
    let soma = 0;
    return areas.filter(a => (soma += a.perimetro) <= 9500);
  }

  /* =====================================================================
     4. PAINEL DE ROTAS
     ===================================================================== */
  const ICONES = {
    melhor:'<path d="M12 2.6 21.4 12 12 21.4 2.6 12Z"/><path d="M9.2 15v-2.6a1.6 1.6 0 0 1 1.6-1.6h4.6"/><path d="m13.4 8.8 2 2-2 2"/>',
    carro:'<path d="M4.5 16.5v-3.8l1.8-4.6A2 2 0 0 1 8.2 6.8h7.6a2 2 0 0 1 1.9 1.3l1.8 4.6v3.8"/><path d="M3.8 12.7h16.4"/><circle cx="7.6" cy="16.6" r="1.7"/><circle cx="16.4" cy="16.6" r="1.7"/>',
    moto:'<circle cx="5.6" cy="16" r="3"/><circle cx="18.4" cy="16" r="3"/><path d="m5.6 16 4-5h4.6l4.2 5"/><path d="M14.2 11 12.6 7.4h2.6"/><path d="M8.8 11h3.4"/>',
    onibus:'<rect x="5" y="3.6" width="14" height="14.2" rx="2.4"/><path d="M5 11h14"/><path d="M8.2 14.6h.01M15.8 14.6h.01"/><path d="M7.4 17.8v2.4M16.6 17.8v2.4"/><path d="M8.6 6.6h6.8"/>',
    a_pe:'<circle cx="13" cy="4.6" r="1.8"/><path d="m10.6 21 2-5.6-2.4-2.6.8-4.2 3.2 3 2.6.8"/><path d="m10.4 8.4-2.6 1.6-1.2 3"/><path d="m12.6 15.4 2.4 5.6"/>',
    bike:'<circle cx="5.8" cy="15.6" r="3.4"/><circle cx="18.2" cy="15.6" r="3.4"/><path d="m5.8 15.6 3.6-6.4h5.4l3.4 6.4"/><path d="m9.4 9.2 2.8 6.4h-6.4"/><path d="M13.4 6.6h2.4"/>'
  };
  const svg = (paths, cls) => `<svg class="${cls || ''}" viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;
  const ICONE_LUGAR = '<svg viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/></svg>';
  const SETAS = {
    seguir:'<path d="M12 20V5"/><path d="m6.5 10.5 5.5-5.5 5.5 5.5"/>',
    direita:'<path d="M7 20v-7.5a3 3 0 0 1 3-3h8"/><path d="m14 5.5 4 4-4 4"/>',
    esquerda:'<path d="M17 20v-7.5a3 3 0 0 0-3-3H6"/><path d="m10 5.5-4 4 4 4"/>',
    leve_direita:'<path d="M9 20v-6.5l7-7"/><path d="M10.5 6.5H16v5.5"/>',
    leve_esquerda:'<path d="M15 20v-6.5l-7-7"/><path d="M13.5 6.5H8v5.5"/>',
    forte_direita:'<path d="M8 4v9l9 7"/><path d="M11.4 20h5.6v-5.6"/>',
    forte_esquerda:'<path d="M16 4v9l-9 7"/><path d="M12.6 20H7v-5.6"/>',
    retorno:'<path d="M8 20V9.5a4 4 0 0 1 8 0V15"/><path d="m12.5 11.8 3.5 3.5 3.5-3.5"/>',
    rotatoria:'<circle cx="12" cy="10" r="3.6"/><path d="M12 20v-6.4"/><path d="M14.6 7.4 18 4"/><path d="M14.2 4H18v3.8"/>',
    chegada:'<path d="M6 21V4"/><path d="M6 4.6h11l-2.6 3.6 2.6 3.6H6"/>'
  };

  function montarModos(){
    const caixa = $('rotaModos');
    caixa.innerHTML = Object.entries(MODOS).map(([id, m]) => `
      <button type="button" class="rota-modo" role="radio" data-modo="${id}" aria-checked="${id === estado.modo}"
        aria-label="${esc(m.nome)}" title="${esc(m.dica || m.nome)}">${svg(ICONES[id], 'rm-ico')}<span class="rm-tempo" data-tempo="${id}"></span></button>`).join('');
    caixa.addEventListener('click', e => {
      const b = e.target.closest('.rota-modo');
      if(!b || b.dataset.modo === estado.modo) return;
      escolherModo(b.dataset.modo);
    });
    caixa.addEventListener('keydown', e => {
      if(!/^Arrow(Left|Right)$/.test(e.key)) return;
      const ids = Object.keys(MODOS), i = ids.indexOf(estado.modo);
      const novo = ids[(i + (e.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length];
      escolherModo(novo);
      caixa.querySelector(`[data-modo="${novo}"]`).focus();
    });
  }
  function escolherModo(modo){
    estado.modo = modo;
    document.querySelectorAll('.rota-modo').forEach(b => b.setAttribute('aria-checked', String(b.dataset.modo === modo)));
    const b = document.querySelector(`.rota-modo[data-modo="${modo}"]`);
    if(b && b.scrollIntoView) b.scrollIntoView({block:'nearest', inline:'nearest'});
    UI.haptic('light');
    if(estado.destino) calcular();
  }
  function marcarTempo(modo, s){
    estado.tempos[modo] = s;
    const el = document.querySelector(`[data-tempo="${modo}"]`);
    if(el) el.textContent = s == null ? '' : fmtTempo(s);
  }
  function limparTempos(){
    estado.tempos = {};
    document.querySelectorAll('.rm-tempo').forEach(el => { el.textContent = ''; });
  }
  function status(texto, tom){
    const el = $('rotaStatus');
    el.textContent = texto || '';
    el.dataset.tom = tom || '';
  }
  function linhaAlerta(){
    $('rotaRaioValor').textContent = fmtDist(ajustes.raio);
    $('rotaMinimoValor').textContent = ajustes.minimo;
    $('rotaAlertaResumo').innerHTML = `Avisar se a rota passar a menos de <b>${fmtDist(ajustes.raio)}</b> de <b>${ajustes.minimo} ou mais</b> ocorrências`;
    $('rotaRaio').value = ajustes.raio;
    $('rotaMinimo').value = ajustes.minimo;
  }

  /* lista de rotas: tempo, distância, "via" e o resultado da análise de perigo */
  function listar(){
    const ol = $('rotaLista');
    const r = atual();
    $('rotaAcoes').hidden = !r;
    if(!estado.rotas.length){ ol.innerHTML = ''; $('rotaTrechos').innerHTML = ''; return; }
    ol.innerHTML = estado.rotas.map((x, i) => {
      const a = x.analise;
      const seg = a.perigosa
        ? `<span class="ri-seg perigo">${svg('<path d="M12 3.5 2.8 19.5h18.4Z"/><path d="M12 10v4.2M12 17h.01"/>')}${a.trechos.length === 1 ? '1 trecho perigoso' : a.trechos.length + ' trechos perigosos'} · até ${a.pior} ocorrências</span>`
        : `<span class="ri-seg ok">${svg('<path d="m5 12.5 4.5 4.5L19 7.5"/>')}Sem trechos com ${a.minimo}+ ocorrências</span>`;
      const tags = [x.segura ? '<span class="ri-tag">Mais segura</span>' : '', i === 0 && estado.rotas.length > 1 && !x.segura ? '<span class="ri-tag cinza">Mais rápida</span>' : ''].join('');
      return `<li><button type="button" class="rota-item" data-i="${i}" aria-pressed="${i === estado.escolhida}">
        <span class="ri-linha"><span class="ri-tempo">${fmtTempo(x.duracao)}</span><span class="ri-dist">${fmtDist(x.distancia)}</span>${tags}</span>
        ${x.via.length ? `<span class="ri-via">via ${esc(x.via.join(' e '))}</span>` : ''}
        ${seg}</button></li>`;
    }).join('');
    // trechos perigosos da rota escolhida (tocar leva o mapa até o trecho)
    const a = r.analise;
    $('rotaTrechos').innerHTML = a.perigosa ? `<p class="rt-titulo">Trechos perigosos desta rota</p>` + a.trechos.map((t, i) => `
      <button type="button" class="rota-trecho" data-t="${i}">
        <b>${t.max}</b><span><span class="rt-onde">${esc(ondeFica(t))}</span>
        <span class="rt-sub">${fmtDist(t.ini)} depois da partida · mais comum: ${esc(t.tipos)}${t.inevitavel ? ' · encosta na partida ou no destino' : ''}</span></span>
      </button>`).join('') : '';
    $('btnRotaSegura').hidden = !a.perigosa;
    $('btnRotaIniciar').textContent = a.perigosa ? 'Iniciar mesmo assim' : 'Iniciar';
    $('btnRotaIniciar').classList.toggle('perigo', a.perigosa);
    const fonte = r.fonte === 'OSRM' ? 'Rotas: OSRM (FOSSGIS), reserva do Valhalla.' : 'Rotas: Valhalla (FOSSGIS).';
    $('rotaFonte').textContent = fonte + (estado.aviso ? ' ' + estado.aviso : '');
  }
  function escolher(i, enquadrarMapa){
    estado.escolhida = i;
    desenhar();
    listar();
    if(enquadrarMapa !== false) enquadrar();
    const r = atual();
    marcarTempo(estado.modo, r ? r.duracao : null);
  }

  /* partida: a localização (pedida na hora, com o toque da pessoa) ou um lugar digitado */
  function posicaoDaOrigem(){
    if(estado.origem.tipo === 'lugar') return estado.origem;
    const p = cfg.posicao();
    return p ? {lat:p.lat, lng:p.lng} : null;
  }
  async function obterOrigem(){
    if(estado.origem.tipo === 'lugar') return estado.origem;
    let p = cfg.posicao();
    if(p) return {lat:p.lat, lng:p.lng};
    status('Buscando sua localização… Se o navegador perguntar, permita.', 'info');
    if(!cfg.geoLigada()) cfg.ativarLocalizacao();
    for(let t = 0; t < 30 && !p; t++){
      await new Promise(r => setTimeout(r, 400));
      p = cfg.posicao();
      if(!p && !cfg.geoLigada() && t > 2) break;            // negou ou desligou
    }
    if(p) return {lat:p.lat, lng:p.lng};
    status('Não deu para usar sua localização. Toque em "Sua localização" e digite um endereço de partida.', 'erro');
    return null;
  }

  async function calcular(){
    if(!estado.destino) return;
    const modo = estado.modo, m = MODOS[modo];
    if(estado.pedido) estado.pedido.abort();
    estado.rotas = []; estado.zonas = []; estado.aviso = '';
    $('rotaOnibus').hidden = !m.transporte;
    if(m.transporte){ mostrarOnibus(); desenhar(); listar(); status(''); return; }
    const origem = await obterOrigem();
    if(!origem){ desenhar(); listar(); return; }
    if(distM([origem.lng, origem.lat], [estado.destino.lng, estado.destino.lat]) < 30){
      status('A partida e o destino são o mesmo lugar.', 'erro'); desenhar(); listar(); return;
    }
    const c = new AbortController();
    estado.pedido = c;
    status('Calculando rotas de ' + m.nome.toLowerCase() + '…', 'info');
    $('rotaLista').innerHTML = '<li class="rota-carregando" aria-hidden="true"><span></span><span></span></li>';
    $('rotaAcoes').hidden = true;
    let rotas = null, usado = m.costing;
    try{
      try{
        rotas = await rotasValhalla(m.costing, origem, estado.destino, {alternativas:2}, c.signal);
      }catch(e){
        if(e.name === 'AbortError') throw e;
        if(e.tipo === 'perfil' && m.reserva){           // sem perfil de moto no serviço: rota de carro
          usado = m.reserva;
          rotas = await rotasValhalla(m.reserva, origem, estado.destino, {alternativas:2}, c.signal);
          estado.aviso = 'O serviço não tem perfil de moto: rota de carro.';
        } else if(e.tipo === 'sem_caminho') {
          throw e;
        } else {
          rotas = await rotasOsrm(m.osrm, origem, estado.destino, c.signal);
        }
      }
    }catch(e){
      if(e.name === 'AbortError' || estado.pedido !== c) return;
      estado.pedido = null;
      $('rotaLista').innerHTML = '';
      status(e.tipo === 'sem_caminho' ? 'Não há caminho de ' + m.nome.toLowerCase() + ' até esse destino.'
        : 'O serviço de rotas está indisponível agora. Tente de novo em instantes.', 'erro');
      return;
    }
    if(estado.pedido !== c) return;
    estado.pedido = null;
    estado.origemUsada = origem;
    estado.rotas = rotas.map(r => Object.assign(r, {analise:analisar(r), costing:usado}));
    // "Melhor": a rota com menos trechos perigosos (empate: a mais rápida)
    estado.escolhida = modo === 'melhor' ? indiceMaisSegura(estado.rotas) : 0;
    status('');
    escolher(estado.escolhida);
    if(atual().analise.perigosa) avisarPerigo();
  }
  function indiceMaisSegura(lista){
    let melhor = 0;
    lista.forEach((r, i) => {
      const a = r.analise, b = lista[melhor].analise;
      if(a.trechos.length < b.trechos.length || (a.trechos.length === b.trechos.length &&
         (a.pior < b.pior || (a.pior === b.pior && r.duracao < lista[melhor].duracao)))) melhor = i;
    });
    return melhor;
  }

  /* o alerta: a rota é perigosa — quer uma mais segura? */
  async function avisarPerigo(){
    const r = atual(), a = r.analise;
    const pior = a.trechos.reduce((x, y) => y.max > x.max ? y : x);
    const segura = estado.rotas.findIndex(x => !x.analise.perigosa);
    const qtd = a.trechos.length === 1 ? 'um trecho' : a.trechos.length + ' trechos';
    const texto = `Esta rota passa a menos de ${fmtDist(a.raio)} de ${qtd} com ${a.minimo} ou mais ocorrências registradas. ` +
      `O pior: ${pior.max} ocorrências perto de ${ondeFica(pior)}.` +
      (segura >= 0 ? ` Existe uma opção sem esses trechos (${fmtTempo(estado.rotas[segura].duracao)}).` : '') +
      ' Quer traçar uma rota mais segura?';
    UI.haptic('warning');
    const ok = await UI.confirm({title:'Rota perigosa', text:texto, confirmText:'Traçar rota mais segura', cancelText:'Manter esta rota'});
    if(ok) await rotaMaisSegura();
  }

  async function rotaMaisSegura(){
    const base = atual();
    if(!base) return;
    // 1) alguma alternativa já calculada sem trecho perigoso?
    const seguras = estado.rotas.map((r, i) => ({r, i})).filter(x => !x.r.analise.perigosa)
      .sort((a, b) => a.r.duracao - b.r.duracao);
    if(seguras.length){
      seguras[0].r.segura = true;
      escolher(seguras[0].i);
      UI.toast('Rota mais segura: ' + fmtTempo(seguras[0].r.duracao) + ', sem trechos com ' + ajustes.minimo + '+ ocorrências.', 'success');
      return;
    }
    // 2) pedir um caminho que evite as áreas perigosas (só o Valhalla sabe fazer isso)
    const m = MODOS[estado.modo];
    const origem = estado.origemUsada || posicaoDaOrigem();
    if(!origem || !m.costing) return;
    let areas = areasAEvitar(base.analise, origem, estado.destino);
    if(!areas.length){
      UI.alert('Não dá para desviar', 'Os trechos perigosos ficam colados na partida ou no destino, então qualquer caminho passa por eles. Fique atento perto deles.');
      return;
    }
    const c = new AbortController();
    if(estado.pedido) estado.pedido.abort();
    estado.pedido = c;
    status('Procurando um caminho que evite ' + (areas.length === 1 ? 'a área perigosa' : 'as ' + areas.length + ' áreas perigosas') + '…', 'info');
    let novas = null;
    for(let tentativa = 0; tentativa < 3 && !novas && areas.length; tentativa++){
      try{
        novas = await rotasValhalla(base.costing || m.costing, origem, estado.destino, {alternativas:1, evitar:areas.map(x => x.anel)}, c.signal);
      }catch(e){
        if(e.name === 'AbortError' || estado.pedido !== c) return;
        if(e.tipo === 'servico' && tentativa === 0 && !/exclude|polygon/i.test(e.message)) break;
        areas = areas.slice(0, Math.max(0, Math.ceil(areas.length / 2) - (areas.length === 1 ? 1 : 0)));   // tenta com menos áreas
      }
    }
    if(estado.pedido !== c) return;
    estado.pedido = null;
    status('');
    if(!novas || !novas.length){
      UI.alert('Sem rota mais segura', 'Não encontrei um caminho que evite essas áreas. Se for seguir, fique atento aos trechos marcados em vermelho.');
      return;
    }
    novas.forEach(r => { r.analise = analisar(r); r.costing = base.costing; });
    const melhor = novas[indiceMaisSegura(novas)];
    const ganhou = melhor.analise.trechos.length < base.analise.trechos.length || melhor.analise.pior < base.analise.pior;
    if(!ganhou){
      UI.alert('Sem rota mais segura', 'O desvio encontrado passa pelos mesmos trechos perigosos. Fique atento aos trechos marcados em vermelho.');
      return;
    }
    melhor.segura = true;
    estado.zonas = areas.map(x => x.anel);
    estado.rotas.unshift(melhor);
    escolher(0);
    const mais = Math.round((melhor.duracao - base.duracao) / 60);
    UI.toast(melhor.analise.perigosa
      ? 'Rota menos arriscada: ainda passa perto de ' + melhor.analise.trechos.length + ' trecho(s), com até ' + melhor.analise.pior + ' ocorrências.'
      : 'Rota mais segura' + (mais > 0 ? ': +' + mais + ' min' : '') + ', sem trechos com ' + ajustes.minimo + '+ ocorrências.', melhor.analise.perigosa ? 'warning' : 'success');
  }

  function mostrarOnibus(){
    const d = estado.destino;
    const url = 'https://www.google.com/maps/dir/?api=1&travelmode=transit&destination=' + d.lat.toFixed(6) + ',' + d.lng.toFixed(6);
    $('rotaOnibusLink').href = url;
    marcarTempo('onibus', null);
  }

  /* refaz a análise quando mudam os filtros (período/tipo) ou o raio/mínimo do alerta */
  function reanalisar(){
    if(!estado.rotas.length) return;
    estado.rotas.forEach(r => { r.analise = analisar(r); });
    desenhar(); listar();
    if(nav){ nav.rota.analise = analisar(nav.rota); nav.avisados = new Set(); desenharNavegacao(); }
  }

  /* =====================================================================
     5. CAMADAS DO MAPA (rota, alternativas, trechos perigosos, áreas evitadas)
     ===================================================================== */
  const CORES = {
    light:{linha:'#6a3df0', borda:'#33189a', alt:'#b2adcc', altBorda:'#7f7a9c', perigo:'#e5372e', zona:'#e5372e', feito:'#9aa3b5'},
    dark: {linha:'#8f6dff', borda:'#1f0f5c', alt:'#56506f', altBorda:'#2f2b45', perigo:'#ff5b52', zona:'#ff5b52', feito:'#4b5466'}
  };
  const vazio = () => ({type:'FeatureCollection', features:[]});
  function imagem(w, h, desenhar){
    const r = 2, c = document.createElement('canvas');
    c.width = w * r; c.height = h * r;
    const x = c.getContext('2d');
    x.scale(r, r); desenhar(x);
    return x.getImageData(0, 0, c.width, c.height);
  }
  function garantirCamadas(){
    if(camadasProntas) return;
    camadasProntas = true;
    const antes = cfg.antesDosRotulos();
    ['rota-zonas', 'rota-alt', 'rota-principal', 'rota-perigo', 'rota-avisos', 'rota-manobra'].forEach(id => map.addSource(id, {type:'geojson', data:vazio()}));
    map.addLayer({id:'rota-zonas', type:'fill', source:'rota-zonas', paint:{'fill-color':'#e5372e', 'fill-opacity':0.08}}, antes);
    map.addLayer({id:'rota-zonas-linha', type:'line', source:'rota-zonas', paint:{'line-color':'#e5372e', 'line-width':1.4, 'line-dasharray':[2, 2], 'line-opacity':0.7}}, antes);
    map.addLayer({id:'rota-alt-borda', type:'line', source:'rota-alt', layout:{'line-cap':'round', 'line-join':'round'},
      paint:{'line-color':'#7f7a9c', 'line-width':['interpolate', ['linear'], ['zoom'], 10, 5, 14, 9, 18, 18]}}, antes);
    map.addLayer({id:'rota-alt', type:'line', source:'rota-alt', layout:{'line-cap':'round', 'line-join':'round'},
      paint:{'line-color':'#b2adcc', 'line-width':['interpolate', ['linear'], ['zoom'], 10, 3, 14, 6, 18, 13]}}, antes);
    map.addLayer({id:'rota-borda', type:'line', source:'rota-principal', layout:{'line-cap':'round', 'line-join':'round'},
      paint:{'line-color':'#33189a', 'line-width':['interpolate', ['linear'], ['zoom'], 10, 6, 14, 11, 18, 24]}}, antes);
    map.addLayer({id:'rota-linha', type:'line', source:'rota-principal', layout:{'line-cap':'round', 'line-join':'round'},
      paint:{'line-color':'#6a3df0', 'line-width':['interpolate', ['linear'], ['zoom'], 10, 4, 14, 8, 18, 18]}}, antes);
    // trechos perigosos: faixa vermelha por dentro da rota (como trânsito pesado nos apps de navegação)
    map.addLayer({id:'rota-perigo', type:'line', source:'rota-perigo', layout:{'line-cap':'round', 'line-join':'round'},
      paint:{'line-color':'#e5372e', 'line-width':['interpolate', ['linear'], ['zoom'], 10, 2.5, 14, 4.5, 18, 9]}}, antes);
    map.addImage('rota-aviso', imagem(30, 28, x => {
      x.beginPath(); x.moveTo(15, 2.5); x.lineTo(28, 25.5); x.lineTo(2, 25.5); x.closePath();
      x.fillStyle = '#e5372e'; x.fill(); x.lineWidth = 2.2; x.strokeStyle = '#ffffff'; x.lineJoin = 'round'; x.stroke();
      x.fillStyle = '#ffffff'; x.fillRect(13.8, 9.5, 2.4, 8.5); x.fillRect(13.8, 20, 2.4, 2.4);
    }), {pixelRatio:2});
    map.addImage('rota-manobra', imagem(34, 34, x => {
      x.beginPath(); x.moveTo(17, 3); x.lineTo(30, 19); x.lineTo(21.5, 19); x.lineTo(21.5, 31); x.lineTo(12.5, 31); x.lineTo(12.5, 19); x.lineTo(4, 19); x.closePath();
      x.fillStyle = '#ffffff'; x.fill(); x.lineWidth = 2; x.strokeStyle = '#33189a'; x.lineJoin = 'round'; x.stroke();
    }), {pixelRatio:2});
    map.addLayer({id:'rota-manobra', type:'symbol', source:'rota-manobra',
      layout:{'icon-image':'rota-manobra', 'icon-rotate':['get', 'rumo'], 'icon-rotation-alignment':'map', 'icon-pitch-alignment':'map',
        'icon-allow-overlap':true, 'icon-ignore-placement':true, 'icon-size':['interpolate', ['linear'], ['zoom'], 14, 0.55, 18, 1.1]}});
    map.addLayer({id:'rota-avisos', type:'symbol', source:'rota-avisos',
      layout:{'icon-image':'rota-aviso', 'icon-allow-overlap':true, 'icon-size':0.95, 'text-field':['to-string', ['get', 'n']],
        'text-font':['Noto Sans Bold'], 'text-size':12, 'text-offset':[0, 1.55], 'text-allow-overlap':true, 'text-optional':true},
      paint:{'text-color':'#b3121b', 'text-halo-color':'#ffffff', 'text-halo-width':1.6}});
    map.on('click', 'rota-alt', e => {
      const f = e.features && e.features[0];
      if(f && !nav) escolher(f.properties.i, false);
    });
    map.on('mouseenter', 'rota-alt', () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', 'rota-alt', () => { map.getCanvas().style.cursor = ''; });
    setTema(cfg.tema());
  }
  function setTema(tema){
    if(!camadasProntas) return;
    const c = CORES[tema === 'dark' ? 'dark' : 'light'];
    [['rota-linha', c.linha], ['rota-borda', c.borda], ['rota-alt', c.alt], ['rota-alt-borda', c.altBorda], ['rota-perigo', c.perigo]]
      .forEach(([id, cor]) => map.setPaintProperty(id, 'line-color', cor));
    map.setPaintProperty('rota-zonas', 'fill-color', c.zona);
    map.setPaintProperty('rota-zonas-linha', 'line-color', c.zona);
    map.setPaintProperty('rota-avisos', 'text-halo-color', tema === 'dark' ? '#0b1018' : '#ffffff');
    map.setPaintProperty('rota-avisos', 'text-color', tema === 'dark' ? '#ff8a84' : '#b3121b');
    if(nav) ceu();
  }
  const linha = coords => ({type:'Feature', properties:{}, geometry:{type:'LineString', coordinates:coords}});
  function trechoCoords(rota, t){
    const pts = rota.coords.slice(t.iIni, t.iFim + 2);
    return pts.length >= 2 ? pts : null;
  }
  function desenhar(){
    if(!map) return;
    garantirCamadas();
    const r = atual();
    map.getSource('rota-principal').setData(r ? linha(r.coords) : vazio());
    map.getSource('rota-alt').setData({type:'FeatureCollection', features:estado.rotas
      .map((x, i) => i === estado.escolhida ? null : Object.assign(linha(x.coords), {properties:{i}})).filter(Boolean)});
    const trechos = r ? r.analise.trechos : [];
    map.getSource('rota-perigo').setData({type:'FeatureCollection', features:trechos.map(t => trechoCoords(r, t)).filter(Boolean).map(linha)});
    map.getSource('rota-avisos').setData({type:'FeatureCollection', features:trechos.map(t => ({type:'Feature', properties:{n:t.max}, geometry:{type:'Point', coordinates:t.pico.p}}))});
    map.getSource('rota-zonas').setData({type:'FeatureCollection', features:estado.zonas.map(a => ({type:'Feature', properties:{}, geometry:{type:'Polygon', coordinates:[a]}}))});
    map.getSource('rota-manobra').setData(vazio());
    // pinos de destino e partida digitada
    if(estado.destino){
      if(!pinDestino) pinDestino = new maplibregl.Marker({element:elementoPin('destino'), anchor:'bottom'});
      pinDestino.setLngLat([estado.destino.lng, estado.destino.lat]).addTo(map);
    } else if(pinDestino) pinDestino.remove();
    if(estado.origem.tipo === 'lugar' && r){
      if(!pinOrigem) pinOrigem = new maplibregl.Marker({element:elementoPin('origem'), anchor:'center'});
      pinOrigem.setLngLat([estado.origem.lng, estado.origem.lat]).addTo(map);
    } else if(pinOrigem) pinOrigem.remove();
  }
  function elementoPin(tipo){
    const el = document.createElement('div');
    el.className = 'rota-pin ' + tipo;
    el.innerHTML = tipo === 'destino'
      ? '<svg viewBox="0 0 32 42" aria-hidden="true"><path d="M16 41s13-12.2 13-23.6A13 13 0 0 0 3 17.4C3 28.8 16 41 16 41Z"/><path class="rp-bandeira" d="M11.5 23.5V10.5h9l-2.2 3.2 2.2 3.2h-9"/></svg>'
      : '<span></span>';
    el.title = tipo === 'destino' ? 'Destino' : 'Partida';
    return el;
  }
  function limparMapa(){
    if(!camadasProntas) return;
    ['rota-principal', 'rota-alt', 'rota-perigo', 'rota-avisos', 'rota-zonas', 'rota-manobra'].forEach(id => map.getSource(id).setData(vazio()));
    if(pinDestino) pinDestino.remove();
    if(pinOrigem) pinOrigem.remove();
  }
  /* enquadra a rota deixando livres os painéis */
  function enquadrar(coords){
    const r = atual();
    const pts = coords || (r && r.coords);
    if(!pts || pts.length < 2) return;
    const b = new maplibregl.LngLatBounds();
    pts.forEach(p => b.extend(p));
    const w = window.innerWidth, h = window.innerHeight;
    let pad;
    if(UI.isMobile()){
      const topo = ($('rotaTopo').getBoundingClientRect().bottom || 220) + 16;
      const baixo = h - ($('rotaCorpo').getBoundingClientRect().top || h * 0.6) + 16;
      pad = {top:topo, bottom:Math.min(baixo, h * 0.55), left:24, right:24};
    } else {
      pad = {top:60, bottom:60, left:$('rotaPanel').getBoundingClientRect().right + 40, right:90};
    }
    if(pad.left + pad.right > w - 120 || pad.top + pad.bottom > h - 120) pad = 40;
    map.fitBounds(b, {padding:pad, maxZoom:16.5, duration:UI.reduceMotion() ? 0 : 650, bearing:0, pitch:0});
  }

  /* =====================================================================
     6. NAVEGAÇÃO (estilo Waze)
     Modelo de câmera tirado do próprio Waze (strings do libwaze.so): tipos de câmera 3D, 2D com a
     direção para cima e 2D com o norte para cima; situações NORMAL, APPROACH (perto da manobra),
     ARRIVING (chegando) e visão geral (INSPECT_ROUTE/OVERVIEW); a câmera segue a pessoa
     (TRACKING_USER_LOCATION) até ela mexer no mapa (IDLE_AFTER_TOUCH) e volta sozinha depois.
     Os valores de zoom e inclinação abaixo são do app (no Waze eles vêm do servidor).
     ===================================================================== */
  const VISTAS = ['3d', '2d', 'norte'];
  const ROTULO_VISTA = {'3d':'3D', '2d':'2D', norte:'N'};
  function camera(pos, rumo, kmh, faltaManobra, faltaChegada){
    const pe = nav.modo === 'a_pe';
    let zoom, pitch;
    if(pe){ zoom = 17.6; pitch = 42; }
    else {
      // "Auto zoom": mais perto devagar, mais longe em velocidade
      const tabela = [[0, 17.2], [30, 16.7], [60, 16.0], [90, 15.4], [120, 15.0]];
      zoom = 16.7;
      if(ajustes.zoomAuto){
        for(let i = 1; i < tabela.length; i++){
          if(kmh <= tabela[i][0]){ const [v0, z0] = tabela[i - 1], [v1, z1] = tabela[i]; zoom = z0 + (z1 - z0) * (kmh - v0) / (v1 - v0); break; }
          zoom = tabela[i][1];
        }
      }
      pitch = 58;
      if(faltaManobra < (nav.modo === 'bike' ? 90 : 220)){ zoom = Math.max(zoom, 17.3); pitch = 50; }   // APPROACH
    }
    if(faltaChegada < 300){ zoom = Math.max(zoom, 17.5); pitch = Math.min(pitch, 45); }                   // ARRIVING
    if(ajustes.vista !== '3d') pitch = 0;
    const bearing = ajustes.vista === 'norte' ? 0 : rumo;
    // troca de vista (3D/2D/norte) ou recentralizar: transição curta; no resto, acompanha a leitura seguinte
    const dur = UI.reduceMotion() ? 0 : nav.rapido ? 450 : 950;
    nav.rapido = false;
    map.easeTo({center:pos, zoom, pitch, bearing, padding:paddingNavegacao(), duration:dur, easing:t => t, essential:true});
  }
  /* a seta fica perto da base da tela (acima da barra de chegada), como no Waze */
  function paddingNavegacao(){
    const h = window.innerHeight;
    const base = ($('navBase').getBoundingClientRect().height || 76) + 28;
    const alvo = Math.min(h * 0.78, h - base - 70);
    return {top:Math.max(0, Math.round(2 * alvo - h)), bottom:0, left:0, right:0};
  }
  function ceu(){
    if(!map.setSky) return;
    const escuro = cfg.tema() === 'dark';
    try{
      map.setSky(escuro
        ? {'sky-color':'#0b1220', 'horizon-color':'#1b2638', 'fog-color':'#121a28', 'sky-horizon-blend':0.6, 'horizon-fog-blend':0.6, 'fog-ground-blend':0.85}
        : {'sky-color':'#bcd4f2', 'horizon-color':'#e6edf6', 'fog-color':'#eef2f7', 'sky-horizon-blend':0.6, 'horizon-fog-blend':0.6, 'fog-ground-blend':0.85});
    }catch(e){}
  }
  function elementoSeta(){
    const el = document.createElement('div');
    el.className = 'nav-seta-usuario';
    el.innerHTML = '<svg viewBox="0 0 48 48" aria-hidden="true"><ellipse cx="24" cy="27" rx="14" ry="14" class="nsu-halo"/><path d="M24 6 37.5 38.5 24 31 10.5 38.5Z"/></svg>';
    el.setAttribute('aria-label', 'Você');
    return el;
  }

  /* projeta a posição na rota: ponto mais perto à frente do último (janela) ou em toda a rota */
  function projetar(rota, p, deSeg){
    const c = rota.coords, q = emM(p);
    let melhor = null;
    const testar = (i0, i1) => {
      for(let i = Math.max(0, i0); i < Math.min(c.length - 1, i1); i++){
        const a = emM(c[i]), b = emM(c[i + 1]);
        const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
        let t = L ? ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / L : 0;
        t = Math.max(0, Math.min(1, t));
        const x = a[0] + t * dx, y = a[1] + t * dy, d = Math.hypot(q[0] - x, q[1] - y);
        if(!melhor || d < melhor.d) melhor = {d, i, t, ponto:deM([x, y])};
      }
    };
    testar((deSeg || 0) - 3, (deSeg || 0) + 120);
    if(!melhor || melhor.d > 60) testar(0, c.length);
    if(!melhor) return {d:Infinity, i:0, t:0, ponto:c[0], dist:0};
    melhor.dist = rota.cum[melhor.i] + (rota.cum[melhor.i + 1] - rota.cum[melhor.i]) * melhor.t;
    return melhor;
  }
  function pontoNaDistancia(rota, d){
    const c = rota.coords, cum = rota.cum;
    let i = 0;
    while(i < cum.length - 2 && cum[i + 1] < d) i++;
    const L = cum[i + 1] - cum[i], t = L ? Math.min(1, Math.max(0, (d - cum[i]) / L)) : 0;
    return {p:[c[i][0] + (c[i + 1][0] - c[i][0]) * t, c[i][1] + (c[i + 1][1] - c[i][1]) * t], i, rumo:rumoEntre(c[i], c[i + 1])};
  }

  function iniciarNavegacao(simular){
    const r = atual();
    if(!r) return;
    if(!simular && !cfg.posicao()){
      if(estado.origem.tipo === 'lugar'){
        UI.alert('Navegação precisa da localização', 'A partida desta rota foi digitada. Para navegar, ligue a localização, ou use "Simular" para ver o percurso.');
        return;
      }
      UI.toast('Ligue a localização para navegar.', 'warning');
      cfg.ativarLocalizacao();
      return;
    }
    const modo = MODOS[estado.modo].costing === 'pedestrian' ? 'a_pe' : MODOS[estado.modo].costing === 'bicycle' ? 'bike' : 'carro';
    nav = {rota:r, modo, seg:0, dist:0, fora:0, ultimoRecalculo:Date.now() - 6000, recalculando:false, falados:new Set(), avisados:new Set(),
      seguindo:true, voltar:null, simular:!!simular, sim:null, vel:0, ultima:null, rumo:0, chegou:false, ultimaInstrucao:-1};
    document.body.classList.add('navegando');
    cfg.aoNavegar(true);
    fecharPainel(true);
    $('navUI').hidden = false;
    UI.layers.open('nav', () => encerrarNavegacao());
    map.setMaxPitch(70);
    ceu();
    // a seta gira com o mapa e fica "de pé" para a câmera (bem visível no 3D)
    if(!seta) seta = new maplibregl.Marker({element:elementoSeta(), rotationAlignment:'map', pitchAlignment:'viewport'});
    const inicio = simular ? r.coords[0] : [cfg.posicao().lng, cfg.posicao().lat];
    seta.setLngLat(inicio).addTo(map);
    atualizarBotoesNav();
    pedirTelaLigada();
    falar('Iniciando rota para ' + estado.destino.nome + '. ' + (r.analise.perigosa ? 'Atenção: a rota tem ' + r.analise.trechos.length + ' trecho' + (r.analise.trechos.length > 1 ? 's' : '') + ' com muitas ocorrências.' : ''));
    desenharNavegacao();
    if(simular) comecarSimulacao();
    else{ const p = cfg.posicao(); atualizar({lat:p.lat, lng:p.lng, precisao:p.precisao, rumo:p.rumo, velocidade:p.velocidade, tempo:Date.now()}); }
  }
  function encerrarNavegacao(motivo){
    if(!nav) return;
    clearTimeout(nav.voltar);
    if(nav.sim) clearInterval(nav.sim);
    nav = null;
    if(window.speechSynthesis) speechSynthesis.cancel();
    soltarTela();
    if(seta) seta.remove();
    document.body.classList.remove('navegando');
    $('navUI').hidden = true;
    $('navPerigo').hidden = true;
    UI.layers.close('nav');
    cfg.aoNavegar(false);
    map.easeTo({pitch:0, bearing:0, padding:{top:0, bottom:0, left:0, right:0}, duration:UI.reduceMotion() ? 0 : 500});
    setTimeout(() => map.setMaxPitch(0), UI.reduceMotion() ? 0 : 520);
    if(motivo !== 'fechar'){
      abrirPainel();
      desenhar();
      if(motivo === 'chegou') status('Você chegou ao destino.', 'ok');
    }
  }

  /* cada nova posição (GPS ou simulação) */
  function atualizar(p){
    if(!nav || nav.chegou) return;
    const agora = p.tempo || Date.now();
    const r = nav.rota, d = distDo(nav.modo);
    const pos = [p.lng, p.lat];
    // velocidade: a do GPS; sem ela, calculada entre as duas últimas leituras
    let v = Number.isFinite(p.velocidade) && p.velocidade >= 0 ? p.velocidade : null;
    if(v == null && nav.ultima){
      const dt = (agora - nav.ultima.tempo) / 1000;
      if(dt > 0.8) v = distM(nav.ultima.pos, pos) / dt;
    }
    if(v != null) nav.vel = nav.vel ? nav.vel * 0.4 + v * 0.6 : v;
    nav.ultima = {pos, tempo:agora};
    // posição na rota
    const pr = projetar(r, pos, nav.seg);
    const tolerancia = Math.max(d.fora, (p.precisao || 0) * 1.2);
    if(pr.d > tolerancia){ nav.fora++; } else { nav.fora = 0; nav.seg = pr.i; nav.dist = Math.max(nav.dist - 30, pr.dist); }
    if(nav.fora >= 2 && !nav.simular && agora - nav.ultimoRecalculo > 10000) recalcular(pos);
    const naRota = pr.d <= tolerancia;
    const mostrar = naRota ? pr.ponto : pos;
    // direção: a do GPS em movimento; parado, a da própria rota
    const c = r.coords;
    const rumoRota = rumoEntre(c[Math.min(pr.i, c.length - 2)], c[Math.min(pr.i + 1, c.length - 1)]);
    nav.rumo = Number.isFinite(p.rumo) && (nav.vel || 0) > 1.5 && !naRota ? p.rumo : (naRota ? rumoRota : nav.rumo);
    seta.setLngLat(mostrar).setRotation(nav.rumo);
    // próxima manobra
    const ms = r.manobras;
    let k = ms.findIndex(m => m.d0 > nav.dist + 8 && m !== ms[0]);
    if(k < 0) k = ms.length - 1;
    const prox = ms[k], falta = Math.max(0, prox.d0 - nav.dist);
    const faltaChegada = Math.max(0, r.comprimento - nav.dist);
    const atualM = ms.slice().reverse().find(m => m.d0 <= nav.dist + 1) || ms[0];
    mostrarInstrucao(k, prox, falta, ms[k + 1]);
    falarManobra(k, prox, falta, d);
    avisarAFrente(d);
    // restante: tempo proporcional à distância que falta
    const frac = r.comprimento ? faltaChegada / r.comprimento : 0;
    const resta = r.duracao * frac;
    $('navTempo').textContent = fmtTempo(resta);
    $('navDistTotal').textContent = fmtDist(faltaChegada);
    $('navChegada').textContent = fmtHora(new Date(Date.now() + resta * 1000));
    const kmh = Math.round((nav.vel || 0) * 3.6);
    $('navVel').querySelector('b').textContent = kmh;
    const rua = (atualM && atualM.ruas[0]) || cfg.ruaEm(mostrar) || '';
    $('navRua').textContent = rua;
    $('navRua').hidden = !rua;
    // linha que falta (a parte já feita some, como no Waze); os trechos perigosos também só daqui para a frente
    map.getSource('rota-principal').setData(linha([mostrar, ...c.slice(pr.i + 1)]));
    map.getSource('rota-perigo').setData({type:'FeatureCollection', features:r.analise.trechos.filter(t => t.fim > nav.dist).map(t => {
      const pts = t.ini > nav.dist ? c.slice(t.iIni, t.iFim + 2) : [mostrar, ...c.slice(pr.i + 1, t.iFim + 2)];
      return pts.length >= 2 ? linha(pts) : null;
    }).filter(Boolean)});
    // seta branca da próxima manobra, em cima da rota
    map.getSource('rota-manobra').setData(prox && prox.tipo !== 'chegada' && falta < 600
      ? {type:'Feature', properties:{rumo:Number.isFinite(prox.rumo) ? prox.rumo : rumoRota}, geometry:{type:'Point', coordinates:c[Math.min(prox.ini, c.length - 1)]}}
      : vazio());
    if(nav.seguindo) camera(mostrar, nav.rumo, kmh, falta, faltaChegada);
    // chegada
    if(faltaChegada < d.chegada || distM(pos, [estado.destino.lng, estado.destino.lat]) < d.chegada) chegou();
  }
  function mostrarInstrucao(k, prox, falta, depois){
    $('navSeta').innerHTML = svg(SETAS[prox.tipo] || SETAS.seguir);
    $('navDist').textContent = prox.tipo === 'chegada' && falta < 40 ? 'Agora' : fmtDist(falta);
    if(k !== nav.ultimaInstrucao){
      nav.ultimaInstrucao = k;
      $('navTexto').textContent = prox.texto;
      $('navAnuncio').textContent = prox.texto;          // leitores de tela: só quando a manobra muda
    }
    const junto = depois && depois.d0 - prox.d0 < 150 && depois.tipo !== 'chegada';
    $('navDepois').hidden = !junto;
    if(junto) $('navDepois').innerHTML = 'Depois ' + svg(SETAS[depois.tipo] || SETAS.seguir) + ' <span>' + esc(depois.texto) + '</span>';
  }
  function falarManobra(k, prox, falta, d){
    if(prox.tipo === 'chegada' && falta < d.chegada * 2) return;
    const chave = (n) => k + ':' + n;
    if(falta <= d.agora && !nav.falados.has(chave('agora'))){
      nav.falados.add(chave('agora')); nav.falados.add(chave('alerta'));
      falar(prox.agora);
    } else if(falta <= d.alerta && falta > d.agora * 1.6 && !nav.falados.has(chave('alerta'))){
      nav.falados.add(chave('alerta'));
      falar('Em ' + fmtDist(falta).replace(' m', ' metros').replace(' km', ' quilômetros') + ', ' + minuscula(prox.alerta));
    }
  }
  const minuscula = t => t ? t.charAt(0).toLowerCase() + t.slice(1) : '';
  /* trecho perigoso logo à frente: faixa vermelha embaixo da instrução, voz e vibração */
  function avisarAFrente(d){
    const trechos = nav.rota.analise.trechos;
    const frente = trechos.find(t => t.fim >= nav.dist && t.ini - nav.dist <= d.perigo);
    const box = $('navPerigo');
    if(!frente){ box.hidden = true; return; }
    const i = trechos.indexOf(frente);
    const dentro = frente.ini <= nav.dist;
    box.hidden = false;
    box.querySelector('.np-texto').innerHTML = dentro
      ? `<b>Trecho com ${frente.max} ocorrências</b> · ${esc(ondeFica(frente))}`
      : `<b>${frente.max} ocorrências em ${fmtDist(frente.ini - nav.dist)}</b> · ${esc(ondeFica(frente))}`;
    if(!nav.avisados.has(i)){
      nav.avisados.add(i);
      UI.haptic('warning');
      falar('Atenção: trecho com ' + frente.max + ' ocorrências registradas ' + (dentro ? 'aqui' : 'à frente') + (frente.rua ? ', na ' + frente.rua : '') + '.');
    }
  }
  function chegou(){
    nav.chegou = true;
    $('navSeta').innerHTML = svg(SETAS.chegada);
    $('navDist').textContent = 'Chegou';
    $('navTexto').textContent = estado.destino.nome;
    $('navAnuncio').textContent = 'Você chegou ao destino.';
    $('navPerigo').hidden = true;
    falar('Você chegou ao destino.');
    UI.haptic('success');
    if(nav.sim) clearInterval(nav.sim);
    setTimeout(() => { if(nav && nav.chegou) encerrarNavegacao('chegou'); }, 4500);
  }
  /* saiu da rota: recalcula da posição atual (no máximo a cada 10 s), mantendo as áreas evitadas */
  async function recalcular(pos){
    if(!nav || nav.recalculando) return;
    nav.recalculando = true;
    nav.ultimoRecalculo = Date.now();
    $('navTexto').textContent = 'Recalculando rota…';
    falar('Recalculando rota.');
    const m = MODOS[estado.modo];
    const de = {lat:pos[1], lng:pos[0]};
    try{
      let novas;
      try{ novas = await rotasValhalla(nav.rota.costing || m.costing || 'auto', de, estado.destino, {evitar:estado.zonas}); }
      catch(e){ if(e.tipo === 'sem_caminho') throw e; novas = await rotasOsrm(m.osrm || 'car', de, estado.destino); }
      if(!nav) return;
      const r = novas[0];
      r.analise = analisar(r);
      r.costing = nav.rota.costing;
      nav.rota = r; nav.seg = 0; nav.dist = 0; nav.fora = 0; nav.falados = new Set(); nav.avisados = new Set(); nav.ultimaInstrucao = -1;
      estado.rotas = [r]; estado.escolhida = 0;
      desenharNavegacao();
    }catch(e){
      if(nav) $('navTexto').textContent = 'Sem conexão para recalcular. Volte para a rota.';
    }finally{
      if(nav) nav.recalculando = false;
    }
  }
  function desenharNavegacao(){
    const r = nav.rota;
    map.getSource('rota-alt').setData(vazio());
    map.getSource('rota-zonas').setData({type:'FeatureCollection', features:estado.zonas.map(a => ({type:'Feature', properties:{}, geometry:{type:'Polygon', coordinates:[a]}}))});
    map.getSource('rota-perigo').setData({type:'FeatureCollection', features:r.analise.trechos.map(t => trechoCoords(r, t)).filter(Boolean).map(linha)});
    map.getSource('rota-avisos').setData({type:'FeatureCollection', features:r.analise.trechos.map(t => ({type:'Feature', properties:{n:t.max}, geometry:{type:'Point', coordinates:t.pico.p}}))});
    map.getSource('rota-principal').setData(linha(r.coords));
  }

  /* simulação (demonstração e testes): anda pela rota sem GPS, 3× mais rápido que o modo */
  let fatorSimulacao = 3;
  function comecarSimulacao(){
    const vel = (MODOS[estado.modo].vel || 40) / 3.6;
    let d = 0;
    const passo = () => {
      if(!nav) return;
      d = Math.min(nav.rota.comprimento, d + vel * fatorSimulacao);
      const pt = pontoNaDistancia(nav.rota, d);
      atualizar({lat:pt.p[1], lng:pt.p[0], precisao:5, rumo:pt.rumo, velocidade:vel, tempo:Date.now()});
    };
    $('navSimulando').hidden = false;
    $('navSimulando').textContent = 'Simulação ' + fatorSimulacao + '×';
    passo();
    nav.sim = setInterval(passo, 1000);
  }

  /* voz em português (Web Speech API, sem internet na maioria dos aparelhos) */
  let vozPt = null;
  function falar(texto){
    if(!ajustes.voz || !texto || !('speechSynthesis' in window)) return;
    try{
      if(!vozPt) vozPt = speechSynthesis.getVoices().find(v => /^pt(-|_)BR/i.test(v.lang)) || speechSynthesis.getVoices().find(v => /^pt/i.test(v.lang)) || null;
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(texto.replace(/\s+/g, ' '));
      u.lang = 'pt-BR'; if(vozPt) u.voice = vozPt; u.rate = 1.02;
      speechSynthesis.speak(u);
    }catch(e){}
  }
  /* tela sempre ligada durante a navegação (como o Waze) */
  let trava = null;
  async function pedirTelaLigada(){
    try{ if(navigator.wakeLock) trava = await navigator.wakeLock.request('screen'); }catch(e){ trava = null; }
  }
  function soltarTela(){ try{ if(trava) trava.release(); }catch(e){} trava = null; }
  document.addEventListener('visibilitychange', () => { if(nav && document.visibilityState === 'visible' && !trava) pedirTelaLigada(); });

  function atualizarBotoesNav(){
    $('navVista').textContent = ROTULO_VISTA[ajustes.vista];
    $('navVista').setAttribute('aria-label', 'Vista do mapa: ' + ({'3d':'3D inclinada', '2d':'2D, direção para cima', norte:'2D, norte para cima'})[ajustes.vista]);
    $('navVoz').setAttribute('aria-pressed', String(ajustes.voz));
    $('navVoz').classList.toggle('mudo', !ajustes.voz);
    $('navSimulando').hidden = !(nav && nav.simular);
  }
  /* a pessoa mexeu no mapa: para de seguir; volta sozinho depois de 8 s (como o Waze) */
  function mexeuNoMapa(e){
    if(!nav || !e.originalEvent) return;
    nav.seguindo = false;
    $('navRecentrar').hidden = false;
    clearTimeout(nav.voltar);
    nav.voltar = setTimeout(recentrar, 8000);
  }
  function recentrar(){
    if(!nav) return;
    clearTimeout(nav.voltar);
    nav.seguindo = true;
    nav.rapido = true;
    $('navRecentrar').hidden = true;
    if(nav.ultima) atualizar({lat:nav.ultima.pos[1], lng:nav.ultima.pos[0], tempo:Date.now(), velocidade:nav.vel});
  }
  function visaoGeral(){
    if(!nav) return;
    nav.seguindo = false;
    clearTimeout(nav.voltar);
    $('navRecentrar').hidden = false;
    const c = nav.rota.coords.slice(Math.max(0, nav.seg));
    const b = new maplibregl.LngLatBounds();
    c.forEach(p => b.extend(p));
    const topo = $('navTopo').getBoundingClientRect().bottom + 20, base = window.innerHeight - $('navBase').getBoundingClientRect().top + 20;
    map.fitBounds(b, {padding:{top:topo, bottom:base, left:40, right:40}, pitch:0, bearing:0, maxZoom:16.5, duration:UI.reduceMotion() ? 0 : 700});
  }

  /* =====================================================================
     7. ABRIR/FECHAR O PAINEL E LIGAR OS BOTÕES
     ===================================================================== */
  let campoDestino = null, campoOrigem = null;
  function abrirPainel(){
    const p = $('rotaPanel');
    if(!p.hidden && document.body.classList.contains('rota-aberta')) return;
    p.hidden = false;
    document.body.classList.add('rota-aberta');
    cfg.aoAbrir();
    UI.layers.open('rota', () => fecharPainel());
    if(estado.destino) desenhar();                 // reabriu: a rota volta para o mapa
    else setTimeout(() => $('rotaDestino').focus(), 60);
  }
  function fecharPainel(manterRota){
    const p = $('rotaPanel');
    if(p.hidden) return;
    p.hidden = true;
    document.body.classList.remove('rota-aberta');
    UI.layers.close('rota');
    if(!manterRota && !nav){
      if(estado.pedido) estado.pedido.abort();
      limparMapa();
    }
    cfg.aoFechar();
  }
  function limparRota(){
    if(estado.pedido) estado.pedido.abort();
    estado.destino = null; estado.rotas = []; estado.zonas = []; estado.aviso = '';
    campoDestino.limpar();
    limparTempos();
    $('rotaOnibus').hidden = true;
    status('');
    limparMapa();
    listar();
    $('rotaDestino').focus();
  }
  function usarLocalizacao(){
    estado.origem = {tipo:'gps'};
    const o = $('rotaOrigem');
    o.value = 'Sua localização';
    o.classList.add('gps');
    if(estado.destino) calcular();
  }

  function iniciar(c){
    cfg = c; map = c.map;
    montarModos();
    linhaAlerta();
    campoDestino = campoLugar($('rotaDestino'), $('rotaSugestoes'), l => {
      estado.destino = l;
      limparTempos();
      calcular();
    });
    campoOrigem = campoLugar($('rotaOrigem'), $('rotaSugestoesOrigem'), l => {
      estado.origem = {tipo:'lugar', nome:l.nome, lat:l.lat, lng:l.lng};
      $('rotaOrigem').classList.remove('gps');
      if(estado.destino){ limparTempos(); calcular(); }
    });
    $('rotaOrigem').addEventListener('focus', e => {
      if(e.target.classList.contains('gps')){ e.target.value = ''; e.target.placeholder = 'Partida: endereço ou lugar'; }
    });
    $('rotaOrigem').addEventListener('blur', e => {
      setTimeout(() => { if(estado.origem.tipo === 'gps' && !e.target.value.trim()) usarLocalizacao(); }, 200);
    });
    $('btnRotaGps').addEventListener('click', () => { usarLocalizacao(); UI.haptic('light'); });
    $('rotaFechar').addEventListener('click', () => fecharPainel());
    $('btnRotaLimpar').addEventListener('click', limparRota);
    $('btnRotaSegura').addEventListener('click', () => rotaMaisSegura());
    $('btnRotaIniciar').addEventListener('click', () => iniciarNavegacao(false));
    $('btnRotaSimular').addEventListener('click', () => iniciarNavegacao(true));
    $('rotaLista').addEventListener('click', e => {
      const b = e.target.closest('.rota-item');
      if(b) escolher(+b.dataset.i);
    });
    $('rotaTrechos').addEventListener('click', e => {
      const b = e.target.closest('.rota-trecho');
      const r = atual();
      if(!b || !r) return;
      const t = r.analise.trechos[+b.dataset.t];
      const pts = trechoCoords(r, t) || [t.pico.p, t.pico.p];
      enquadrar(pts.concat([t.centro]));
    });
    // ajustes do alerta
    $('btnRotaAjustar').addEventListener('click', () => {
      const box = $('rotaAjustes');
      box.hidden = !box.hidden;
      $('btnRotaAjustar').setAttribute('aria-expanded', String(!box.hidden));
    });
    $('rotaRaio').addEventListener('input', e => { ajustes.raio = +e.target.value; linhaAlerta(); });
    $('rotaMinimo').addEventListener('input', e => { ajustes.minimo = Math.max(1, Math.min(50, +e.target.value || 1)); linhaAlerta(); });
    ['rotaRaio', 'rotaMinimo'].forEach(id => $(id).addEventListener('change', () => { salvarAjustes(); reanalisar(); }));
    document.querySelectorAll('[data-minimo]').forEach(b => b.addEventListener('click', () => {
      ajustes.minimo = Math.max(1, Math.min(50, ajustes.minimo + (+b.dataset.minimo)));
      linhaAlerta(); salvarAjustes(); reanalisar();
    }));
    $('btnRotaPadrao').addEventListener('click', () => {
      ajustes.raio = PADRAO.raio; ajustes.minimo = PADRAO.minimo;
      linhaAlerta(); salvarAjustes(); reanalisar();
    });
    // navegação
    $('navEncerrar').addEventListener('click', () => encerrarNavegacao());
    $('navRecentrar').addEventListener('click', recentrar);
    $('navGeral').addEventListener('click', visaoGeral);
    $('navVista').addEventListener('click', () => {
      ajustes.vista = VISTAS[(VISTAS.indexOf(ajustes.vista) + 1) % VISTAS.length];
      salvarAjustes(); atualizarBotoesNav(); UI.haptic('light');
      if(nav && nav.ultima) recentrar();
    });
    $('navVoz').addEventListener('click', () => {
      ajustes.voz = !ajustes.voz;
      if(!ajustes.voz && window.speechSynthesis) speechSynthesis.cancel();
      salvarAjustes(); atualizarBotoesNav(); UI.haptic('light');
    });
    ['dragstart', 'zoomstart', 'rotatestart', 'pitchstart'].forEach(ev => map.on(ev, mexeuNoMapa));
    // com o painel aberto e sem destino, tocar no mapa escolhe o destino ali ("rota até aqui");
    // tocar numa delegacia ou num hospital do mapa leva até ele
    map.on('click', e => {
      if(nav || $('rotaPanel').hidden || estado.destino) return;
      const camadas = ['rota-alt', cfg.camadaApoio].filter(id => id && map.getLayer(id));
      const f = map.queryRenderedFeatures(e.point, {layers:camadas})[0];
      if(f && f.layer.id === 'rota-alt') return;
      const apoio = f && f.layer.id === cfg.camadaApoio;
      const ponto = apoio && f.geometry.type === 'Point' ? {lng:f.geometry.coordinates[0], lat:f.geometry.coordinates[1]} : e.lngLat;
      const l = {nome:apoio ? (f.properties.name || (f.properties.class === 'police' ? 'Delegacia' : 'Hospital')) : 'Ponto escolhido no mapa',
        detalhe:apoio ? '' : ponto.lat.toFixed(5) + ', ' + ponto.lng.toFixed(5), tipo:apoio ? (f.properties.class === 'police' ? 'Polícia' : 'Hospital') : '',
        lat:ponto.lat, lng:ponto.lng};
      $('rotaDestino').value = l.nome;
      estado.destino = l;
      limparTempos();
      calcular();
    });
    if(window.speechSynthesis) speechSynthesis.onvoiceschanged = () => { vozPt = null; };
    if(/[?&]debug=1\b/.test(location.search)){
      window.__rotas = {estado, ajustes, analisar, areasAEvitar, atualizar, iniciarNavegacao, encerrarNavegacao,
        get nav(){ return nav; }, set fatorSimulacao(v){ fatorSimulacao = v; }};
    }
  }

  return {
    iniciar, abrir:abrirPainel, fechar:fecharPainel, setTema,
    /* nova posição do GPS (o app repassa cada leitura) */
    posicao(p){ if(nav && !nav.simular) atualizar(p); },
    localizacaoDesligada(){ if(nav && !nav.simular) encerrarNavegacao(); },
    dadosMudaram:() => { if(cfg) reanalisar(); },
    navegando:() => !!nav,
    temDestino:() => !!estado.destino
  };
})();
