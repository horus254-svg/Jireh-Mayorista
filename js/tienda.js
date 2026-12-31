// Presentación del catálogo. Los importes, las existencias y los pedidos siguen en app.js.
const tienda = (() => {
  const el = id => document.getElementById(id);
  const key = "favoritos:" + location.pathname;
  const fav = new Set();
  try { for (const id of JSON.parse(localStorage.getItem(key) || "[]")) fav.add(String(id)); } catch {}
  let cfg = {}, top = new Map(), sugerencia = false;
  const nombres = {fav:"Favoritos", sale:"Ofertas", new:"Novedades", top:"Más vendidos", all:"Catálogo"};
  let categorias=[], claves=new Map();
  function urlCategoria(cat){
    const url=new URL(location.pathname,location.origin);
    if(cat)url.searchParams.set("categoria",claves.get(cat)||generarSlug(cat)||cat);
    return url.href;
  }
  function actualizarEnlace(cat){
    if(!cat && !new URLSearchParams(location.search).has("categoria"))return;
    const url=urlCategoria(cat);
    if(location.href!==url)history.pushState({categoria:cat},"",url);
  }
  // La grilla reserva el alto de la cabecera y del aviso mediante scroll-margin.
  function irAResultados(){
    el("grillaT").scrollIntoView({
      block:"start", inline:"nearest",
      behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"
    });
  }
  function seleccionar(cat,escribir=true){
    clearTimeout(debounceTimer);
    clearTimeout(precioDebounceTimer);
    limpiarFiltros(false);
    el("orden-select").value=estado.orden="relevancia";
    estado.categoria=cat;
    api.modo=cat?"all":"home";
    if(escribir)actualizarEnlace(cat);
    aplicarFiltros();
    if(cat)irAResultados();
    else window.scrollTo(0,0);
    requestAnimationFrame(()=>{
      const activa=fila.querySelector('[aria-current="page"]');
      if(activa)fila.scrollLeft=activa.offsetLeft-fila.offsetLeft-(fila.clientWidth-activa.offsetWidth)/2;
    });
  }
  async function copiar(){
    const url=urlCategoria(estado.categoria);
    try{
      await navigator.clipboard.writeText(url);
      mostrarToast("Enlace de "+estado.categoria+" copiado","success");
    }catch{
      const campo=el("enlaceManual");
      campo.value=url;campo.hidden=false;campo.focus();campo.select();
      mostrarToast("Copiá el enlace seleccionado.","info");
    }
  }
  el("copiarCategoria").onclick=copiar;
  el("compartirCategoria").onclick=async()=>{
    try{await navigator.share({title:estado.categoria,url:urlCategoria(estado.categoria)})}
    catch(e){if(e.name!=="AbortError")copiar()}
  };
  const actualizarFav = () => {
    el("favN").textContent = fav.size || "";
    document.querySelectorAll('[data-view="fav"]').forEach(b=>b.setAttribute("aria-pressed",api.modo==="fav"));
  };
  const alto = () => document.documentElement.style.setProperty("--navbar-h",el("tienda").offsetHeight+"px");
  if(window.ResizeObserver) new ResizeObserver(alto).observe(el("tienda"));
  alto();
  let reloj,indice=0,pausa=false,activas=[],generacion=0;
  const hoy=()=>{
    const fecha=new Date();
    try{
      const partes=new Intl.DateTimeFormat("en-CA",{year:"numeric",month:"2-digit",day:"2-digit",timeZone:cfg.zonaHoraria||"America/Argentina/Buenos_Aires"}).formatToParts(fecha);
      const valor=k=>partes.find(x=>x.type===k).value;
      return [valor("year"),valor("month"),valor("day")].join("-");
    }catch{return fecha.toISOString().slice(0,10)}
  };
  function rotar(delta=0){
    clearInterval(reloj);
    const revision=++generacion;
    const N=activas.length;
    el("campanas").hidden=!N;
    el("controlCampana").hidden=N<2;
    el("hero").hidden=!!N || cfg.portada==="sin" || !(cfg.bannerImagen||cfg.bannerTitulo||cfg.bannerSubtitulo);
    if(!N)return;
    indice=(indice+delta+N)%N;
    const c=activas[indice],foto=el("fotoCampana");

    foto.onerror=()=>{
      if(revision!==generacion)return;
      activas.splice(indice,1);
      rotar();
    };
    foto.onload=()=>{if(revision===generacion) EncuadrePortada.aplicar(foto,c.encuadre)};
    foto.src=c.imagen==="verano"?"img/verano.webp":c.imagen;
    if(foto.complete && foto.naturalWidth)foto.onload();
    el("tituloCampana").textContent=c.titulo||"";
    el("botonCampana").textContent=c.texto||"Ver colección";
    const destino=el("destinoCampana"),principal=c.principal===true;
    el("copyCampana").hidden=principal;
    destino.disabled=principal;
    destino.setAttribute("aria-label",principal?(cfg.nombre||"Banner principal"):[c.titulo,c.texto||"Ver colección",c.categoria].filter(Boolean).join(" · "));
    destino.onclick=principal?null:()=>{
      if(c.categoria)seleccionar(c.categoria);
      else navegar("all");
    };
    el("indiceCampana").textContent=(indice+1)+" / "+N;
    el("pausaCampana").textContent=pausa?"▶":"Ⅱ";
    el("pausaCampana").setAttribute("aria-label",pausa?"Reanudar portadas":"Pausar portadas");
    if(N>1 && !pausa)reloj=setInterval(()=>{
      if(!document.hidden && !document.body.classList.contains("sinPortadaT") && !document.body.classList.contains("modal-open"))rotar(1);
    },6000);
  }
  el("antesCampana").onclick=()=>rotar(-1);
  el("otraCampana").onclick=()=>rotar(1);
  el("pausaCampana").onclick=()=>{pausa=!pausa;rotar()};
  function portada(){
    const fecha=hoy();
    const campañas=cfg.portada==="verano"?[{titulo:"Todo para el verano",imagen:"verano",categoria:"Verano",activa:true}]:cfg.campanasTienda;
    const opciones=categorias;
    activas=[];
    if(!["sin","propia"].includes(cfg.portada) && Array.isArray(campañas)){
      for(const c of campañas){
        if(!c?.activa || (c.desde && c.desde>fecha) || (c.hasta && c.hasta<fecha))continue;
        if(c.imagen!=="verano" && !/^https:\/\//i.test(c.imagen))continue;
        const dest=opciones.find(t=>normalizarBusqueda(t)===normalizarBusqueda(c.categoria));
        if(c.categoria && !dest)continue;
        activas.push({...c,categoria:dest||""});
      }
    }
    const principal=String(cfg.bannerImagen||"").trim();
    if(cfg.portada==="autoPrincipal" && (/^https?:\/\//i.test(principal) || /^\/?img\//.test(principal))){
      activas.unshift({principal:true,imagen:principal});
    }
    indice=0;
    rotar();
    const marca=String(cfg.navbarTexto || cfg.nombre || CONFIG_NEGOCIO.NOMBRE_NEGOCIO || "Catálogo");
    const doble=/^\S+\s+mayorista$/i.test(marca.trim());
    el("subT").textContent=doble?"MAYORISTA":"";
    el("navbar-brand-texto").textContent=doble?marca.trim().split(/\s+/)[0]:marca;
    el("subT").hidden=!doble;
    el("navbar-brand-icono").hidden=!cfg.navbarIcono;
    el("envT").textContent="";
    el("dirT").textContent=cfg.beneficioDireccion || cfg.direccion || "";
    const logo=el("logoLocal"),marcaBtn=el("marcaT");
    marcaBtn.setAttribute("aria-label",marca+" · Inicio");
    const mostrar=ok=>{logo.hidden=!ok;marcaBtn.classList.toggle("conLogo",ok)};
    // Conservar el PNG original de Drive sin parámetros de miniatura.
    const url=urlHttpSegura(cfg.logoTienda);
    if(!url){logo.removeAttribute("src");mostrar(false)}
    else if(logo.getAttribute("src")!==url){
      mostrar(false);
      logo.onload=()=>mostrar(true);
      logo.onerror=()=>mostrar(false);
      logo.src=url;
    }
  }
  function navegar(v){
    if(v==="buscar"){el("search").focus();return;}
    actualizarEnlace("");
    clearTimeout(debounceTimer);
    el("orden-select").value=estado.orden="relevancia";
    limpiarFiltros(false);

    api.modo=v==="inicio"?"home":v;
    aplicarFiltros();
    if(v==="all")irAResultados();
    else window.scrollTo(0,0);
  }
  document.addEventListener("click",e=>{
    const button=e.target.closest("[data-view]");
    if(button) {
      navegar(button.dataset.view);
      if(button.id==="filtrarT" && window.innerWidth<=768) alternarFiltrosMovil(true);
    }
  });
  function cerca(a,b){
    if(a.length<4 || Math.abs(a.length-b.length)>1 || /\d/.test(a)) return false;
    let i=0,j=0,errores=0;
    while(i<a.length && j<b.length){
      if(a[i]===b[j]){i++;j++;continue}
      if(++errores>1)return false;
      if(a.length>=b.length)i++;
      if(b.length>=a.length)j++;
    }
    return errores+a.length-i+b.length-j<=1;
  }
  const fila=el("portadaCats"), atras=el("prevCat"), adelante=el("nextCat");
  function actualizarFlechas(){
    const max=fila.scrollWidth-fila.clientWidth;
    fila.classList.toggle("desplazable",max>1);
    atras.disabled=fila.scrollLeft<=1;
    adelante.disabled=fila.scrollLeft>=max-1;
    atras.hidden=adelante.hidden=max<=1;
  }
  // Capturar en el enlace conserva el clic normal incluso al pulsar la foto.
  let gesto=null, omitirClic=false;
  fila.addEventListener("dragstart",e=>e.preventDefault());
  fila.addEventListener("pointerdown",e=>{
    omitirClic=false;
    if(e.pointerType!=="mouse" || e.button!==0 || fila.scrollWidth<=fila.clientWidth)return;
    const origen=e.target.closest("a") || fila;
    origen.setPointerCapture(e.pointerId);
    gesto={id:e.pointerId,x:e.clientX,inicio:fila.scrollLeft};
  });
  fila.addEventListener("pointermove",e=>{
    if(gesto?.id!==e.pointerId)return;
    const distancia=gesto.x-e.clientX;
    if(!omitirClic && Math.abs(distancia)<6)return;
    omitirClic=true;
    fila.classList.add("arrastrando");
    fila.scrollLeft=gesto.inicio+distancia;
  });
  function soltarFila(e){
    if(!gesto || (e && gesto.id!==e.pointerId))return;
    gesto=null;
    fila.classList.remove("arrastrando");
  }
  for(const evento of ["pointerup","pointercancel","lostpointercapture"])
    fila.addEventListener(evento,soltarFila);
  window.addEventListener("blur",()=>soltarFila());
  fila.addEventListener("click",e=>{
    if(!omitirClic || !e.detail)return;
    omitirClic=false;
    e.preventDefault();
    e.stopPropagation();
  },true);
  function deslizar(sentido){
    const ancho=fila.firstElementChild?.offsetWidth||100;
    const paso=ancho+parseFloat(getComputedStyle(fila).columnGap);
    fila.scrollBy({left:sentido*paso*Math.max(1,Math.floor(fila.clientWidth/paso)),
      behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"});
  }
  atras.onclick=()=>deslizar(-1);
  adelante.onclick=()=>deslizar(1);
  fila.addEventListener("scroll",actualizarFlechas,{passive:true});
  if(window.ResizeObserver)new ResizeObserver(actualizarFlechas).observe(fila);
  else window.addEventListener("resize",actualizarFlechas);
  const api={
    modo:"home",
    seleccionar,actualizarEnlace,urlCategoria,irAResultados,
    desdeParametro(valor){
      return categorias.find(c=>claves.get(c)===valor) || categorias.find(c=>c===valor) ||
        categorias.find(c=>generarSlug(c) && generarSlug(c)===generarSlug(valor));
    },
    config(c){
      cfg=c;
      
      document.documentElement.style.setProperty("--rojo",/^#[0-9a-f]{6}$/i.test(c.acentoTienda)?c.acentoTienda:"#d90422");
      portada();
      if(estado.productos.length){api.categorias();aplicarFiltros()}
    },
    carrito(n){
      el("dockCart").textContent=n?"Carrito · "+n:"Carrito";
      el("minT").textContent=pedidoMinimo>0?"Compra mínima online $"+formatearPrecio(pedidoMinimo):"Sin mínimo de compra";
    },
    categorias(orden){
      top=new Map(estado.productos.filter(p=>Number(p._TOP_TIENDA)>0).map(p=>[String(p.CODIGO),Number(p._TOP_TIENDA)]));
      if(orden){
        categorias=[...new Set(orden.map(p=>String(p.CATEGORIA||"").trim()).filter(Boolean))];
        claves=new Map();
        const usadas=new Set();
        for(const cat of categorias){
          const slug=generarSlug(cat);
          const id=slug && !usadas.has(slug)?slug:"~"+cat;
          claves.set(cat,id);usadas.add(id);
        }
      }
      const caja=el("portadaCats");
      caja.replaceChildren();
      const fotos=new Map();
      for(const p of estado.productos){
        const clave=String(p.CATEGORIA||"").trim();
        if(clave && !fotos.has(clave) && urlHttpSegura(p.IMAGEN))fotos.set(clave,p);
      }
      for(const cat of categorias){
        const p=fotos.get(cat);
        const boton=document.createElement("a");
        boton.href=urlCategoria(cat);
        boton.dataset.cat=cat;
        const foto=document.createElement("span");
        foto.textContent=cat[0];
        const propia=urlHttpSegura(cfg.imagenesCategoria?.[cat]);
        if(propia || p){
          const img=new Image();
          img.alt="";
          img.loading="lazy";
          img.decoding="async";
          const automatica=p?imgOptimizada(urlHttpSegura(p.IMAGEN),200):"";
          let reintentar=!!(propia && automatica);
          img.onerror=()=>{
            foto.classList.remove("propia");
            if(reintentar){reintentar=false;img.src=automatica;}
            else foto.textContent=cat[0];
          };
          if(propia) foto.classList.add("propia");
          img.src=propia?imgOptimizada(propia,240):automatica;
          foto.replaceChildren(img);
        }
        boton.append(foto,cat.toLowerCase());
        boton.onclick=e=>{
          if(e.button || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey)return;
          e.preventDefault();
          seleccionar(cat);
        };
        caja.append(boton);
      }
      requestAnimationFrame(actualizarFlechas);
      portada();
    },
    filtrar(lista){
      const ranking=lista.filter(p=>top.has(String(p.CODIGO))).sort((a,b)=>top.get(String(a.CODIGO))-top.get(String(b.CODIGO)));
      const topBtn=document.querySelector('[data-view="top"]');
      topBtn.hidden=!ranking.length;
      api.destacados=0;
      if(api.modo==="home" && ranking.length && !estado.categoria && !estado.busqueda && estado.precioMin===null && estado.precioMax===null && estado.orden==="relevancia"){
        const cuatro=ranking.slice(0,4);
        api.destacados=cuatro.length;
        return cuatro.concat(lista.filter(p=>!cuatro.includes(p)));
      }
      if(api.modo==="top")return ranking;
      if(api.modo==="fav")return lista.filter(p=>fav.has(String(p.CODIGO)));
      if(api.modo==="new")return lista.filter(p=>p._esNuevo);
      if(api.modo==="sale")return lista.filter(p=>String(p.OFERTA).trim().toUpperCase()==="SI"||normalizarBusqueda(p.CATEGORIA).trim()==="ofertas");
      return lista;
    },
    buscar(lista,terms){
      const exacta=lista.filter(p=>terms.every(t=>p._busqueda.includes(t)));
      sugerencia=!exacta.length;
      if(!sugerencia)return exacta;
      return lista.filter(p=>terms.every(t=>p._busqueda.includes(t)||p._busqueda.split(/\s+/).some(w=>cerca(t,w)||w.endsWith("s")&&cerca(t,w.slice(0,-1)))));
    },
    titulo(){
      const inicio=api.modo==="home" && !estado.categoria && !estado.busqueda && estado.precioMin===null && estado.precioMax===null && (!estado.orden||estado.orden==="relevancia");
      document.body.classList.toggle("interiorT",!inicio);
      // Las categorías y Ver todos conservan la portada y los filtros del catálogo.
      document.body.classList.toggle("sinPortadaT",!inicio && !estado.categoria && api.modo!=="all");
      el("tituloT").textContent=estado.busqueda?(sugerencia?"Resultados similares":"Resultados"):estado.categoria||nombres[api.modo]||(api.destacados?"Más vendidos":"Catálogo");
      el("filtrarT").hidden=!inicio || !api.destacados;
      el("tituloT").nextElementSibling.dataset.view=api.destacados?"top":"all";
      el("tituloT").nextElementSibling.hidden=api.modo==="all"&&!estado.categoria&&!estado.busqueda;
      el("tituloT").nextElementSibling.textContent=api.destacados?"Ver todos →":inicio?"Filtrar y ordenar":"Ver todos →";
      const vacio=api.modo==="fav"&&!fav.size;
      el("sin-resultados").querySelector("h5").textContent=vacio?"Todavía no tenés favoritos":"No encontramos productos";
      el("sin-resultados").querySelector("p").textContent=vacio?"Tocá el corazón en una ficha para guardarla en este dispositivo.":"Probá con otra palabra o elegí otra categoría.";
      for(const a of fila.children){
        if(a.dataset.cat===estado.categoria)a.setAttribute("aria-current","page");
        else a.removeAttribute("aria-current");
      }
      el("copiarCategoria").hidden=!estado.categoria;
      el("compartirCategoria").hidden=!estado.categoria || typeof navigator.share!=="function";
      el("enlaceManual").hidden=true;
      actualizarFav();
    },
    corazon(p){
      return '<button class="corazon" type="button" data-action="favorito" aria-label="Favorito: '+escapeHtml(p.PRODUCTO)+'" aria-pressed="'+fav.has(String(p.CODIGO))+'">'+document.querySelector('[data-view="fav"] svg').outerHTML+'</button>';
    },
    favorito(id,b){
      if(fav.has(id))fav.delete(id);else fav.add(id);
      try{localStorage.setItem(key,JSON.stringify([...fav]))}catch{mostrarToast("Favoritos disponibles solo durante esta visita.")}
      b.setAttribute("aria-pressed",fav.has(id));
      actualizarFav();
      if(api.modo==="fav") aplicarFiltros();
    },
    aviso(t){el("avisoT").textContent=t;el("avisoT").hidden=false},
  };
  return api;
})();
