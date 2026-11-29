// Serviços públicos consultados apenas por ação do visitante (pessoas desaparecidas).
window.Civic = (() => {
  const byId = id => document.getElementById(id);
  // As rotas (antes "Rotas de carro", com OSRM) agora ficam em js/rotas.js.

  function normalize(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim(); }
  function cityMatch(person, city) {
    const occurrence = person.ultimaOcorrencia;
    if(!occurrence || occurrence.dtLocalizacao) return false;
    const place = normalize(occurrence.localDesaparecimentoConcat).replace(/[().]/g, ' ').trim();
    // O município encerra o endereço concatenado, seguido opcionalmente da UF.
    const suffix = new RegExp('(?:^|[,;:/|–—-]\\s*)'+normalize(city)+'(?:\\s*[-,/()]?\\s*mt\\)?)?\\s*$');
    return suffix.test(place);
  }

  function missingList(prefix, cities = []) {
    const field = suffix=>byId(prefix+suffix);
    const list = field('Results'), status = field('Status'), more = field('More');
    const retry = field('Retry');
    let next = 0, pending, shown = new Set();
    function reset() {
      pending?.abort(); pending = null; next = 0; shown.clear(); list.replaceChildren();
      more.hidden = true; status.textContent = '';
    }
    function append(person) {
      if(shown.has(person.id)) return;
      shown.add(person.id);
      const card = document.createElement('article'), title = document.createElement('strong');
      if(person.urlFoto) {
        try {
          const url = new URL(person.urlFoto);
          if(url.protocol === 'https:') {
            const image = new Image(); image.loading = 'lazy'; image.alt = 'Foto divulgada de '+person.nome; image.src = url.href;
            image.onerror = ()=>image.remove();
            card.append(image);
          }
        } catch {}
      }
      title.textContent = person.nome || 'Nome não informado';
      card.append(title);
      list.append(card);
    }
    async function load(restart) {
      if(restart) reset();
      if(pending) return;
      const controller = new AbortController();
      pending = controller;
      const timer = setTimeout(()=>controller.abort(),15000);
      retry.hidden = true;
      more.hidden = true; status.textContent = 'Consultando a Polícia Civil de MT…';
      try {
        // Busca incremental na listagem estadual. Nunca presume município ausente.
        const initialCount = shown.size;
        let hasMore = false;
        for(let pages = 0; pages < 3; pages++){
          const params = new URLSearchParams({faixaIdadeInicial:'0',faixaIdadeFinal:'0',nome:'',sexo:'',status:'DESAPARECIDO',pagina:String(next),porPagina:'50'});
          const response = await fetch('https://abitus-api.pjc.mt.gov.br/v1/pessoas/aberto/filtro?'+params,{signal:controller.signal,cache:'no-store'});
          if(!response.ok) throw Error();
          const page = await response.json();
          if(!Array.isArray(page.content)) throw Error();
          if(pending !== controller) return;
          page.content.filter(p=>p?.ultimaOcorrencia && !p.ultimaOcorrencia.dtLocalizacao && (!cities.length || cities.some(c=>cityMatch(p,c)))).forEach(append);
          next++;
          hasMore = typeof page.last === 'boolean' ? !page.last : next < page.totalPages;
          if(!hasMore || shown.size > initialCount) break;
        }
        more.hidden = !hasMore;
        status.textContent = shown.size ? '' :
          (hasMore ? 'Nenhuma ficha local nestas páginas.' : 'Nenhuma ficha encontrada para esta consulta.');

      } catch {
        if(pending === controller) {
          status.textContent = 'Não foi possível consultar a API. Tente novamente ou abra o portal oficial.';
          retry.hidden = false;
        }
      } finally { clearTimeout(timer); if(pending===controller) pending=null; }
    }
    more.onclick = retry.onclick = ()=>load(false);
    return {refresh:()=>load(true),reset};
  }

  function missing(){
    if(typeof ResizeObserver !== 'undefined'){
      const preview = byId('missingSection');
      new ResizeObserver(()=>{
        document.documentElement.style.setProperty('--missing-height',preview.offsetHeight+'px');
      }).observe(preview);
    }
    const board = missingList('missing', ['Cuiabá','Várzea Grande']);
    const popup = missingList('popup');
    const dialog = byId('missingDialog');
    byId('openMissingDialog').onclick = ()=>{
      dialog.showModal();
      return popup.refresh();
    };
    dialog.onclose = popup.reset;
    return board.refresh();
  }
  return {missing,cityMatch};
})();
