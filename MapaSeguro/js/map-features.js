/* Camadas e marcadores nativos do MapLibre. Sem Leaflet ou plugin de integração. */
(function(){
  'use strict';
  const coordinates = p => Array.isArray(p) ? [p[1],p[0]] : [p.lng,p.lat];
  const collection = features => ({type:'FeatureCollection', features});
  class MarkerGroup {
    constructor(map, visible=true){ this.map=map; this.visible=visible; this.markers=[]; }
    addLayer(marker){ this.markers.push(marker); if(this.visible) marker.addTo(this.map); return this; }
    clearLayers(){ this.markers.forEach(m=>m.remove()); this.markers=[]; }
    addTo(){ this.visible=true; this.markers.forEach(m=>m.addTo(this.map)); return this; }
    remove(){ this.visible=false; this.markers.forEach(m=>m.remove()); return this; }
  }
  function marker(map, point, options){
    const element=document.createElement('div');
    element.className='map-marker '+(options.className||'');
    element.innerHTML=options.html;
    element.title=options.title||'';
    element.setAttribute('role','button'); element.tabIndex=0;
    element.setAttribute('aria-label',options.title||'Ver detalhes');
    const click=e=>{ e.stopPropagation(); if(options.onClick) options.onClick(); };
    element.addEventListener('click',click);
    element.addEventListener('keydown',e=>{ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); click(e); } });
    return new maplibregl.Marker({element,anchor:options.anchor||'center'})
      .setLngLat(coordinates(point));
  }
  function userMarker(map, point, color, onClick){
    const m=marker(map,point,{html:'<span class="user-dot"></span>',className:'user-marker',title:'Você está aqui',onClick});
    m.setLatLng=p=>{ m.setLngLat(coordinates(p)); return m; };
    m.setStyle=style=>{ m.getElement().style.setProperty('--dot-color',style.fillColor); return m; };
    return m.setStyle({fillColor:color}).addTo(map);
  }
  /* "antes" (opcional): id da camada que deve ficar por cima — com o mapa vetorial,
     o calor entra antes dos nomes das ruas, que continuam legíveis por cima dele */
  class HeatLayer {
    constructor(map, colors, opacity, antes){
      this.map=map;
      map.addSource('occ-heat',{type:'geojson',data:collection([])});
      map.addLayer({id:'occ-heat',type:'heatmap',source:'occ-heat',paint:{
        'heatmap-radius':['interpolate',['linear'],['zoom'],10,18,16,32],
        'heatmap-weight':1, 'heatmap-intensity':0.8
      }}, antes);
      this.setCores(colors,opacity);
    }
    setVisivel(v){ this.map.setLayoutProperty('occ-heat','visibility',v?'visible':'none'); }
    setPoints(points){ this.map.getSource('occ-heat').setData(collection(points.map(p=>({type:'Feature',properties:{},geometry:{type:'Point',coordinates:[p.lng,p.lat]}})))); }
    setCores(colors, opacity){
      this.map.setPaintProperty('occ-heat','heatmap-color',['interpolate',['linear'],['heatmap-density'],0,'rgba(0,0,0,0)',0.15,colors[0],0.4,colors[1],0.72,colors[2],1,colors[3]]);
      this.map.setPaintProperty('occ-heat','heatmap-opacity',opacity);
    }
  }
  /* anel de um círculo (raio em metros) como lista de [lng,lat] */
  function circleRing(point, radius, steps){
    const n=steps||64, [lng,lat]=coordinates(point), ring=[], distance=radius/6371000;
    const latR=lat*Math.PI/180, lngR=lng*Math.PI/180;
    for(let i=0;i<=n;i++){
      const bearing=i*2*Math.PI/n;
      const y=Math.asin(Math.sin(latR)*Math.cos(distance)+Math.cos(latR)*Math.sin(distance)*Math.cos(bearing));
      const x=lngR+Math.atan2(Math.sin(bearing)*Math.sin(distance)*Math.cos(latR),Math.cos(distance)-Math.sin(latR)*Math.sin(y));
      ring.push([x*180/Math.PI,y*180/Math.PI]);
    }
    return ring;
  }
  let circleId=0;
  class Circle {
    constructor(map, point, options){
      this.map=map; this.point=point; this.options=options; this.id='geo-circle-'+(++circleId);
      map.addSource(this.id,{type:'geojson',data:this.data()});
      map.addLayer({id:this.id+'-fill',type:'fill',source:this.id,paint:{'fill-color':options.fillColor,'fill-opacity':options.fillOpacity}}, options.antes);
      if(options.color) map.addLayer({id:this.id+'-line',type:'line',source:this.id,paint:{'line-color':options.color,'line-width':1.5,'line-dasharray':options.dashArray||[1,0]}}, options.antes);
    }
    data(){
      return {type:'Feature',properties:{},geometry:{type:'Polygon',coordinates:[circleRing(this.point,this.options.radius)]}};
    }
    update(){ this.map.getSource(this.id).setData(this.data()); return this; }
    setLatLng(p){ this.point=p; return this.update(); }
    setRadius(radius){ this.options.radius=radius; return this.update(); }
    setStyle(style){
      Object.assign(this.options,style);
      if(style.fillColor) this.map.setPaintProperty(this.id+'-fill','fill-color',style.fillColor);
      if(style.color && this.map.getLayer(this.id+'-line')) this.map.setPaintProperty(this.id+'-line','line-color',style.color);
      return this;
    }
    remove(){
      for(const suffix of ['-line','-fill']) if(this.map.getLayer(this.id+suffix)) this.map.removeLayer(this.id+suffix);
      if(this.map.getSource(this.id)) this.map.removeSource(this.id);
    }
  }
  /* ---------- Destaque de bairro: o resto do mapa escurece e o bairro ganha contorno ----------
     Mesma ideia do "escurecer com destaque" do Waze. A máscara é um polígono do mundo inteiro
     com um furo no formato do bairro; o furo precisa girar no sentido contrário do contorno
     externo para o MapLibre entender que é um buraco. */
  const MUNDO=[[-180,-85],[180,-85],[180,85],[-180,85],[-180,-85]];
  function areaAssinada(ring){
    let s=0;
    for(let i=1;i<ring.length;i++) s+=(ring[i][0]-ring[i-1][0])*(ring[i][1]+ring[i-1][1]);
    return s;   // > 0: sentido horário (em lng/lat)
  }
  function noSentido(ring, horario){
    const r=ring.slice();
    if((areaAssinada(r)>0)!==horario) r.reverse();
    return r;
  }
  function aneisExternos(geometria){
    if(!geometria) return [];
    if(geometria.type==='Polygon') return [geometria.coordinates[0]];
    if(geometria.type==='MultiPolygon') return geometria.coordinates.map(p=>p[0]);
    return [];
  }
  class BairroDestaque {
    constructor(map, antes, atribuicao){
      this.map=map;
      map.addSource('bairro-mascara',{type:'geojson',data:collection([])});
      map.addSource('bairro-contorno',{type:'geojson',data:collection([]),attribution:atribuicao});
      map.addLayer({id:'bairro-mascara',type:'fill',source:'bairro-mascara',paint:{'fill-color':'#0f172a','fill-opacity':0.2}}, antes);
      map.addLayer({id:'bairro-contorno-halo',type:'line',source:'bairro-contorno',layout:{'line-join':'round'},
        paint:{'line-color':'#ffffff','line-width':['interpolate',['linear'],['zoom'],11,4,16,8],'line-opacity':0.85}}, antes);
      map.addLayer({id:'bairro-contorno',type:'line',source:'bairro-contorno',layout:{'line-join':'round'},
        paint:{'line-color':'#1f6feb','line-width':['interpolate',['linear'],['zoom'],11,2,16,4]}}, antes);
    }
    /* geometria: Polygon ou MultiPolygon em GeoJSON; aproximado: contorno tracejado */
    mostrar(geometria, aproximado){
      const aneis=aneisExternos(geometria).filter(r=>r && r.length>=4);
      if(!aneis.length){ this.limpar(); return; }
      const mascara={type:'Feature',properties:{},geometry:{type:'Polygon',
        coordinates:[noSentido(MUNDO,false), ...aneis.map(r=>noSentido(r,true))]}};
      const contorno={type:'Feature',properties:{},geometry:{type:'MultiLineString',coordinates:aneis}};
      this.map.getSource('bairro-mascara').setData(collection([mascara]));
      this.map.getSource('bairro-contorno').setData(collection([contorno]));
      this.map.setPaintProperty('bairro-contorno','line-dasharray', aproximado ? [2,1.5] : [1,0]);
    }
    limpar(){
      this.map.getSource('bairro-mascara').setData(collection([]));
      this.map.getSource('bairro-contorno').setData(collection([]));
    }
    setTema(cor, escuro){
      this.map.setPaintProperty('bairro-contorno','line-color',cor);
      this.map.setPaintProperty('bairro-contorno-halo','line-color',escuro?'#0b1018':'#ffffff');
      this.map.setPaintProperty('bairro-mascara','fill-color',escuro?'#000000':'#0f172a');
      this.map.setPaintProperty('bairro-mascara','fill-opacity',escuro?0.38:0.2);
    }
  }
  /* círculo como Polygon GeoJSON (área aproximada de um bairro) */
  function circlePolygon(point, radius){ return {type:'Polygon',coordinates:[circleRing(point,radius)]}; }

  window.MapFeatures={MarkerGroup,marker,userMarker,HeatLayer,Circle,BairroDestaque,circlePolygon};
})();
