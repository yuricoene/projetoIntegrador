# MapaSeguro — Mapa de Violência Urbana

Protótipo acadêmico (Projeto Integrador) de um mapa de calor de ocorrências em Cuiabá e
Várzea Grande. **Todas as ocorrências são fictícias**, geradas só para demonstração. A faixa
"Pessoas desaparecidas" usa dados reais e públicos da Polícia Civil de MT.

## Como abrir

O site é estático (HTML, CSS e JavaScript, sem build):

- **No computador:** abra a pasta `MapaSeguro/` no VS Code e use a extensão *Live Server*
  (`http://127.0.0.1:5500`). A localização em tempo real só funciona em HTTPS ou localhost.
- **Publicado:** GitHub Pages com o `index.html` da pasta `MapaSeguro/` na raiz do site.

É preciso internet: MapLibre, SweetAlert2 e deck.gl vêm de CDN, e o mapa vem do OpenFreeMap/OpenStreetMap.

## Estrutura

```
MapaSeguro/
├── index.html            página única (mapa em tela cheia, painéis e gavetas)
├── css/style.css         todo o visual (tema claro e escuro, celular e computador)
├── js/ui.js              componentes de interface (alertas, gavetas, skeleton, sugestões)
├── js/map-config.js      provedor do mapa (vetorial ou raster) — configure aqui
├── js/map-style.js       NOVO: estilo do mapa base (ruas, bairros, rios, pontos de apoio)
├── js/map-features.js    camadas do app: calor, marcadores, círculos, destaque de bairro
├── js/bairros-limites.js NOVO: limite oficial (IBGE) dos bairros do app
├── js/map-trips.js       trajetos ilustrativos animados (deck.gl)
├── js/civic.js           pessoas desaparecidas (Polícia Civil MT)
├── js/rotas.js           NOVO: rotas até um endereço ou comércio, alerta de rota perigosa e navegação
└── js/app.js             lógica do app: dados, filtros, busca, localização, painéis
ferramentas/gerar_bairros.py  NOVO: gera js/bairros-limites.js a partir da malha oficial do IBGE
testes/                   NOVO: testes automáticos do mapa (Playwright)
```

## Rotas e navegação (28/11)

A antiga "Rotas de carro" (entre bairros) virou um painel de **rotas até qualquer endereço,
comércio ou estabelecimento**, partindo da **localização do usuário**, com aviso de rota perigosa
e navegação no estilo do Waze. Abre pelo botão azul ao lado da busca (computador), pelo chip
**Rotas** (celular) ou pela seção **Rotas** do painel.

| O que faz | Como funciona | Onde no código |
| --- | --- | --- |
| **Destino** | Enquanto a pessoa digita, aparecem endereços, comércios e lugares de Cuiabá e Várzea Grande (Photon); Enter faz a busca no Nominatim. Os bairros do app também aparecem. Com o painel aberto e sem destino, tocar no mapa (ou numa delegacia/hospital) escolhe o destino ali. | `campoLugar()` em `js/rotas.js` |
| **Partida** | A localização do usuário (o app liga a localização na hora, se precisar). Tocando em "Sua localização" dá para digitar outro ponto de partida. | `obterOrigem()` |
| **Modos de locomoção** | A linha de ícones do Google Maps: **Melhor, Carro, Moto, Ônibus, A pé e Bicicleta**. O escolhido fica numa pílula azul com o tempo da viagem. "Melhor" = carro, pela opção com menos trechos perigosos. | `MODOS`, `montarModos()` |
| **Rotas** | Valhalla (FOSSGIS), com até 2 alternativas e instruções em português. Se ele falhar, OSRM (FOSSGIS). Moto usa o perfil de moto do Valhalla (ou o de carro, se o serviço não tiver). | `rotasValhalla()`, `rotasOsrm()` |
| **Rota perigosa** | Se algum ponto da rota fica a menos de **500 m** de **7 ou mais** ocorrências (os dois números são ajustáveis em "Ajustar" e ficam salvos no aparelho), a rota é perigosa: o trecho fica vermelho no mapa, com o número de ocorrências, a rua e o bairro. | `analisar()` |
| **Alerta** | "Rota perigosa": diz o raio, o mínimo e o pior trecho (rua e bairro) e pergunta se a pessoa quer **traçar uma rota mais segura**. | `avisarPerigo()` |
| **Rota mais segura** | Primeiro olha as alternativas já calculadas. Se nenhuma serve, calcula as áreas a evitar (os pontos de onde se alcançam 7 ocorrências em 500 m) e pede ao Valhalla um caminho que não passe por elas. A área evitada aparece tracejada. Áreas coladas na partida ou no destino não têm como ser evitadas e o app avisa. | `rotaMaisSegura()`, `areasAEvitar()` |
| **Ônibus** | Não existe serviço aberto com as linhas e horários de Cuiabá (GTFS). O app explica e oferece abrir a rota de ônibus no Google Maps, só com o destino. | `mostrarOnibus()` |
| **Navegação (Iniciar)** | Mapa **inclinado (3D)** com a direção de viagem para cima e a seta perto da base da tela; zoom automático pela velocidade (mais perto devagar, mais longe rápido) e mais perto nas manobras e na chegada; instrução no topo ("Vire à direita na..."), chegada/tempo/distância embaixo, velocímetro e rua atual; voz em português; tela sempre ligada. | `iniciarNavegacao()`, `camera()`, `atualizar()` |
| **Durante a viagem** | Aviso vermelho e por voz antes de um trecho perigoso; saiu da rota → recalcula a partir da posição atual (mantendo as áreas evitadas); arrastar o mapa para de seguir e mostra "Recentralizar" (volta sozinho em 8 s); botões de vista (3D, 2D, norte para cima), voz e "ver a rota inteira". | `avisarAFrente()`, `recalcular()` |
| **Simular** | Percorre a rota sozinho (3× mais rápido), sem GPS: para a apresentação e para testar no computador. | `comecarSimulacao()` |

**Como o Waze se comporta (base da navegação).** Na ajuda do Waze: o mapa tem as vistas 3D, 2D
e Auto; o "Auto zoom" aproxima o mapa quando o carro desacelera e afasta em velocidade; o mapa
gira com a direção da viagem (o "norte para cima" fica desligado por padrão); as instruções têm
voz e uma barra no topo com a seta e o nome da rua; desde 2021 a rota inteira aparece antes de
começar; e ele recalcula quando a pessoa sai do caminho. No APK analisado (`libwaze.so`) a câmera
de navegação tem os tipos 3D, 2D com a direção para cima e 2D com o norte para cima, e as
situações NORMAL, APPROACH (chegando na manobra), ARRIVING (chegando ao destino) e visão geral
(INSPECT_ROUTE / OVERVIEW); ela acompanha o usuário (TRACKING_USER_LOCATION) até um toque no
mapa (IDLE_AFTER_TOUCH). O app segue esse modelo; os valores de zoom e inclinação são do app.
Nenhum código, ícone ou cor do Waze ou do Google foi copiado.

**Serviços e regras de uso.**
- Valhalla e OSRM da [FOSSGIS](https://fossgis.de/arbeitsgruppen/osm-server/nutzungsbedingungen):
  no máximo **1 pedido por segundo** (o app tem uma fila) e sem garantia de funcionamento.
  Para uso real, o ideal é um servidor próprio.
- Busca enquanto digita: [Photon](https://photon.komoot.io) (komoot), com uso moderado (espera
  0,45 s depois da última tecla e só a partir de 3 letras).
- Nominatim: só quando a pessoa confirma a busca (Enter), no máximo 1 por segundo, sem
  autocompletar, conforme a [política de uso do Nominatim](https://operations.osmfoundation.org/policies/nominatim/).
- **RN-G2 (privacidade):** a posição continua sem ser salva. Ela só sai do aparelho quando a
  pessoa pede uma rota (a partida vai para o serviço de rotas) e quando a navegação precisa
  recalcular. O painel avisa isso. O link do ônibus abre o Google Maps sem a posição.

## Bairros (28/11)

O app voltou aos **11 bairros de antes** e às **mesmas ocorrências** (mesma semente do sorteio:
mesmas quantidades, tipos e datas), agora **no lugar certo**. Antes os pontos eram estimados e
10 dos 11 caíam fora do próprio bairro (o Pascoal Ramos estava 14 km a oeste). Hoje cada bairro
fica no centro do seu limite oficial do IBGE (Malha de Bairros do Censo 2022), conferido com o
mapa da cidade; as ocorrências são sorteadas em volta desse ponto, como antes (chave nova
`occurrences_v5`; as antigas são apagadas).

- **CPA**: os conjuntos CPA I a IV ficam no bairro oficial Morada da Serra, então o rótulo e o
  limite são os dele (a busca por "Morada da Serra" também acha o CPA).
- **Verdão**: o IBGE não tem esse bairro (a Arena Pantanal, antigo estádio Verdão, fica em
  Cidade Alta). O rótulo fica na arena e o destaque é uma área aproximada de 900 m.
- Ao buscar ou abrir um bairro, o resto do mapa escurece e o limite do IBGE fica contornado,
  sem consultar nenhum serviço (antes era pedido ao Nominatim).
- O bairro da localização é o que **contém** a posição (quando o bairro tem limite).
- Bairros vizinhos (como Coxipó e Jardim das Palmeiras) não se atropelam na vista da cidade:
  entra primeiro o de mais registros e, aproximando, aparecem todos.

Para gerar de novo os limites: `python ferramentas/gerar_bairros.py neighborhoods_2022.parquet`
(precisa de `geopandas`, `pyarrow`, `shapely` e do `mapshaper`). O arquivo é a malha do IBGE no
formato do pacote [geobr](https://github.com/ipeaGIT/geobr) (IPEA), das
[releases do geobr_prep_data](https://github.com/ipea/geobr_prep_data/releases).

## Mapa no estilo Waze (28/11)

O mapa base deixou de ser uma imagem pronta (tiles raster do OSM) e passou a ser **desenhado
pelo próprio app** a partir de tiles vetoriais do [OpenFreeMap](https://openfreemap.org)
(dados do OpenStreetMap, esquema [OpenMapTiles](https://openmaptiles.org/schema/)). Com isso o
app passou a controlar cada rua, bairro e rótulo. As ideias vieram da análise de como o mapa
do Waze funciona; nenhum código, ícone, cor ou arquivo do Waze foi copiado.

| O que mudou | Como funciona | Onde no código |
| --- | --- | --- |
| **Ruas por hierarquia** | Cada tipo de via (rodovia, avenida, rua, serviço) tem cor própria e uma tabela de largura por zoom: na cidade só as avenidas aparecem; no zoom de rua, todas ficam largas. A borda é desenhada embaixo e o preenchimento em cima, então os cruzamentos se fundem como num app de navegação. Pontes e túneis têm estilo próprio. | `LARGURA`, `camadas()` em `js/map-style.js` |
| **Nomes de ruas e rios** | Escritos ao longo das vias; avenidas em negrito e com prioridade sobre ruas locais. | camadas `ms-nome-via*`, `ms-nome-rio` |
| **Sentido das vias** | Setas de mão única aparecem no zoom de rua e somem onde há nome escrito. | camadas `ms-sentido*` |
| **Bairros** | Os nomes de bairros do OSM aparecem em maiúsculas cinzas. Os 11 bairros do protótipo têm rótulo próprio, com um selo da contagem colorido pela intensidade (mesmas cores da legenda do calor, comparando com a cidade toda). | `renderBairroMarkers()` em `js/app.js` |
| **Destaque do bairro** | Ao buscar um bairro ou abrir o resumo dele, o resto do mapa escurece e o bairro ganha o contorno oficial do IBGE (ver a seção Bairros). | `sincronizarDestaque()`, `MapFeatures.BairroDestaque` |
| **Rua atual** | Com a localização ligada, a barra mostra o nome da rua onde a pessoa está, lido dos tiles já desenhados (nenhuma chamada de rede). | `atualizarRua()`, `MapStyle.ruaEm()` |
| **Delegacias e hospitais** | Pontos de apoio do OSM no mapa; tocar abre um painel com o tipo, quantos registros há a 1 km e os telefones 190, 192 e 193. | camada `ms-apoio`, `showApoio()` |
| **Dia e noite** | A chave sol/lua troca também a paleta inteira do mapa (ruas, áreas, rótulos e ícones). | `PALETAS` em `js/map-style.js` |
| **Bússola** | Aparece só com o mapa girado (dois dedos ou Ctrl + arrastar); um toque volta o norte para cima. | `#btnCompass`, `atualizarBussola()` |
| **Alfinetes por zoom** | Os alfinetes das ocorrências crescem do zoom 14 (menores) ao 16 (tamanho cheio); de muito longe, os rótulos dos bairros somem para não se amontoar. | `atualizarEscalaPinos()` |
| **Camadas do mapa** | Seção nova no painel: liga e desliga nomes, setas, bairros, pontos de apoio, prédios e calor. Um único objeto (`camadas`) descreve o que o mapa mostra e `aplicarCamadas()` deixa o mapa igual a ele. A escolha fica salva no aparelho. | `#secCamadas`, `aplicarCamadas()` |
| **Reserva automática** | Se os tiles vetoriais não carregarem, o app troca sozinho para a imagem raster do OSM (como era antes) e avisa. Calor, alfinetes, filtros e rotas continuam iguais. | `MapStyle.monitorar()` |

O calor, a rota de carro, o destaque e os círculos da localização ficam **abaixo dos nomes das
ruas**, que continuam legíveis por cima.

### Configuração

Em `js/map-config.js`:

- `estilo: 'vetorial'` (padrão) ou `'raster'` (só a imagem do OSM, como antes);
- `vectorUrl` e `glyphsUrl`: fonte vetorial e fontes dos rótulos (OpenFreeMap, sem chave);
- `tileUrl`: imagem raster usada no modo `'raster'` e como reserva.

Com `?debug=1` no endereço, o mapa fica acessível no console como `window.__mapa`.

### Privacidade e serviços externos

- **Tiles do mapa** (OpenFreeMap e, na reserva, OpenStreetMap): como em qualquer mapa online,
  o servidor recebe os pedidos dos pedaços de mapa que estão na tela.
- **Nominatim (OSM):** usado só nas buscas confirmadas (endereço e destino da rota), no
  máximo 1 consulta por segundo. Os limites dos bairros já vêm no app (IBGE): abrir, buscar ou
  destacar um bairro não consulta nenhum serviço.
- **Regra RN-G2:** a posição da pessoa nunca é salva. O bairro atual é calculado no navegador.
  A posição só sai do aparelho para traçar (ou recalcular) uma rota que a pessoa pediu — ver
  "Rotas e navegação".
- O nome da rua atual é lido dos tiles que já estão no aparelho.

### Créditos de dados

Mapa: © [OpenFreeMap](https://openfreemap.org), © [OpenMapTiles](https://www.openmaptiles.org/),
dados © [colaboradores do OpenStreetMap](https://www.openstreetmap.org/copyright).
Bairros: [IBGE](https://www.ibge.gov.br/geociencias/organizacao-do-territorio/malhas-territoriais/),
Malha de Bairros do Censo Demográfico 2022, obtida pelo pacote geobr (IPEA).
Rotas: Valhalla e OSRM (FOSSGIS), com dados do OpenStreetMap. Busca de lugares: Photon (komoot)
e Nominatim (OpenStreetMap).
A atribuição aparece no canto do mapa e deve ser mantida.

O Google Maps serviu só para **conferir visualmente** as posições (um print enviado pelo grupo);
nenhum dado do Google foi copiado para o projeto, porque os termos do Google não permitem.

## Testes

A pasta `testes/` tem 77 verificações num navegador de verdade (Playwright). Elas usam tiles
vetoriais **sintéticos** (uma grade de ruas inventada em volta do Quilombo, gerada por
`gerar_tiles.py`) e respostas simuladas do Nominatim, Photon, Valhalla, OSRM e da Polícia Civil.
Na parte de rotas, as ocorrências são de teste (12 em volta de um foco), e as rotas falsas seguem
a grade de ruas: uma passa pelo foco, a alternativa e o desvio passam longe. O teste confere a
partida pelo GPS, o alerta, a rota mais segura, os ajustes, a navegação 3D/2D, o aviso à frente,
a chegada, o recálculo ao sair da rota, o modo ônibus e a reserva pelo OSRM:

```
cd testes
npm install
npx playwright install chromium
node mapa_test.js
```

As capturas de tela ficam em `testes/capturas/`. Para recriar os tiles de teste:
`pip install mapbox-vector-tile` e `python3 gerar_tiles.py`.

## Aviso

Todos os registros de ocorrência são **fictícios**. O mapa mostra concentração de registros e
não prevê crimes; ele não deve ser usado como fonte real de informação sobre segurança pública.
