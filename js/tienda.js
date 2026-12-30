// Presentación del catálogo. Los importes, las existencias y los pedidos siguen en app.js.
const tienda = (() => {
  const el = id => document.getElementById(id);
  const key = "favoritos:" + location.pathname;
  const fav = new Set();
  try { for (const id of JSON.parse(localStorage.getItem(key) || "[]")) fav.add(String(id)); } catch {}
  let cfg = {}, top = new Map(), sugerencia = false;
  const nombres = {fav:"Favoritos", sale:"Ofertas", new:"Novedades", top:"Más vendidos", all:"Catálogo"};
  const chips = () => Array.from(el("categoria-chips").querySelectorAll("[data-cat]"));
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
    const N=activas.length;
    el("campanas").hidden=!N;
    el("controlCampana").hidden=N<2;
    el("hero").hidden=!!N || cfg.portada==="sin" || !(cfg.bannerImagen||cfg.bannerTitulo||cfg.bannerSubtitulo);
    if(!N)return;
    indice=(indice+delta+N)%N;
    const c=activas[indice],foto=el("fotoCampana");
    const revision=++generacion;
    foto.onerror=()=>{
      if(revision!==generacion)return;
      activas.splice(indice,1);rotar();
    };
    foto.src=c.imagen==="verano"?"img/verano.webp":c.imagen;
    el("tituloCampana").textContent=c.titulo||"";
    el("botonCampana").textContent=c.texto||"Ver colección";
    el("destinoCampana").setAttribute("aria-label",[c.titulo,c.texto||"Ver colección",c.categoria].filter(Boolean).join(" · "));
    el("destinoCampana").onclick=()=>{
      const destino=chips().find(b=>b.dataset.cat===c.categoria);
      if(c.categoria && destino){limpiarFiltros(false);destino.click()}
      else navegar("all");
    };
    el("indiceCampana").textContent=(indice+1)+" / "+N;
    el("pausaCampana").textContent=pausa?"▶":"Ⅱ";
    el("pausaCampana").setAttribute("aria-label",pausa?"Reanudar portadas":"Pausar portadas");
    if(N>1 && !pausa)reloj=setInterval(()=>{
      if(!document.hidden && !document.body.classList.contains("interiorT") && !document.body.classList.contains("modal-open"))rotar(1);
    },6000);
  }
  el("antesCampana").onclick=()=>rotar(-1);
  el("otraCampana").onclick=()=>rotar(1);
  el("pausaCampana").onclick=()=>{pausa=!pausa;rotar()};
  function portada(){
    const fecha=hoy();
    const campañas=cfg.portada==="verano"?[{titulo:"Todo para el verano",imagen:"verano",categoria:"Verano",activa:true}]:cfg.campanasTienda;
    const opciones=chips().map(b=>b.dataset.cat);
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
    indice=0;
    rotar();
    const marca=String(cfg.navbarTexto || cfg.nombre || CONFIG_NEGOCIO.NOMBRE_NEGOCIO || "Catálogo");
    const doble=/^jireh mayorista$/i.test(marca.trim());
    el("navbar-brand-texto").textContent=doble?marca.split(" ")[0]:marca;
    el("subT").hidden=!doble;
    el("navbar-brand-icono").hidden=!cfg.navbarIcono;
    el("envT").textContent="";
    el("dirT").textContent=cfg.beneficioDireccion || cfg.direccion || "";
    const logo=el("logoLocal"),marcaBtn=el("marcaT");
    marcaBtn.setAttribute("aria-label",marca+" · Inicio");
    const mostrar=ok=>{logo.hidden=!ok;marcaBtn.classList.toggle("conLogo",ok)};
    const url=imgOptimizada(urlHttpSegura(cfg.logoTienda),480);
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
    if(v==="cats"){
      const box=el("sidebar-categorias");
      box.hidden=!box.hidden;
      document.querySelector('[data-view="cats"].menuT').setAttribute("aria-expanded",!box.hidden);
      if(!box.hidden) (box.querySelector(".active")||box.querySelector("button"))?.focus();
      return;
    }
    api.cerrar();
    clearTimeout(debounceTimer);
    el("orden-select").value=estado.orden="relevancia";
    limpiarFiltros(false);

    api.modo=v==="inicio"?"home":v;
    aplicarFiltros();
    window.scrollTo(0,0);
  }
  document.addEventListener("click",e=>{
    const button=e.target.closest("[data-view]");
    if(button) {
      navegar(button.dataset.view);
      if(button.id==="filtrarT" && window.innerWidth<=768) alternarFiltrosMovil(true);
    }
    else if(!e.target.closest("#sidebar-categorias")) api.cerrar();
  });
  document.addEventListener("keydown",e=>{if(e.key==="Escape") api.cerrar()});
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
    atras.disabled=fila.scrollLeft<=1;
    adelante.disabled=fila.scrollLeft>=max-1;
    atras.hidden=adelante.hidden=max<=1;
  }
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
    cerrar(){el("sidebar-categorias").hidden=true;el("tienda").querySelector(".menuT").setAttribute("aria-expanded","false")},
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
    categorias(){
      top=new Map(estado.productos.filter(p=>Number(p._TOP_TIENDA)>0).map(p=>[String(p.CODIGO),Number(p._TOP_TIENDA)]));
      const lista=chips().filter(b=>b.dataset.cat);
      const caja=el("portadaCats");
      caja.replaceChildren();
      for(const b of lista){
        const cat=b.dataset.cat;
        const url=cfg.imagenesCategoria?.[cat];
        b.querySelector("img")?.remove();
        if(typeof url==="string" && /^https:\/\//i.test(url)){
          const icon=new Image();
          icon.alt="";
          icon.loading="lazy";
          icon.onerror=()=>icon.remove();
          icon.src=imgOptimizada(url,96);
          b.prepend(icon);
        }
      }
      // El orden configurado solo determina la prioridad. Cada categoría con stock conserva su acceso.
      const fotos=new Map();
      for(const p of estado.productos){
        const clave=String(p.CATEGORIA||"").trim();
        if(clave && !fotos.has(clave) && urlHttpSegura(p.IMAGEN))fotos.set(clave,p);
      }
      for(const b of lista){
        const cat=b.dataset.cat;
        const p=fotos.get(cat);
        const boton=document.createElement("button");
        boton.type="button";
        const foto=document.createElement("span");
        foto.textContent=cat[0];
        const propia=b.querySelector("img")?.src;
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
        boton.onclick=()=>{limpiarFiltros(false);b.click();window.scrollTo(0,0)};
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
      el("tituloT").textContent=estado.busqueda?(sugerencia?"Resultados similares":"Resultados"):estado.categoria||nombres[api.modo]||(api.destacados?"Más vendidos":"Catálogo");
      el("filtrarT").hidden=!inicio || !api.destacados;
      el("tituloT").nextElementSibling.dataset.view=api.destacados?"top":"all";
      el("tituloT").nextElementSibling.hidden=api.modo==="all"&&!estado.categoria&&!estado.busqueda;
      el("tituloT").nextElementSibling.textContent=api.destacados?"Ver todos →":inicio?"Filtrar y ordenar":"Ver todos →";
      const vacio=api.modo==="fav"&&!fav.size;
      el("sin-resultados").querySelector("h5").textContent=vacio?"Todavía no tenés favoritos":"No encontramos productos";
      el("sin-resultados").querySelector("p").textContent=vacio?"Tocá el corazón en una ficha para guardarla en este dispositivo.":"Probá con otra palabra o elegí otra categoría.";
      chips().forEach(b=>b.classList.toggle("active",b.dataset.cat===estado.categoria));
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
