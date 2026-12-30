/* =========================================================
   CONFIG
========================================================= */

// Monto mínimo para poder enviar un pedido (configurable desde el panel admin)
let pedidoMinimo = 100000;

// Nombres de empresas de transporte que el negocio NO trabaja (ya
// normalizados), cargados desde Configuración. El cliente no puede
// escribir ninguno de estos en el campo "Transporte" del carrito.
let transportesNoDisponibles = [];

/**
 * Normaliza texto para comparar transportes ignorando mayúsculas,
 * acentos, y espacios de más — así "Vía Cargo", "via cargo" y
 * "VIA  CARGO" se consideran el mismo texto. Debe coincidir
 * exactamente con normalizarTextoTransporte() del backend.
 */
function normalizarTextoTransporte(texto){
    return String(texto || "")
        .trim()
        .toLowerCase()
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .replace(/\s+/g, " ");
}

// API_URL viene de config.js (window.CONFIG_NEGOCIO.API_URL), que ya se
// carga con <script src="config.js"> antes que este archivo en el HTML.
// Sin valor de respaldo a propósito: si config.js no define API_URL,
// este catálogo no tiene forma de saber a qué backend pertenece, así
// que no debe intentar hablar con el de otra instalación.
let API_URL = "";
// Solo para LECTURAS del catálogo (Worker de Cloudflare con caché). Los pedidos y
// todo lo que escribe siguen yendo a API_URL (Apps Script).
let API_URL_LECTURA = "";

/**
 * Reemplazo de fetch() para las llamadas al backend, con timeout
 * automático y reintentos seguros — quien navega este catálogo lo hace
 * casi siempre desde el celular, con conexiones bastante más
 * inestables que las de una PC en el local. Sin esto, un corte
 * momentáneo dejaba al cliente mirando el cartel de "cargando" sin
 * límite de tiempo.
 *
 * - LECTURAS (cargar el catálogo, la configuración del negocio, las
 *   imágenes): se reintentan solas 1 vez si fallan — no tienen
 *   ningún efecto secundario.
 * - MUTACIONES (enviar un pedido): NO se reintentan solas — si el
 *   pedido ya había llegado al servidor y solo se perdió la
 *   respuesta, reintentar a ciegas podría duplicarlo. Solo se les
 *   pone un límite de tiempo para fallar rápido y avisar con
 *   claridad, en vez de dejar al cliente esperando para siempre sin
 *   saber si su pedido se mandó o no.
 */
async function fetchAPI(url, opciones = {}, config = {}) {
  const esLectura = !opciones.method || opciones.method === "GET";
  const timeoutMs = config.timeoutMs || (esLectura ? 10000 : 20000);
  const maxIntentos = esLectura ? (config.reintentos ?? 2) : 1;

  let ultimoError;
  for (let intento = 1; intento <= maxIntentos; intento++) {
    const controlador = new AbortController();
    const timer = setTimeout(() => controlador.abort(), timeoutMs);
    try {
      const respuesta = await fetch(url, { ...opciones, signal: controlador.signal });
      clearTimeout(timer);
      return respuesta;
    } catch (error) {
      clearTimeout(timer);
      ultimoError = error;
      if (!esLectura || intento === maxIntentos) throw ultimoError;
      await new Promise(r => setTimeout(r, 400 * intento));
    }
  }
  throw ultimoError;
}

/* =========================================================
   AVISO AUTOMÁTICO DE ERRORES A SOPORTE
   Errores de JavaScript de la página y pedidos que no se pudieron
   enviar se avisan solos (action=reportarErrorCatalogo; el servidor
   los agrupa y tiene tope diario). No se manda ningún dato personal
   del cliente: solo página, navegador, pantalla y el error.
========================================================= */
const _registroErroresCatalogo = [];
const _erroresCatalogoAvisados = new Set();
// Ruido: red caída, extensiones, y código que inyectan los navegadores
// internos de apps (Instagram, Facebook, TikTok, WeChat…) — no son
// fallas del sitio y el cliente no ve nada.
const _RUIDO_CATALOGO = /ResizeObserver loop|^Script error\.?$|AbortError|aborted|Failed to fetch|NetworkError|Load failed|Network request failed|chrome-extension:|moz-extension:|safari-extension:|webkit-masked-url|_AutofillCallbackHandler|webkit\.messageHandlers|__gCrWeb|instantSearchSDKJSBridge|WeixinJSBridge|zaloJSV2|TTNativeBridge|FBNavigation|fbq is not defined|__firefox__|SymBrowser_|ucbrowser|_pcmBridgeCallbackHandler|vivoNewsDetailPage|getReadModeExtract|feedNativeBridge/i;

function _anotarErrorCatalogo(mensaje, origen, pila){
    _registroErroresCatalogo.push({
        hora: new Date().toLocaleTimeString("es-AR", { hour12: false }),
        mensaje: String(mensaje || "").slice(0, 500), origen: String(origen || "").slice(0, 200), pila: String(pila || "").slice(0, 1200)
    });
    if(_registroErroresCatalogo.length > 10) _registroErroresCatalogo.shift();
}

function avisarErrorASoporte(titulo, descripcion, extra){
    try{
        if(!API_URL || !navigator.onLine) return;
        const clave = String(titulo).slice(0, 160);
        if(_erroresCatalogoAvisados.has(clave) || _erroresCatalogoAvisados.size >= 4) return;
        _erroresCatalogoAvisados.add(clave);
        const contexto = Object.assign({
            pagina: location.pathname + location.search.replace(/[?&](dni|tel|telefono|nombre)=[^&]*/gi, ""),
            navegador: navigator.userAgent,
            pantalla: window.innerWidth + "×" + window.innerHeight,
            productosEnCarrito: (typeof estado !== "undefined" && estado.carrito) ? estado.carrito.length : "",
            versionCatalogo: typeof VERSION_CATALOGO !== "undefined" ? VERSION_CATALOGO : ""
        }, extra || {});
        fetch(API_URL, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify({ action: "reportarErrorCatalogo", titulo: clave, descripcion: descripcion || "", contexto, errores: _registroErroresCatalogo.slice(-6) }),
            keepalive: true
        }).catch(()=>{});
    }catch(e){ /* nunca molestar al cliente por esto */ }
}

function _esErrorDelSitio(archivo, pila){
    const propio = (u) => !!u && u.indexOf(location.origin) === 0 && /\.js(\?|#|:|$)/i.test(u);
    if(propio(archivo)) return true;
    // Error lanzado dentro de una función del sitio aunque el archivo venga vacío
    const enPila = String(pila || "").match(/https?:\/\/[^\s)]+\.js/gi) || [];
    return enPila.some(propio);
}

window.addEventListener("error", (e) => {
    if(!e || (e.target && e.target !== window && !e.error)) return; // imágenes que no cargan: no es código
    const msg = e.message || (e.error && e.error.message) || "Error";
    const origen = (e.filename ? e.filename.split("/").pop() : "") + (e.lineno ? ":" + e.lineno + ":" + (e.colno || 0) : "");
    if(_RUIDO_CATALOGO.test(msg) || _RUIDO_CATALOGO.test(e.filename || "")) return;
    _anotarErrorCatalogo(msg, origen, e.error && e.error.stack);
    // Solo se avisa si el error viene de un archivo .js del propio sitio.
    // Lo que inyectan las apps (Instagram, Facebook, Chrome de iPhone…)
    // llega sin archivo, o como si fuera la línea 1 del HTML: no es del sitio.
    if(!_esErrorDelSitio(e.filename, e.error && e.error.stack)) return;
    setTimeout(() => avisarErrorASoporte(msg, "Error de JavaScript en el catálogo."), 3000);
}, true);

window.addEventListener("unhandledrejection", (e) => {
    const r = e && e.reason;
    const msg = (r && (r.message || String(r))) || "Promesa rechazada";
    if(_RUIDO_CATALOGO.test(msg)) return;
    _anotarErrorCatalogo(msg, "", r && r.stack);
    if(!_esErrorDelSitio("", r && r.stack)) return;
    setTimeout(() => avisarErrorASoporte(msg, "Promesa rechazada en el catálogo."), 3000);
});

// Esta página sí necesita productos + configuración: se piden juntos al
// Worker en un solo pedido (ver obtenerInicioCatalogo en config.js).
if (typeof window !== "undefined") window.VEEK_PEDIR_INICIO = true;

async function cargarConfigCliente() {
  if (typeof cargarConfigNegocio === "function") {
    await cargarConfigNegocio(); // de config.js — resuelve config.json y trae el resto de Sheets
  }
  if (typeof CONFIG_NEGOCIO !== "undefined" && CONFIG_NEGOCIO.API_URL) {
    API_URL = CONFIG_NEGOCIO.API_URL;
    API_URL_LECTURA = CONFIG_NEGOCIO.API_URL_LECTURA || CONFIG_NEGOCIO.API_URL;
  } else {
    console.error("No se pudo obtener la API URL (falta config.js o config.json) — este catálogo no puede conectarse a ningún backend.");
  }
}

// Cantidad de productos (los últimos agregados en la hoja de Sheets)
// que se consideran "recién agregados" y se destacan en el catálogo.
const CANTIDAD_PRODUCTOS_NUEVOS = 8;

// Versión de la página pública (se ve en la consola y viaja en los informes de error)
const VERSION_CATALOGO = "3.2.4";
try{ console.info("[catálogo] versión " + VERSION_CATALOGO); }catch(e){}

// Días que dura el cartel "Nuevo" desde que se agregó el producto (FECHA_ALTA).
const DIAS_PRODUCTO_NUEVO = 7;

const PLACEHOLDER_IMG = "data:image/svg+xml;base64," + btoa(
    "<svg xmlns='http://www.w3.org/2000/svg' width='400' height='400'>" +
    "<rect width='100%' height='100%' fill='#eef1f6'/>" +
    "<text x='50%' y='50%' font-size='20' text-anchor='middle' fill='#94a3b8' font-family='sans-serif' dy='.3em'>Sin imagen</text>" +
    "</svg>"
);

/**
 * Lee el carrito guardado en el navegador de forma defensiva: el
 * localStorage lo puede editar cualquiera (o quedar corrupto de una
 * versión anterior), así que se valida cada ítem. Un JSON roto ya no
 * deja la página en blanco. Igual, el servidor debe recalcular
 * precios y stock al guardar el pedido — esto es solo higiene local.
 */
function leerCarritoGuardado(){
    try{
        const crudo = JSON.parse(localStorage.getItem("carrito") || "[]");
        if(!Array.isArray(crudo)) return [];
        return crudo
            .filter(it => it && typeof it === "object" && it.CODIGO !== undefined)
            .map(it => ({
                ...it,
                cantidad: Math.max(1, Math.min(100000, parseInt(it.cantidad, 10) || 1)),
                PRECIO: Math.max(0, Number(it.PRECIO) || 0)
            }))
            .slice(0, 300);
    }catch(e){
        return [];
    }
}

const estado = {
    productos: [],
    productosVisibles: [],
    carrito: leerCarritoGuardado(),
    busqueda: "",
    categoria: "",
    precioMin: null,
    precioMax: null,
    orden: "relevancia",
    cupon: null          // { codigo, tipo, valor, minimo, etiqueta } — se valida en el servidor al enviar
};

// Número de WhatsApp usado por el botón flotante y por el checkout.
// Se sobreescribe con el valor de Sheets en aplicarApariencia(); este
// es solo el valor por defecto mientras carga o si falla la conexión.
// (El respaldo sale de config.json → "whatsapp", el archivo del cliente.)
let whatsappNumero = "";

// Promesa de la carga de configuración (se asigna más abajo, al llamar
// aplicarApariencia()). checkoutWhatsapp() la espera antes de armar el
// link de WhatsApp, para nunca mandar el pedido al número de respaldo
// por una carrera entre el clic del cliente y la respuesta del backend.
let apariencaCargadaPromise = null;

// Nombre del negocio, para el encabezado del PDF del catálogo. Se
// sobreescribe con el valor de Sheets en aplicarApariencia().
let nombreNegocio = "Catálogo";

let qvProductoActual = null;
let qvColorSeleccionado = null; // color de la imagen elegida en el Quick View (si tiene galería)
let qvGaleriaActual = []; // galería de imágenes/colores del producto actualmente abierto en el Quick View
let debounceTimer = null;
let precioDebounceTimer = null;

/* =========================================================
   HELPERS
========================================================= */

function escapeHtml(str){
    return String(str ?? "").replace(/[&<>"']/g, c => ({
        "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
    }[c]));
}

function formatearPrecio(valor){
    return Number(valor || 0).toLocaleString("es-AR");
}

/** Solo permite http(s); cualquier otro esquema (javascript:, data:) se descarta */
function urlHttpSegura(url){
    const u = String(url || "").trim();
    return /^https?:\/\//i.test(u) ? u : "";
}

/** Minúsculas y sin acentos, para buscar "camion" y encontrar "Camión" */
function normalizarBusqueda(texto){
    return String(texto || "")
        .toLowerCase()
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/** true si el producto tiene un precio con el que se puede comprar (v2.8.2) */
function tienePrecio(p){
    return Number(p && p.PRECIO) > 0;
}

/** true si el producto se vende por caja con un precio de caja cargado (v2.8.2) */
function seVendePorCaja(p){
    return Number(p && p.UNIDADES_POR_CAJA) > 0 && Number(p && p.PRECIO_CAJA) > 0;
}

/**
 * Unidades de este código que quedan para UNA línea del carrito: el stock
 * menos lo que ya tienen las OTRAS líneas del mismo producto (otro color,
 * suelto vs. caja). Antes cada línea se comparaba sola contra el stock y
 * entre todas podían pasarse (v2.8.2).
 */
function disponibleParaLinea(item){
    const stock = Number(String(item.STOCK ?? "").trim()) || 0;
    const otras = estado.carrito
        .filter(p => p !== item && String(p.CODIGO) === String(item.CODIGO))
        .reduce((acc, p) => acc + (Number(p.cantidad) || 0), 0);
    return Math.max(0, stock - otras);
}

/** Paso de cantidad de una línea: 1 suelto, o las unidades de la caja */
function pasoDeLinea(item){
    return item && item._esCaja ? Math.max(1, Number(item.UNIDADES_POR_CAJA) || 1) : 1;
}

function obtenerEstadoStock(stock){

    const n = Number(String(stock ?? "").trim());

    if(isNaN(n)) return null;

    if(n <= 0) return { texto: "Sin stock", clase: "stock-agotado" };

    return n < 5
        ? { texto: "Últimas Unidades", clase: "stock-bajo" }
        : { texto: "Disponible", clase: "stock-ok" };
}

/* =========================================================
   TOASTS
========================================================= */

/** Celular: muestra/oculta "Ordenar" y "Precio" (en pantallas grandes siempre se ven) */
function alternarFiltrosMovil(forzar){
    const cont = document.getElementById("filtros-extra");
    const btn = document.getElementById("btn-filtros-movil");
    if(!cont || !btn) return;
    const abrir = forzar !== undefined ? forzar : !cont.classList.contains("abierto");
    cont.classList.toggle("abierto", abrir);
    btn.setAttribute("aria-expanded", abrir ? "true" : "false");
}

function mostrarToast(mensaje, tipo, duracionMs){

    const cont = document.getElementById("toast-container");

    // Con el carrito abierto (o en el celular) se muestra un solo aviso
    // a la vez: apilados tapan los campos del formulario.
    const maxVisibles = (document.body.classList.contains("modal-open") || window.innerWidth < 576) ? 1 : 3;
    const actuales = [...cont.querySelectorAll(".app-toast:not(.saliendo)")];
    actuales.slice(0, Math.max(0, actuales.length - maxVisibles + 1)).forEach(viejo => {
        viejo.classList.add("saliendo");
        viejo.classList.remove("show");
        setTimeout(() => viejo.remove(), 300);
    });

    const el = document.createElement("div");
    el.className = "app-toast " + (tipo || "info");
    el.textContent = mensaje;

    cont.appendChild(el);

    requestAnimationFrame(()=> el.classList.add("show"));

    setTimeout(()=>{
        el.classList.remove("show");
        setTimeout(()=> el.remove(), 300);
    }, duracionMs || (tipo === "error" ? 4500 : 2600));
}

/* =========================================================
   CARGA DE PRODUCTOS
========================================================= */

function mostrarSkeleton(n){

    n = n || 8;

    const cont = document.getElementById("productos");

    let html = "";

    for(let i=0;i<n;i++){
        html += `
        <div class="col-6 col-lg-4 col-xl-3 mb-3 mb-sm-4">
            <div class="skeleton-card">
                <div class="skeleton-img"></div>
                <div class="skeleton-line w-80"></div>
                <div class="skeleton-line w-60"></div>
            </div>
        </div>`;
    }

    cont.innerHTML = html;

    document.getElementById("resultados-info").textContent = "";
    document.getElementById("sin-resultados").classList.add("d-none");
}

/**
 * Las imágenes subidas desde el panel se sirven desde
 * lh3.googleusercontent.com/d/ID en su tamaño ORIGINAL (fotos de varios
 * MB). En el celular, bajar decenas de esas por datos móviles es lo que
 * más tarda. Google permite pedir la misma imagen ya redimensionada
 * agregando "=wANCHO" — se aplica solo a esas URLs; cualquier otra URL
 * (o una que ya tenga tamaño) se devuelve igual.
 */
function imgOptimizada(url, ancho){
    let u = String(url || "");
    if(u.indexOf("lh3.googleusercontent.com/d/") === -1) return u;
    u = u.replace(/=w\d+$/, ""); // si ya venía redimensionada (ej. desde el Quick View), se parte de la original
    if(u.indexOf("=") !== -1) return u; // ya tiene otro parámetro de tamaño propio
    return u + "=w" + ancho;
}

const CLAVE_CACHE_CATALOGO = "catalogo_cache_v1";

function leerCatalogoLocal(){
    try{
        const c = JSON.parse(localStorage.getItem(CLAVE_CACHE_CATALOGO) || "null");
        return c && Array.isArray(c.productos) && c.productos.length ? c.productos : null;
    }catch(e){ return null; }
}

function guardarCatalogoLocal(productos){
    try{ localStorage.setItem(CLAVE_CACHE_CATALOGO, JSON.stringify({ t: Date.now(), productos })); }
    catch(e){ /* sin espacio o modo privado: se ignora */ }
}

/** Quita la pantalla de carga (el gato) — se puede llamar más de una vez */
function quitarPantallaCarga(){
    const cat = document.getElementById("loadingCat");
    if(cat && !cat.dataset.saliendo){
        cat.dataset.saliendo = "1";
        cat.style.opacity = "0";
        setTimeout(() => cat.remove(), 500);
    }
}

/** El catálogo no cargó: mensaje con botón para reintentar (v2.8.2) */
function mostrarErrorCatalogo(){
    const cont = document.getElementById("productos");
    if(!cont) return;
    cont.innerHTML = `
        <div class="col-12 text-center py-5">
            <p class="mb-3">No pudimos cargar el catálogo. Revisá tu conexión.</p>
            <button type="button" class="btn btn-primary" id="btn-reintentar-catalogo">Reintentar</button>
        </div>`;
    const info = document.getElementById("resultados-info");
    if(info) info.textContent = "";
    document.getElementById("btn-reintentar-catalogo")?.addEventListener("click", () => cargarProductos());
}

async function cargarProductos(){

    // v2.8.2: la pantalla de carga tapa la página como mucho 6 segundos;
    // después se ven las tarjetas "esqueleto" mientras termina de cargar.
    // Antes, en una primera visita con el servidor lento, el cliente
    // quedaba mirando la animación hasta que llegaba el catálogo entero.
    const limitePantallaCarga = setTimeout(quitarPantallaCarga, 6000);

    // Si ya visitó antes, se muestra al instante el último catálogo
    // guardado y se actualiza en segundo plano (así no espera al servidor).
    const previo = leerCatalogoLocal();
    if(previo){
        if(!estado.productos.length) procesarProductos(previo);
        // Ya hay algo para mostrar: se quita la pantalla de carga al instante
        quitarPantallaCarga();
    }else{
        mostrarSkeleton();
    }

    try{

        // Apps Script en frío puede tardar más de 10 s; cortar antes solo
        // descartaba una respuesta que estaba por llegar. 30 s y 1 reintento.
        // Primero, lo que ya trajo el pedido combinado "inicio" (si hay Worker).
        const inicio = typeof obtenerInicioCatalogo === "function" ? await obtenerInicioCatalogo() : null;
        let data = inicio && inicio.productos && Array.isArray(inicio.productos.productos) ? inicio.productos : null;
        if(!data){
            // 25 s y 1 reintento contra el Worker; si falla, directo a Apps Script (v2.8.2)
            try{
                const res = await fetchAPI(API_URL_LECTURA + "?action=productos", {}, { timeoutMs: 25000, reintentos: 1 });
                data = await res.json();
            }catch(errLectura){
                if(!API_URL || API_URL === API_URL_LECTURA) throw errLectura;
                const res2 = await fetchAPI(API_URL + "?action=productos", {}, { timeoutMs: 30000, reintentos: 0 });
                data = await res2.json();
            }
        }

        if(!data || data.success === false || !Array.isArray(data.productos)){
            throw new Error("Respuesta inválida del catálogo");
        }

        document.getElementById("avisoT").hidden=true;
        guardarCatalogoLocal(data.productos);
        procesarProductos(data.productos);

    }catch(err){

        console.error(err);

        if(previo) tienda.aviso("No pudimos actualizar el catálogo. Estás viendo la última copia guardada.");
        if(!previo){
            mostrarErrorCatalogo();
            mostrarToast("No pudimos cargar el catálogo. Revisá tu conexión y volvé a intentar.", "error");
        }

    } finally {

        // Ocultar el loading cat al terminar — con o sin error
        clearTimeout(limitePantallaCarga);
        quitarPantallaCarga();
    }
}

function procesarProductos(listaProductos){

        const productosConStock = (listaProductos || [])
            .filter(p => Number(String(p.STOCK).trim()) > 0);

        // "Nuevo" = los últimos N productos agregados a la hoja de Sheets, es
        // decir, los de las filas más abajo (el backend manda _FILA).
        // No se usa el orden del catálogo: ese sigue la columna ORDEN, que
        // cambia al reordenar y deja a los productos pegados a mano en Sheets
        // (sin ORDEN) después de los cargados desde el panel. Tampoco se
        // descuenta antes el stock: si el último agregado está sin stock, no
        // le pasa el cartel a uno más viejo; simplemente no se ve.
        const codigosNuevos = new Set();
        let conFila = (listaProductos || []).filter(p => Number(p._FILA) > 0);
        // El cartel dura DIAS_PRODUCTO_NUEVO días desde que se agregó el
        // producto (columna FECHA_ALTA). Un producto sin fecha es viejo. Si el
        // backend todavía no manda esa columna, solo rige el criterio de filas.
        if((listaProductos || []).some(p => p.FECHA_ALTA !== undefined)){
            const ahora = Date.now();
            const limite = ahora - DIAS_PRODUCTO_NUEVO * 24 * 60 * 60 * 1000;
            conFila = conFila.filter(p => {
                const t = new Date(p.FECHA_ALTA).getTime();
                return isFinite(t) && t >= limite && t <= ahora + 24 * 60 * 60 * 1000;
            });
        }
        if(conFila.length){
            conFila
                .sort((a, b) => Number(b._FILA) - Number(a._FILA))
                .slice(0, CANTIDAD_PRODUCTOS_NUEVOS)
                .filter(p => Number(String(p.STOCK).trim()) > 0)
                .forEach(p => codigosNuevos.add(String(p.CODIGO)));
        } else if(!listaProductos.some(p => p.FECHA_ALTA !== undefined || Number(p._FILA)>0)){
            // Backend sin actualizar (no manda _FILA): comportamiento anterior.
            productosConStock
                .slice(-CANTIDAD_PRODUCTOS_NUEVOS)
                .forEach(p => codigosNuevos.add(String(p.CODIGO)));
        }

        estado.productos = productosConStock
        .map(p => ({
            ...p,
            _esNuevo: codigosNuevos.has(String(p.CODIGO)),
            // Índice de búsqueda precalculado una sola vez (nombre, código, categoría)
            _busqueda: normalizarBusqueda([p.PRODUCTO, p.CODIGO, p.CATEGORIA, p.SUBCATEGORIA].join(" "))
        }))
        .sort((a,b)=>{

            const esDestacadaA = String(a.DESTACADO || "").trim().toUpperCase() === "SI";
            const esDestacadaB = String(b.DESTACADO || "").trim().toUpperCase() === "SI";

            if(esDestacadaA !== esDestacadaB) return esDestacadaA ? -1 : 1;

            // Entre no-destacados, los recién agregados van primero
            // (Array.sort es estable, así que dentro de cada grupo se
            // conserva el orden original de la hoja).
            if(a._esNuevo !== b._esNuevo) return a._esNuevo ? -1 : 1;

            return 0;
        });

        // El servidor entrega el orden del panel antes de destacar novedades.
        renderChips(productosConStock);
        tienda.categorias();
        aplicarFiltros();
}

/* =========================================================
   CATEGORÍAS (CHIPS)
========================================================= */

function renderChips(ordenCatalogo){

    const categorias = [...new Set(
        ordenCatalogo
        .map(p => String(p.CATEGORIA || "").trim())
        .filter(Boolean)
    )];

    const cont = document.getElementById("categoria-chips");

    let html = `<button type="button" class="chip active" data-cat="">Todas</button>`;

    categorias.forEach(cat=>{
        html += `<button type="button" class="chip" data-cat="${escapeHtml(cat)}">${escapeHtml(cat)}</button>`;
    });

    cont.innerHTML = html;
}

function limpiarFiltros(render=true){
    tienda.modo = "all";

    estado.categoria = "";
    estado.busqueda = "";
    estado.precioMin = null;
    estado.precioMax = null;

    document.getElementById("search").value = "";
    document.getElementById("search-clear").classList.remove("visible");

    document.getElementById("precio-min").value = "";
    document.getElementById("precio-max").value = "";
    document.getElementById("precio-clear").classList.remove("visible");

    document.querySelectorAll("#categoria-chips .chip").forEach(c => c.classList.remove("active"));

    const todas = document.querySelector('#categoria-chips .chip[data-cat=""]');
    if(todas) todas.classList.add("active");

    if(render) aplicarFiltros();
}

/* =========================================================
   FILTRO DE PRECIO (rango mín/máx)
========================================================= */

function filtrarPorPrecio(){

    clearTimeout(precioDebounceTimer);

    precioDebounceTimer = setTimeout(()=>{

        const minVal = document.getElementById("precio-min").value;
        const maxVal = document.getElementById("precio-max").value;

        estado.precioMin = minVal !== "" ? Number(minVal) : null;
        estado.precioMax = maxVal !== "" ? Number(maxVal) : null;

        const hayFiltro = estado.precioMin !== null || estado.precioMax !== null;
        document.getElementById("precio-clear").classList.toggle("visible", hayFiltro);

        aplicarFiltros();

    }, 300);
}

function limpiarFiltroPrecio(){

    document.getElementById("precio-min").value = "";
    document.getElementById("precio-max").value = "";
    document.getElementById("precio-clear").classList.remove("visible");

    estado.precioMin = null;
    estado.precioMax = null;

    aplicarFiltros();
}

/* =========================================================
   FILTRADO (BÚSQUEDA + CATEGORÍA COMBINADOS)
========================================================= */

/**
 * Celular: el botón "Ordenar y filtrar" dice qué está aplicado
 * (orden elegido y rango de precio) y se resalta, así se nota aunque
 * el panel esté cerrado.
 */
function actualizarBotonFiltrosMovil(){
    const btn = document.getElementById("btn-filtros-movil");
    const detalle = document.getElementById("btn-filtros-detalle");
    if(!btn || !detalle) return;
    const partes = [];
    const sel = document.getElementById("orden-select");
    if(sel && sel.value && sel.value !== "relevancia"){
        const opt = sel.options[sel.selectedIndex];
        if(opt) partes.push(opt.textContent.trim());
    }
    const min = estado.precioMin, max = estado.precioMax;
    if(min !== null && min !== undefined && max !== null && max !== undefined) partes.push(`$${formatearPrecio(min)} a $${formatearPrecio(max)}`);
    else if(min !== null && min !== undefined) partes.push(`desde $${formatearPrecio(min)}`);
    else if(max !== null && max !== undefined) partes.push(`hasta $${formatearPrecio(max)}`);
    detalle.textContent = partes.join(" · ");
    btn.classList.toggle("activo", partes.length > 0);
}

function aplicarFiltros(){

    actualizarBotonFiltrosMovil();

    let lista = tienda.filtrar(estado.productos);

    if(estado.categoria){
        lista = lista.filter(p => String(p.CATEGORIA || "").trim() === estado.categoria);
    }

    if(estado.busqueda){
        const terminos = normalizarBusqueda(estado.busqueda).split(/\s+/).filter(Boolean);
        lista = tienda.buscar(lista, terminos);
    }

    if(estado.precioMin !== null){
        lista = lista.filter(p => Number(p.PRECIO) >= estado.precioMin);
    }

    if(estado.precioMax !== null){
        lista = lista.filter(p => Number(p.PRECIO) <= estado.precioMax);
    }

    tienda.titulo();
    lista = ordenarLista(lista);

    // Se guarda la lista visible actual, para que el botón de descarga
    // de PDF siempre tome exactamente lo que se está mostrando en pantalla.
    estado.productosVisibles = lista;

    mostrarProductos(lista);
}

/* =========================================================
   ORDEN DE RESULTADOS
========================================================= */

/**
 * Aplica el criterio de orden elegido sobre una copia de la lista
 * (nunca sobre estado.productos directamente, para no perder el
 * orden original de "destacados primero" con el que llega del server).
 */
function ordenarLista(lista){

    const criterio = estado.orden || "relevancia";

    if(criterio === "relevancia") return lista;

    const copia = [...lista];

    switch(criterio){

        case "precio-asc":
            copia.sort((a,b) => Number(a.PRECIO) - Number(b.PRECIO));
            break;

        case "precio-desc":
            copia.sort((a,b) => Number(b.PRECIO) - Number(a.PRECIO));
            break;

        case "nombre-asc":
            copia.sort((a,b) => String(a.PRODUCTO || "").localeCompare(String(b.PRODUCTO || ""), "es", { sensitivity: "base" }));
            break;

        case "nombre-desc":
            copia.sort((a,b) => String(b.PRODUCTO || "").localeCompare(String(a.PRODUCTO || ""), "es", { sensitivity: "base" }));
            break;
    }

    return copia;
}

function ordenarProductos(){

    const select = document.getElementById("orden-select");
    estado.orden = select ? select.value : "relevancia";

    aplicarFiltros();
}

function buscarProductos(){

    clearTimeout(debounceTimer);

    debounceTimer = setTimeout(()=>{

        const texto = document.getElementById("search").value.toLowerCase().trim();

        estado.busqueda = texto;
        if(texto){tienda.modo="all";window.scrollTo(0,0);}

        document.getElementById("search-clear").classList.toggle("visible", texto.length > 0);

        aplicarFiltros();

    }, 250);
}

function limpiarBusqueda(){

    document.getElementById("search").value = "";

    estado.busqueda = "";

    document.getElementById("search-clear").classList.remove("visible");

    aplicarFiltros();
}

/* =========================================================
   RENDER DE PRODUCTOS
========================================================= */

let _renderGenCatalogo = 0; // evita que un render viejo (todavía completando sus tandas) escriba encima de uno más nuevo — mismo problema que ya resolvimos en el buscador de Productos del panel

function mostrarProductos(lista){

    const container = document.getElementById("productos");
    const sinResultados = document.getElementById("sin-resultados");
    const info = document.getElementById("resultados-info");

    const miGen = ++_renderGenCatalogo;

    if(lista.length === 0){

        container.innerHTML = "";
        sinResultados.classList.remove("d-none");
        info.textContent = "";
        document.getElementById("cargar-mas")?.classList.add("d-none");

        return;
    }

    sinResultados.classList.add("d-none");

    info.textContent = lista.length === 1
        ? "1 producto encontrado"
        : `${lista.length} productos encontrados`;

    const tarjetaHtml = p => {

        const codigo = escapeHtml(p.CODIGO);
        const nombre = escapeHtml(p.PRODUCTO);
        const categoria = escapeHtml(p.CATEGORIA);
        const imagen = escapeHtml(imgOptimizada(urlHttpSegura(p.IMAGEN), 480));

        // Enlace rastreable a la ficha estática (/producto/CODIGO-slug/). Para el
        // cliente se sigue abriendo el Quick View (ver el listener de clic más
        // abajo, que cancela la navegación); para bots y "abrir en pestaña nueva"
        // es un <a href> normal.
        const href = escapeHtml(urlEstaticaProducto(p));

        const stock = obtenerEstadoStock(p.STOCK);

        return `
        <div class="col-6 col-lg-4 col-xl-3 mb-3 mb-sm-4">

            <div class="card-product h-100" data-code="${codigo}" data-action="quickview">

                ${String(p.DESTACADO || "").trim().toUpperCase() === "SI"
                    ? `<div class="ribbon-destacado">Destacado</div>`
                    : (p._esNuevo ? `<div class="ribbon-nuevo">Nuevo</div>` : "")}

                ${String(p.OFERTA || "").trim().toUpperCase() === "SI" ? `<div class="ribbon-oferta">Oferta</div>` : ""}

                ${tienda.corazon(p)}
                <div class="card-img-wrap">
                    <a href="${href}" class="card-link" data-action="quickview" tabindex="-1" aria-hidden="true">
                        <img
                            src="${imagen}"
                            alt="${nombre}"
                            loading="lazy"
                            decoding="async"
                            onerror="this.onerror=null;this.src='${PLACEHOLDER_IMG}'">
                    </a>
                </div>

                <div class="ticket-perf"></div>

                <div class="card-body-custom">

                    <small>${categoria}</small>

                    <h5><a href="${href}" class="card-link" data-action="quickview">${nombre}</a></h5>

                    ${tienePrecio(p)
                        ? `<div class="price">$${formatearPrecio(p.PRECIO)}</div>`
                        : `<div class="price price-consultar">Precio a consultar</div>`}

                    ${stock ? `<div class="stock-badge ${stock.clase}">${stock.texto}</div>` : ""}

                    ${tienePrecio(p) && seVendePorCaja(p) ? `
                    <div class="caja-oferta">
                        📦 Por caja (${p.UNIDADES_POR_CAJA} uds): <b>$${formatearPrecio(p.PRECIO_CAJA)}</b>
                        <button type="button" class="btn-caja" data-action="agregar-caja">Agregar caja</button>
                    </div>` : ""}

                    ${tienePrecio(p) ? `
                    <div class="qty-stepper">
                        <button type="button" class="qty-btn" data-action="qty-minus" aria-label="Restar">−</button>
                        <input type="number" class="qty-input" data-role="qty" value="1" min="1" inputmode="numeric" aria-label="Cantidad">
                        <button type="button" class="qty-btn" data-action="qty-plus" aria-label="Sumar">+</button>
                    </div>

                    <button type="button" class="btn btn-primary" data-action="agregar">
                        ＋ Agregar al carrito
                    </button>` : `
                    <button type="button" class="btn btn-success" data-action="consultar-precio">
                        💬 Consultar precio
                    </button>`}

                </div>

            </div>

        </div>`;
    };

    // Se muestran de a POR_PAGINA productos: el resto se agrega solo
    // cuando el cliente se acerca al final de la grilla (o toca
    // "Ver más"). En el celular evita armar cientos de tarjetas y
    // descargar sus fotos de entrada.
    const POR_PAGINA = 40;
    let mostrados = 0;

    const cargarMas = document.getElementById("cargar-mas");
    const cargarMasBtn = document.getElementById("cargar-mas-btn");
    const cargarMasTxt = document.getElementById("cargar-mas-txt");

    if (_observadorCargarMas) { _observadorCargarMas.disconnect(); _observadorCargarMas = null; }

    const actualizarPie = () => {
        if (!cargarMas) return;
        const quedan = lista.length - mostrados;
        cargarMas.classList.toggle("d-none", quedan <= 0);
        if (cargarMasTxt) cargarMasTxt.textContent = `Mostrando ${mostrados} de ${lista.length}`;
        if (cargarMasBtn) cargarMasBtn.textContent = `Ver ${Math.min(POR_PAGINA, quedan)} más`;
    };

    const agregarPagina = () => {
        if (miGen !== _renderGenCatalogo || mostrados >= lista.length) return;
        const fin = Math.min(mostrados + POR_PAGINA, lista.length);
        const html = lista.slice(mostrados, fin).map((p,i)=>
            (tienda.destacados && mostrados+i===tienda.destacados ? '<h2 class="col-12 subT">Catálogo</h2>' : '')+tarjetaHtml(p)).join("");
        if (mostrados === 0) {
            container.innerHTML = html;
        } else {
            container.insertAdjacentHTML("beforeend", html);
        }
        mostrados = fin;
        actualizarPie();
        if (mostrados >= lista.length && _observadorCargarMas) {
            _observadorCargarMas.disconnect();
            _observadorCargarMas = null;
        }
    };

    agregarPagina();

    if (cargarMasBtn) cargarMasBtn.onclick = agregarPagina;

    if (mostrados < lista.length && cargarMas && "IntersectionObserver" in window) {
        _observadorCargarMas = new IntersectionObserver(entradas => {
            if (entradas.some(en => en.isIntersecting)) agregarPagina();
        }, { rootMargin: "900px 0px" });
        _observadorCargarMas.observe(cargarMas);
    }
}

let _observadorCargarMas = null;

/* Delegación de eventos en la grilla de productos */
document.getElementById("productos").addEventListener("click", function(e){

    if(e.target.tagName === "INPUT") return;

    const actionEl = e.target.closest("[data-action]");
    if(!actionEl) return;

    // Enlaces <a href> de la tarjeta: clic normal → Quick View (sin navegar);
    // Ctrl/Cmd/Shift/Alt + clic → el navegador abre la ficha estática como siempre.
    if(actionEl.tagName === "A"){
        if(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button > 0) return;
        e.preventDefault();
    }

    const card = actionEl.closest(".card-product");
    if(!card) return;

    const codigo = card.dataset.code;
    const producto = estado.productos.find(p => String(p.CODIGO) === codigo);
    const qtyInput = card.querySelector('[data-role="qty"]');

    switch(actionEl.dataset.action){

        case "favorito": tienda.favorito(codigo,actionEl); break;
        case "qty-plus":
            const stockMax = Number(String(producto.STOCK ?? "").trim()) || 0;
            const qtyActual = parseInt(qtyInput.value) || 1;
            qtyInput.value = stockMax > 0 ? Math.min(stockMax, qtyActual + 1) : qtyActual + 1;
            break;

        case "qty-minus":
            qtyInput.value = Math.max(1, (parseInt(qtyInput.value) || 1) - 1);
            break;

        case "agregar":
            agregarAlCarrito(producto, parseInt(qtyInput.value) || 1);
            qtyInput.value = 1;
            break;

        case "agregar-caja":
            agregarCajaAlCarrito(producto);
            break;

        case "consultar-precio":
            consultarPrecioPorWhatsapp(producto);
            break;

        case "quickview":
            abrirQuickView(producto);
            break;
    }
});

/* Delegación de clics en los chips de categoría */
document.getElementById("categoria-chips").addEventListener("click", function(e){

    const btn = e.target.closest(".chip");
    if(!btn) return;

    document.querySelectorAll("#categoria-chips .chip").forEach(c => c.classList.remove("active"));
    btn.classList.add("active");

    tienda.modo="all";
    estado.categoria = btn.dataset.cat || "";
    tienda.cerrar();
    window.scrollTo(0,0);
    aplicarFiltros();
});

/* =========================================================
   VISTA RÁPIDA
========================================================= */

function cambiarQtyInput(id, delta){

    const el = document.getElementById(id);
    const stockDisponible = qvProductoActual
        ? Number(String(qvProductoActual.STOCK ?? "").trim()) || 0
        : 0;
    const nuevo = (parseInt(el.value) || 1) + delta;
    el.value = Math.max(1, stockDisponible > 0 ? Math.min(stockDisponible, nuevo) : nuevo);
}

/**
 * Arma la galería de imágenes de un producto a partir de las columnas
 * de la hoja de Sheets:
 *   - IMAGEN: imagen principal (obligatoria). Si existe COLOR, se toma
 *     como el color de esa imagen principal.
 *   - IMAGENES: columna opcional con imágenes adicionales, cada una
 *     con su color, separadas por coma. Formato de cada entrada:
 *         URL_IMAGEN|Nombre del color
 *     El color es opcional (si se omite, esa miniatura no agrega
 *     característica de color al pedido). Ejemplo de celda:
 *         https://.../rojo.jpg|Rojo, https://.../azul.jpg|Azul
 *
 * Devuelve un array de { url, color }, sin URLs vacías ni duplicadas.
 */
function parsearGaleriaProducto(producto){

    const galeria = [];
    const vistos = new Set();

    const agregar = (url, color) => {
        url = String(url || "").trim();
        if(!url || vistos.has(url)) return;
        vistos.add(url);
        galeria.push({ url, color: String(color || "").trim() });
    };

    agregar(producto.IMAGEN, producto.COLOR);

    const extra = String(producto.IMAGENES || "").trim();
    if(extra){
        extra.split(",").forEach(entrada => {
            const [url, color] = entrada.split("|");
            agregar(url, color);
        });
    }

    return galeria;
}

/**
 * Dibuja la imagen grande + las miniaturas del Quick View. Si el
 * producto tiene una sola imagen, oculta la fila de miniaturas.
 * Al hacer clic en una miniatura, esa imagen pasa a mostrarse en
 * grande y, si tiene un color asociado, ese color queda seleccionado
 * para agregarse como característica del pedido.
 */
function renderGaleriaQuickView(producto){

    const img = document.getElementById("qv-imagen");
    const thumbsWrap = document.getElementById("qv-thumbs");
    const colorWrap = document.getElementById("qv-color-actual");
    const colorNombreEl = document.getElementById("qv-color-actual-nombre");

    const galeria = parsearGaleriaProducto(producto);
    qvGaleriaActual = galeria;

    const seleccionarImagen = (index) => {

        const item = galeria[index] || { url: producto.IMAGEN || "", color: "" };

        img.src = imgOptimizada(item.url, 900);
        img.alt = producto.PRODUCTO || "";
        img.onerror = function(){ this.onerror = null; this.src = PLACEHOLDER_IMG; };

        qvColorSeleccionado = item.color || null;

        if(qvColorSeleccionado){
            colorNombreEl.textContent = qvColorSeleccionado;
            colorWrap.classList.remove("d-none");
        }else{
            colorWrap.classList.add("d-none");
        }

        thumbsWrap.querySelectorAll(".qv-thumb").forEach((el, i) => {
            el.classList.toggle("active", i === index);
        });
    };

    if(galeria.length <= 1){
        thumbsWrap.innerHTML = "";
    }else{
        thumbsWrap.innerHTML = galeria.map((item, i) => `
            <button
                type="button"
                class="qv-thumb"
                data-index="${i}"
                aria-label="${item.color ? "Ver color " + escapeHtml(item.color) : "Ver imagen " + (i + 1)}"
                title="${escapeHtml(item.color || "")}">
                <img src="${escapeHtml(urlHttpSegura(item.url))}" alt="${escapeHtml(item.color || producto.PRODUCTO || "")}" loading="lazy"
                    onerror="this.onerror=null;this.src='${PLACEHOLDER_IMG}'">
            </button>
        `).join("");
    }

    seleccionarImagen(0);
}

// Delegación de clics en las miniaturas del Quick View
document.getElementById("qv-thumbs").addEventListener("click", function(e){

    const btn = e.target.closest(".qv-thumb");
    if(!btn) return;

    const index = parseInt(btn.dataset.index, 10);
    if(isNaN(index) || !qvGaleriaActual || !qvGaleriaActual[index]) return;

    const item = qvGaleriaActual[index];
    const img = document.getElementById("qv-imagen");
    const colorWrap = document.getElementById("qv-color-actual");
    const colorNombreEl = document.getElementById("qv-color-actual-nombre");

    img.src = item.url;
    qvColorSeleccionado = item.color || null;

    if(qvColorSeleccionado){
        colorNombreEl.textContent = qvColorSeleccionado;
        colorWrap.classList.remove("d-none");
    }else{
        colorWrap.classList.add("d-none");
    }

    this.querySelectorAll(".qv-thumb").forEach((el, i) => {
        el.classList.toggle("active", i === index);
    });
});

/**
 * Características que se muestran en el detalle (solo las que tienen dato).
 * Mismas columnas que usan las fichas estáticas (scripts/generar-seo.js).
 */
function caracteristicasProducto(producto){
    const t = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
    const filas = [
        ["Marca", t(producto.MARCA)],
        ["Material", t(producto.MATERIAL)],
        ["Medidas", t(producto.MEDIDAS)],
        ["Contenido", t(producto.CONTENIDO)],
        ["Edad recomendada", t(producto.EDAD)]
    ];
    const colores = coloresProducto(producto);
    if(colores.length > 1) filas.push(["Colores", colores.join(", ")]);
    const unidades = Number(producto.UNIDADES_POR_CAJA) || 0;
    if(unidades > 0) filas.push(["Caja", unidades + " unidades"]);
    return filas.filter(([, v]) => v);
}

/** Colores del producto: COLOR (foto principal) + los de IMAGENES ("url|color, …"), sin repetir. */
function coloresProducto(producto){
    const lista = [];
    const agregar = (c) => {
        c = String(c || "").trim();
        if(c && !lista.some(x => x.toLowerCase() === c.toLowerCase())) lista.push(c);
    };
    agregar(producto.COLOR);
    String(producto.IMAGENES || "").split(",").forEach(par => agregar(par.split("|")[1]));
    return lista;
}

/** GTIN (código de barras EAN/UPC) si el código del producto es uno válido. */
function gtinProducto(codigo){
    const c = String(codigo ?? "").trim();
    if(!/^(\d{8}|\d{12,14})$/.test(c)) return "";
    const d = c.split("").map(Number);
    const verificador = d.pop();
    const suma = d.reverse().reduce((s, x, i) => s + x * (i % 2 === 0 ? 3 : 1), 0);
    return (10 - suma % 10) % 10 === verificador ? c : "";
}

function abrirQuickView(producto, actualizarUrl){

    if(!producto) return;

    if(actualizarUrl === undefined) actualizarUrl = true;

    qvProductoActual = producto;

    document.getElementById("qv-titulo").textContent = producto.PRODUCTO;

    renderGaleriaQuickView(producto);

    document.getElementById("qv-categoria").textContent = producto.CATEGORIA || "";
    document.getElementById("qv-precio").textContent = tienePrecio(producto) ? "$" + formatearPrecio(producto.PRECIO) : "Precio a consultar";
    // v2.8.2: sin precio, el botón consulta por WhatsApp en vez de agregar a $0
    {
        const btnQv = document.getElementById("qv-agregar");
        const stepperQv = document.getElementById("qv-cantidad")?.closest(".qty-stepper");
        if(btnQv) btnQv.textContent = tienePrecio(producto) ? "＋ Agregar al carrito" : "💬 Consultar precio por WhatsApp";
        if(stepperQv) stepperQv.classList.toggle("d-none", !tienePrecio(producto));
    }

    const descripcionEl = document.getElementById("qv-descripcion");
    let descripcion = String(producto.DESCRIPCION || "").trim();
    // Si la "descripción" es solo el nombre repetido, no se muestra (ya está en el título)
    const soloNombre = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9áéíóúñü]+/g, " ").trim();
    if(soloNombre(descripcion) === soloNombre(producto.PRODUCTO)) descripcion = "";
    descripcionEl.textContent = descripcion;
    descripcionEl.classList.toggle("d-none", !descripcion);

    const caracteristicasEl = document.getElementById("qv-caracteristicas");
    if(caracteristicasEl){
        const filas = caracteristicasProducto(producto);
        caracteristicasEl.innerHTML = filas.map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`).join("");
        caracteristicasEl.classList.toggle("d-none", !filas.length);
    }

    const stockEl = document.getElementById("qv-stock");
    const stock = obtenerEstadoStock(producto.STOCK);

    if(stock){
        stockEl.textContent = stock.texto;
        stockEl.className = "stock-badge " + stock.clase;
        stockEl.classList.remove("d-none");
    }else{
        stockEl.classList.add("d-none");
    }

    document.getElementById("qv-cantidad").value = 1;

    renderRelacionados(producto);

    if(actualizarUrl) actualizarURLProducto(producto);

    const modal = bootstrap.Modal.getOrCreateInstance(document.getElementById("quickViewModal"));
    modal.show();
}

/**
 * Muestra hasta 8 productos de la misma categoría (con stock) en el
 * Quick View, para incentivar que el cliente agregue más de un
 * producto al pedido antes de cerrar el modal. Si la categoría no
 * tiene más productos, la sección se oculta directamente.
 *
 * Para que sea realmente útil (y no siempre los mismos 8 primeros
 * de la categoría), se prioriza la misma subcategoría cuando existe
 * y, dentro de cada grupo, el orden se mezcla en cada apertura.
 */
function renderRelacionados(producto){

    const wrap = document.getElementById("qv-relacionados-wrap");
    const cont = document.getElementById("qv-relacionados");
    if(!wrap || !cont) return;

    const categoria = String(producto.CATEGORIA || "").trim();
    const subcategoria = String(producto.SUBCATEGORIA || "").trim();

    const codigosEnCarrito = new Set(estado.carrito.map(p => String(p.CODIGO)));

    const candidatos = categoria
        ? estado.productos.filter(p =>
            String(p.CATEGORIA || "").trim() === categoria &&
            String(p.CODIGO) !== String(producto.CODIGO) &&
            !codigosEnCarrito.has(String(p.CODIGO)) &&
            (Number(String(p.STOCK ?? "").trim()) || 0) > 0
          )
        : [];

    // Mezcla aleatoria (Fisher-Yates) para no repetir siempre el mismo orden.
    const mezclar = (arr) => {
        const copia = arr.slice();
        for(let i = copia.length - 1; i > 0; i--){
            const j = Math.floor(Math.random() * (i + 1));
            [copia[i], copia[j]] = [copia[j], copia[i]];
        }
        return copia;
    };

    let relacionados;
    if(subcategoria){
        const mismaSub = mezclar(candidatos.filter(p => String(p.SUBCATEGORIA || "").trim() === subcategoria));
        const otraSub = mezclar(candidatos.filter(p => String(p.SUBCATEGORIA || "").trim() !== subcategoria));
        relacionados = [...mismaSub, ...otraSub].slice(0, 8);
    }else{
        relacionados = mezclar(candidatos).slice(0, 8);
    }

    if(relacionados.length === 0){
        wrap.classList.add("d-none");
        cont.innerHTML = "";
        return;
    }

    cont.innerHTML = relacionados.map(p => `
        <button
            type="button"
            class="qv-relacionado-card"
            data-code="${escapeHtml(p.CODIGO)}"
            aria-label="Ver ${escapeHtml(p.PRODUCTO)}">
            <img
                src="${escapeHtml(imgOptimizada(urlHttpSegura(p.IMAGEN), 240))}"
                alt="${escapeHtml(p.PRODUCTO)}"
                loading="lazy"
                decoding="async"
                onerror="this.onerror=null;this.src='${PLACEHOLDER_IMG}'">
            <span class="qv-relacionado-nombre">${escapeHtml(p.PRODUCTO)}</span>
            <span class="qv-relacionado-precio">$${formatearPrecio(p.PRECIO)}</span>
        </button>
    `).join("");

    wrap.classList.remove("d-none");
}

// Al hacer click en un producto relacionado, se abre su propio Quick
// View — reemplaza al actual sin cerrar el modal, así el cliente
// puede seguir explorando la categoría sin perder el lugar.
document.getElementById("qv-relacionados").addEventListener("click", function(e){

    const card = e.target.closest(".qv-relacionado-card");
    if(!card) return;

    const codigo = card.dataset.code;
    const producto = estado.productos.find(p => String(p.CODIGO) === String(codigo));
    if(producto) abrirQuickView(producto);
});

/* =========================================================
   URL POR PRODUCTO (para que Google pueda indexar cada uno)

   Cada vez que se abre el Quick View de un producto, se agrega
   ?producto=CODIGO-slug a la URL con history.pushState (sin recargar
   la página), y se actualizan <title>, <meta name="description"> y
   <link rel="canonical">. Al cerrar el modal, se vuelve a la URL base.

   Esto también habilita "deep links": si alguien entra directo a
   tuweb.com/?producto=123-nombre, el Quick View de ese producto se
   abre solo al cargar — así Googlebot (que sí ejecuta JS) puede
   rastrear y renderizar el contenido de esa URL puntual.

   OJO: esto por sí solo no hace que Google "descubra" las URLs de
   producto. Para que las indexe hace falta que existan enlaces
   rastreables hacia ellas (o un sitemap.xml con esas URLs). Si querés,
   te ayudo a generar ese sitemap aparte.
========================================================= */

let urlBase = null;
let metaOriginal = null;

function generarSlug(texto){
    return String(texto || "")
        .trim()
        .toLowerCase()
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
}

/**
 * Segmento de URL de la ficha estática: <CODIGO codificado>[-slug].
 * DEBE coincidir con segmentoProducto() de scripts/seo-comun.js (lo usan el
 * generador de fichas y el sitemap): si cambia uno, cambiar el otro.
 */
function segmentoProductoURL(producto){
    const codigo = String(producto.CODIGO == null ? "" : producto.CODIGO).trim().replace(/[\/\\]+/g, "-");
    const slug = generarSlug(producto.PRODUCTO);
    return encodeURIComponent(codigo) + (slug ? "-" + slug : "");
}

/** Base pública del sitio (con "/" final): config.json/Sheets, o la URL actual como último recurso. */
function baseSitioURL(){
    const configurada = (typeof CONFIG_NEGOCIO !== "undefined" && CONFIG_NEGOCIO && CONFIG_NEGOCIO.URL_SITIO) || "";
    if(configurada) return configurada.replace(/\/*$/, "/");
    return urlBase || window.location.href.split("?")[0].split("#")[0];
}

/** URL canónica de la ficha estática de un producto (/producto/CODIGO-slug/). */
function urlEstaticaProducto(producto){
    return baseSitioURL() + "producto/" + segmentoProductoURL(producto) + "/";
}

function actualizarURLProducto(producto){

    if(!producto) return;

    if(!urlBase){
        urlBase = window.location.href.split("?")[0].split("#")[0];
    }

    if(!metaOriginal){
        const metaDescActual = document.querySelector('meta[name="description"]');
        metaOriginal = {
            title: document.title,
            description: metaDescActual ? metaDescActual.getAttribute("content") : ""
        };
    }

    const slug = generarSlug(producto.PRODUCTO);
    const codigo = encodeURIComponent(producto.CODIGO);
    const nuevaUrl = urlBase + "?producto=" + codigo + (slug ? "-" + slug : "");
    // El canonical NO apunta a nuevaUrl (la URL con ?producto=... que
    // ve el usuario en la SPA), sino a la página estática generada por
    // scripts/generar-seo.js en /producto/CODIGO-slug/ — esa es la que
    // se lista en sitemap.xml y la que conviene que Google indexe como
    // "la" URL de este producto, para no generar contenido duplicado
    // entre las dos versiones.
    const urlCanonicaEstatica = urlEstaticaProducto(producto);
    const tituloProducto = producto.PRODUCTO + (nombreNegocio ? " | " + nombreNegocio : "");
    const descripcionCorta = String(producto.DESCRIPCION || producto.PRODUCTO || "").slice(0, 160);
    const imagenProducto = producto.IMAGEN || "";

    document.title = tituloProducto;

    setMetaTag('meta[name="description"]', "name", "description", descripcionCorta);
    setMetaTag('link[rel="canonical"]', "rel", "canonical", urlCanonicaEstatica, "href");

    // Open Graph — WhatsApp/Facebook no ejecutan JS, así que esto solo
    // sirve para cuando Googlebot renderiza la página o para debug
    // tools (Rich Results Test, Facebook Debugger forzando refetch).
    // Los links compartidos reales dependen de las páginas estáticas
    // generadas en /producto/ (ver scripts/generar-seo.js).
    setMetaTag('meta[property="og:url"]', "property", "og:url", urlCanonicaEstatica);
    setMetaTag('meta[property="og:title"]', "property", "og:title", producto.PRODUCTO);
    setMetaTag('meta[property="og:description"]', "property", "og:description", descripcionCorta);
    if(imagenProducto) setMetaTag('meta[property="og:image"]', "property", "og:image", imagenProducto);

    setMetaTag('meta[name="twitter:title"]', "name", "twitter:title", producto.PRODUCTO);
    setMetaTag('meta[name="twitter:description"]', "name", "twitter:description", descripcionCorta);
    if(imagenProducto) setMetaTag('meta[name="twitter:image"]', "name", "twitter:image", imagenProducto);

    actualizarSchemaProducto(producto, urlCanonicaEstatica, descripcionCorta, imagenProducto);

    // No usar la misma URL dos veces seguidas en el historial
    // (por ej. al pasar de un producto a un relacionado)
    if(window.location.href !== nuevaUrl){
        history.pushState({ producto: producto.CODIGO }, "", nuevaUrl);
    }
}

/**
 * Crea (si no existe) o actualiza un meta/link tag del <head>.
 * attrSelector/attrNombre identifican el tag (ej. name="description"),
 * attrValor es lo que se busca setear (por defecto "content", pero
 * <link> usa "href").
 */
function setMetaTag(selector, attrNombre, attrValorId, contenido, attrContenido){
    attrContenido = attrContenido || "content";
    let tag = document.querySelector(selector);
    if(!tag){
        tag = document.createElement(selector.startsWith("link") ? "link" : "meta");
        tag.setAttribute(attrNombre, attrValorId);
        document.head.appendChild(tag);
    }
    tag.setAttribute(attrContenido, contenido);
}

/**
 * Reemplaza el JSON-LD de tipo Store (#schema-negocio) por uno de
 * tipo Product mientras el Quick View de un producto está abierto,
 * y lo restaura al cerrar (ver restaurarURLBase).
 */
let schemaOriginalTexto = null;

function actualizarSchemaProducto(producto, url, descripcion, imagen){
    const schemaTag = document.getElementById("schema-negocio");
    if(!schemaTag) return;

    if(schemaOriginalTexto === null){
        schemaOriginalTexto = schemaTag.textContent;
    }

    const precioNum = Number(String(producto.PRECIO || "").replace(/[^\d.,-]/g, "").replace(",", "."));

    const schemaProducto = {
        "@context": "https://schema.org",
        "@type": "Product",
        "name": producto.PRODUCTO,
        "description": descripcion,
        "sku": String(producto.CODIGO),
        "gtin": gtinProducto(producto.CODIGO) || undefined,
        "brand": String(producto.MARCA || "").trim() ? { "@type": "Brand", "name": String(producto.MARCA).trim() } : undefined,
        "material": String(producto.MATERIAL || "").trim() || undefined,
        "color": coloresProducto(producto).join(", ") || undefined,
        "image": imagen || undefined,
        "category": producto.CATEGORIA || undefined,
        "itemCondition": "https://schema.org/NewCondition",
        "offers": {
            "@type": "Offer",
            "url": url,
            "priceCurrency": "ARS",
            "price": isFinite(precioNum) && precioNum > 0 ? precioNum : undefined,
            "availability": "https://schema.org/InStock"
        }
    };

    schemaTag.textContent = JSON.stringify(schemaProducto);
}

function restaurarSchemaNegocio(){
    const schemaTag = document.getElementById("schema-negocio");
    if(schemaTag && schemaOriginalTexto !== null){
        schemaTag.textContent = schemaOriginalTexto;
    }
}

function restaurarURLBase(){

    if(!urlBase) return;

    if(metaOriginal){
        document.title = metaOriginal.title;
        const metaDesc = document.querySelector('meta[name="description"]');
        if(metaDesc) metaDesc.setAttribute("content", metaOriginal.description);

        setMetaTag('meta[property="og:url"]', "property", "og:url", urlBase);
        setMetaTag('meta[property="og:title"]', "property", "og:title", metaOriginal.title);
        setMetaTag('meta[property="og:description"]', "property", "og:description", metaOriginal.description);
        setMetaTag('meta[name="twitter:title"]', "name", "twitter:title", metaOriginal.title);
        setMetaTag('meta[name="twitter:description"]', "name", "twitter:description", metaOriginal.description);
    }

    const canonical = document.querySelector('link[rel="canonical"]');
    if(canonical) canonical.setAttribute("href", urlBase);

    restaurarSchemaNegocio();

    if(window.location.href !== urlBase){
        history.pushState({}, "", urlBase);
    }
}

// Al cerrar el Quick View (X, click afuera, Escape) se vuelve a la URL base
document.getElementById("quickViewModal").addEventListener("hidden.bs.modal", function(){
    qvProductoActual = null;
    qvColorSeleccionado = null;
    qvGaleriaActual = [];
    restaurarURLBase();
});

// Botón "atrás"/"adelante" del navegador
window.addEventListener("popstate", function(){

    const codigoParam = new URLSearchParams(window.location.search).get("producto");

    if(!codigoParam){
        const modal = bootstrap.Modal.getInstance(document.getElementById("quickViewModal"));
        if(modal) modal.hide();
        return;
    }

    const producto = productoDesdeParametro(codigoParam);
    if(producto) abrirQuickView(producto, false); // false: no volver a pushear la URL
});

// Deep link inicial: si la página se abre con ?producto=... en la URL,
// abre ese Quick View automáticamente una vez cargado el catálogo.
function abrirProductoDesdeURL(){

    const codigoParam = new URLSearchParams(window.location.search).get("producto");
    if(!codigoParam) return;

    const producto = productoDesdeParametro(codigoParam);
    if(producto) abrirQuickView(producto, false);
    else mostrarToast("Ese producto ya no está disponible en el catálogo.", "error");
}

// ?categoria=slug → filtra el catálogo por esa categoría. Lo usan los enlaces
// "abrir esta categoría en el catálogo" de las páginas /categoria/<slug>/.
function abrirCategoriaDesdeURL(){

    const params = new URLSearchParams(window.location.search);
    const param = params.get("categoria");
    if(!param || params.get("producto")) return;

    const slug = generarSlug(param);
    const categoria = [...new Set(estado.productos.map(p => String(p.CATEGORIA || "").trim()))]
        .find(c => c && generarSlug(c) === slug);
    if(!categoria) return;

    tienda.modo="all";
    estado.categoria = categoria;
    document.querySelectorAll("#categoria-chips .chip").forEach(c => c.classList.toggle("active", c.dataset.cat === categoria));
    aplicarFiltros();
}

// ?producto=CODIGO-slug → producto. El código puede tener guiones
// (ej. PRD-1792442698715-885), así que no se corta en el primer "-":
// se busca el código más largo que coincida con el comienzo del parámetro.
function productoDesdeParametro(param){
    const valor = String(param || "").trim().toLowerCase();
    if(!valor) return null;
    let mejor = null;
    for(const p of estado.productos){
        const cod = String(p.CODIGO || "").trim().toLowerCase();
        if(!cod) continue;
        if(valor === cod || valor.startsWith(cod + "-")){
            if(!mejor || cod.length > String(mejor.CODIGO).trim().length) mejor = p;
        }
    }
    return mejor;
}

/* Compartir el producto abierto: menú nativo del celular
   (WhatsApp, Instagram, copiar…) o, si no existe, WhatsApp directo. */
function linkDelProducto(producto){
    // Se comparte la URL estática canónica (/producto/CODIGO-slug/): es una
    // ficha real, con vista previa correcta en WhatsApp/Facebook y la que
    // indexa Google. Desde esa página, "Comprar en el catálogo" abre la SPA.
    return urlEstaticaProducto(producto);
}

async function compartirProducto(producto){
    if(!producto) return;
    const url = linkDelProducto(producto);
    const precio = Number(producto.PRECIO) > 0 ? " — $" + formatearPrecio(producto.PRECIO) : "";
    const texto = producto.PRODUCTO + precio + (nombreNegocio ? "\nMirálo en " + nombreNegocio + ":" : "");
    if(navigator.share){
        try{
            await navigator.share({ title: producto.PRODUCTO, text: texto, url });
            return;
        }catch(err){
            if(err && err.name === "AbortError") return; // el cliente cerró el menú
        }
    }
    window.open("https://wa.me/?text=" + encodeURIComponent(texto + "\n" + url), "_blank", "noopener");
}

document.getElementById("qv-compartir")?.addEventListener("click", () => compartirProducto(qvProductoActual));

document.getElementById("qv-agregar").addEventListener("click", function(){

    if(qvProductoActual && !tienePrecio(qvProductoActual)){ consultarPrecioPorWhatsapp(qvProductoActual); return; }
    const cantidad = parseInt(document.getElementById("qv-cantidad").value) || 1;
    const imagenActual = String(document.getElementById("qv-imagen").src || "").replace(/=w\d+$/, ""); // se guarda la URL original, no la redimensionada del visor

    agregarAlCarrito(qvProductoActual, cantidad, qvColorSeleccionado, imagenActual);

    const modal = bootstrap.Modal.getInstance(document.getElementById("quickViewModal"));
    if(modal) modal.hide();
});

/**
 * Zoom estilo Amazon sobre la imagen del Quick View: al mover el
 * mouse, la imagen se agranda y el punto bajo el cursor queda como
 * centro de la ampliación. Solo se activa en dispositivos con mouse
 * (matchMedia "hover: hover") para no dejar el zoom trabado en
 * celulares, donde no tiene sentido este gesto.
 */
(function initZoomQuickView(){

    const wrap = document.getElementById("qv-imagen-zoom-wrap");
    const img = document.getElementById("qv-imagen");
    if(!wrap || !img) return;

    const tieneHover = window.matchMedia && window.matchMedia("(hover: hover)").matches;
    if(!tieneHover) return;

    wrap.addEventListener("mouseenter", function(){
        wrap.classList.add("zoom-activo");
    });

    wrap.addEventListener("mousemove", function(e){

        const rect = wrap.getBoundingClientRect();
        const xPorc = ((e.clientX - rect.left) / rect.width) * 100;
        const yPorc = ((e.clientY - rect.top) / rect.height) * 100;

        img.style.transformOrigin =
            `${Math.max(0, Math.min(100, xPorc))}% ${Math.max(0, Math.min(100, yPorc))}%`;
    });

    wrap.addEventListener("mouseleave", function(){
        wrap.classList.remove("zoom-activo");
        img.style.transformOrigin = "center";
    });
})();

/* =========================================================
   CARRITO
========================================================= */

/* Ajustes del carrito por stock: se muestran dentro del carrito y quedan
   a la vista hasta que el cliente los cierra (antes eran avisos que
   desaparecían en 2 segundos y, con varios, solo se veía el último). */
let _avisosCarrito = [];
/** Anota la explicación dentro del carrito sin mostrar otro aviso flotante */
function anotarAjusteCarrito(texto){
    if(_avisosCarrito.indexOf(texto) === -1) _avisosCarrito.push(texto);
    pintarAvisosCarrito();
}
function avisarAjusteCarrito(texto){
    if(_avisosCarrito.indexOf(texto) === -1) _avisosCarrito.push(texto);
    pintarAvisosCarrito();
    const abierto = document.getElementById("cartModal")?.classList.contains("show");
    if(!abierto) mostrarToast("Ajustamos tu carrito según el stock disponible. Abrilo para ver el detalle.", "error");
}
function pintarAvisosCarrito(){
    const box = document.getElementById("cart-avisos");
    if(!box) return;
    if(!_avisosCarrito.length){ box.classList.add("d-none"); box.innerHTML = ""; return; }
    box.classList.remove("d-none");
    box.innerHTML = `<div class="cart-avisos-tit">Ajustamos tu carrito según el stock disponible</div>
        <ul>${_avisosCarrito.map(t => `<li>${escapeHtml(t)}</li>`).join("")}</ul>
        <div class="cart-avisos-nota">El stock se actualiza a medida que se venden los productos: no se pueden pedir más unidades de las que hay.</div>
        <button type="button" class="cart-avisos-cerrar" onclick="cerrarAvisosCarrito()">Entendido</button>`;
}
function cerrarAvisosCarrito(){ _avisosCarrito = []; pintarAvisosCarrito(); }

function agregarAlCarrito(producto, cantidad, color, imagenSeleccionada){

    if(!producto) return;

    cantidad = Math.max(1, cantidad || 1);
    color = String(color || "").trim();

    // v2.8.2: sin precio no se puede comprar (antes se agregaba a $0 y el
    // pedido fallaba recién al enviarlo)
    if(!tienePrecio(producto)){
        mostrarToast(`"${producto.PRODUCTO}" no tiene precio publicado: consultalo por WhatsApp`, "error", 5000);
        return;
    }

    const stockDisponible = Number(String(producto.STOCK ?? "").trim()) || 0;

    if(stockDisponible <= 0){
        mostrarToast(`"${producto.PRODUCTO}" no tiene stock disponible`, "error");
        return;
    }

    // Si el producto se agregó con un color distinto, es una línea de
    // carrito aparte (mismo CODIGO, pero distinta característica) —
    // así el color elegido queda claro en el pedido.
    const existente = estado.carrito.find(p =>
        String(p.CODIGO) === String(producto.CODIGO) && String(p.COLOR || "") === color && !p._esCaja
    );
    const yaEnCarritoDeEsteCodigo = estado.carrito
        .filter(p => String(p.CODIGO) === String(producto.CODIGO))
        .reduce((acc, p) => acc + p.cantidad, 0);
    const totalSolicitado = yaEnCarritoDeEsteCodigo + cantidad;

    if(totalSolicitado > stockDisponible){
        const podemos = stockDisponible - yaEnCarritoDeEsteCodigo;
        const uds = (n) => n + (n === 1 ? " unidad" : " unidades");
        if(podemos <= 0){
            const t = `"${producto.PRODUCTO}": ya tenés en el carrito todo el stock (${uds(stockDisponible)}). No hay más unidades disponibles.`;
            mostrarToast(t, "error", 6000);
            anotarAjusteCarrito(t);
            return;
        }
        // Agrega solo lo que queda disponible, y la explicación queda en el
        // carrito (el aviso flotante se iba enseguida o lo tapaba el siguiente)
        const t = `"${producto.PRODUCTO}": pediste ${cantidad}, pero quedan ${uds(stockDisponible)} en stock${yaEnCarritoDeEsteCodigo ? " (ya tenías " + yaEnCarritoDeEsteCodigo + " en el carrito)" : ""}. Agregamos ${podemos}.`;
        mostrarToast(t, "error", 7000);
        anotarAjusteCarrito(t);
        cantidad = podemos;
    }

    if(existente){
        existente.cantidad += cantidad;
    }else{
        estado.carrito.push({
            ...producto,
            cantidad,
            COLOR: color || undefined,
            // Muestra en el carrito la imagen del color elegido (si se
            // seleccionó una miniatura); si no, la imagen principal.
            IMAGEN: imagenSeleccionada || producto.IMAGEN
        });
    }

    guardarCarrito();

    if(stockDisponible <= 0 || totalSolicitado <= stockDisponible){
        mostrarToast(`✓ ${producto.PRODUCTO}${color ? " (" + color + ")" : ""} agregado (${cantidad})`, "success");
    }
}

/**
 * Agrega al carrito una "caja" (bulto cerrado) de un producto que
 * también se vende suelto. Usa el mismo CODIGO real del producto
 * (el stock es el mismo, se descuenta de ahí), pero como línea
 * aparte del carrito (marcada _esCaja) porque el precio por unidad
 * equivalente de la caja es distinto al de comprarlo suelto.
 */
/** Producto sin precio publicado: abre WhatsApp con la consulta armada (v2.8.2) */
function consultarPrecioPorWhatsapp(producto){
    if(!producto) return;
    const numero = whatsappNumero ||
        String((typeof CONFIG_NEGOCIO_RESPALDO !== "undefined" && CONFIG_NEGOCIO_RESPALDO.WHATSAPP_NUMERO) || "");
    const texto = `Hola, quería consultar el precio de: ${producto.PRODUCTO} (código ${producto.CODIGO})`;
    window.open(`https://api.whatsapp.com/send?phone=${encodeURIComponent(numero)}&text=${encodeURIComponent(texto)}`, "_blank", "noopener");
}

function agregarCajaAlCarrito(producto){
    if(!producto) return;

    const unidades = Number(producto.UNIDADES_POR_CAJA) || 0;
    const precioCaja = Number(producto.PRECIO_CAJA) || 0;
    if(unidades <= 0 || precioCaja <= 0){
        mostrarToast(`"${producto.PRODUCTO}" no tiene precio por caja publicado`, "error");
        return;
    }

    const stockDisponible = Number(String(producto.STOCK ?? "").trim()) || 0;

    if(stockDisponible <= 0){
        mostrarToast(`"${producto.PRODUCTO}" no tiene stock disponible`, "error");
        return;
    }

    // Ya en el carrito, sumando lo que haya tanto suelto como en cajas
    // anteriores — el stock es uno solo para el mismo producto.
    const yaEnCarrito = estado.carrito
        .filter(p => String(p.CODIGO) === String(producto.CODIGO))
        .reduce((acc, p) => acc + p.cantidad, 0);

    if(yaEnCarrito + unidades > stockDisponible){
        const libres = stockDisponible - yaEnCarrito;
        const t = `"${producto.PRODUCTO}": una caja trae ${unidades} unidades y quedan ${libres} disponible${libres !== 1 ? "s" : ""}${yaEnCarrito ? " (ya tenés " + yaEnCarrito + " en el carrito)" : ""}. No se pudo agregar otra caja.`;
        mostrarToast(t, "error", 7000);
        anotarAjusteCarrito(t);
        return;
    }

    const existente = estado.carrito.find(p => String(p.CODIGO) === String(producto.CODIGO) && p._esCaja);
    if(existente){
        existente.cantidad += unidades;
    }else{
        estado.carrito.push({
            ...producto,
            cantidad: unidades,
            PRECIO: precioCaja / unidades,
            PRODUCTO: `${producto.PRODUCTO} (caja x${unidades})`,
            _esCaja: true
        });
    }

    guardarCarrito();
    mostrarToast(`✓ 1 caja de "${producto.PRODUCTO}" agregada (${unidades} uds) — $${formatearPrecio(precioCaja)}`, "success");
}

function guardarCarrito(){

    localStorage.setItem("carrito", JSON.stringify(estado.carrito));

    actualizarContador();
}

function actualizarContador(){

    const cantidadTotal = estado.carrito.reduce((acc,item) => acc + item.cantidad, 0);
    const totalPrecio = estado.carrito.reduce((acc,item) => acc + (item.PRECIO * item.cantidad), 0);

    document.getElementById("cart-count").innerText = cantidadTotal;
    tienda.carrito(cantidadTotal);

    const mcb = document.getElementById("mobile-cart-bar");

    if(cantidadTotal > 0){

        mcb.classList.remove("d-none");

        document.getElementById("mcb-count").innerText = cantidadTotal;
        document.getElementById("mcb-total").innerText = formatearPrecio(totalPrecio);

    }else{

        mcb.classList.add("d-none");
    }

    // El mínimo se mide con el total que de verdad paga (con cupón)
    actualizarBarraMinimo(totalPrecio - descuentoDelCupon(totalPrecio), totalPrecio);
}

/**
 * Barra de progreso hacia el pedido mínimo, visible en la parte
 * superior del catálogo (debajo del navbar) apenas hay algo en el
 * carrito. Se oculta sola cuando ya se llegó al mínimo o cuando el
 * carrito está vacío, para no ocupar espacio innecesariamente.
 */
function actualizarBarraMinimo(totalPrecio, subtotalSinCupon){
    const hayCupon = subtotalSinCupon !== undefined && subtotalSinCupon > totalPrecio;

    const cont = document.getElementById("minimo-progress");
    if(!cont) return;

    if(totalPrecio <= 0){
        cont.classList.add("d-none");
        document.documentElement.style.setProperty("--minimo-bar-h", "0px");
        return;
    }

    const fill = document.getElementById("minimo-progress-fill");
    const texto = document.getElementById("minimo-progress-texto");

    if(totalPrecio >= pedidoMinimo){

        fill.style.width = "100%";
        cont.classList.add("minimo-progress-completo");
        texto.innerHTML = `✅ Pedido mínimo alcanzado — Total: <b>$${formatearPrecio(totalPrecio)}</b>`;

    }else{

        const porcentaje = Math.max(0, Math.min(100, (totalPrecio / pedidoMinimo) * 100));
        const falta = pedidoMinimo - totalPrecio;

        cont.classList.remove("minimo-progress-completo");
        fill.style.width = porcentaje + "%";
        texto.innerHTML = hayCupon
            ? `🛒 Con tu cupón te faltan <b>$${formatearPrecio(falta)}</b> para el pedido mínimo de $${formatearPrecio(pedidoMinimo)}`
            : `🛒 Te faltan <b>$${formatearPrecio(falta)}</b> para llegar al pedido mínimo de $${formatearPrecio(pedidoMinimo)}`;
    }

    cont.classList.remove("d-none");

    // La barra es "position:fixed", así que reserva su espacio real
    // (--minimo-bar-h) para que el contenido no quede tapado detrás
    // de ella — mismo patrón que --top-banner-h.
    requestAnimationFrame(()=>{
        document.documentElement.style.setProperty("--minimo-bar-h", cont.offsetHeight + "px");
    });
}

function cambiarCantidad(codigo, cambio, color, caja){

    const item = estado.carrito.find(p => String(p.CODIGO) === String(codigo) && String(p.COLOR || "") === String(color || "") && !!p._esCaja === !!caja);
    if(!item) return;

    // v2.8.2: una caja sube y baja de a una caja entera (antes de a una
    // unidad, y el servidor rechazaba el pedido por no ser cajas enteras)
    const nuevaCantidad = item.cantidad + cambio * pasoDeLinea(item);

    if(nuevaCantidad <= 0){
        estado.carrito = estado.carrito.filter(p => p !== item);
        guardarCarrito();
        abrirCarrito();
        return;
    }

    // Respeta el stock, sumando las otras líneas del mismo producto (v2.8.2)
    const stockDisponible = disponibleParaLinea(item);
    if(cambio > 0 && nuevaCantidad > stockDisponible){
        avisarAjusteCarrito(`"${item.PRODUCTO}": no quedan más unidades en stock${disponibleParaLinea(item) < (Number(item.STOCK) || 0) ? " (parte del stock está en otras líneas de tu carrito)" : ""}.`);
        abrirCarrito();
        return;
    }

    item.cantidad = nuevaCantidad;

    guardarCarrito();
    abrirCarrito();
}

function actualizarCantidadManual(codigo, cantidad, color, caja){

    const item = estado.carrito.find(p => String(p.CODIGO) === String(codigo) && String(p.COLOR || "") === String(color || "") && !!p._esCaja === !!caja);
    if(!item) return;

    cantidad = parseInt(cantidad);
    const paso = pasoDeLinea(item);

    if(isNaN(cantidad) || cantidad < paso){
        cantidad = paso;
    }
    // Una caja: cajas enteras (v2.8.2)
    if(paso > 1 && cantidad % paso !== 0){
        const redondeo = Math.max(paso, Math.round(cantidad / paso) * paso);
        avisarAjusteCarrito(`"${item.PRODUCTO}": se vende en cajas de ${paso}. Dejamos ${redondeo} (${redondeo / paso} caja${redondeo / paso !== 1 ? "s" : ""}).`);
        cantidad = redondeo;
    }

    // Respeta el stock, sumando las otras líneas del mismo producto (v2.8.2)
    const stockDisponible = Math.floor(disponibleParaLinea(item) / paso) * paso;
    if(cantidad > stockDisponible){
        if(stockDisponible <= 0){
            avisarAjusteCarrito(`"${item.PRODUCTO}": el stock que queda ya está en otras líneas de tu carrito.`);
            abrirCarrito();
            return;
        }
        avisarAjusteCarrito(`"${item.PRODUCTO}": escribiste ${cantidad}, pero para esta línea quedan ${stockDisponible}. Dejamos ${stockDisponible}.`);
        cantidad = stockDisponible;
    }

    item.cantidad = cantidad;

    guardarCarrito();
    abrirCarrito();
}

function eliminarProducto(codigo, color, caja){

    estado.carrito = estado.carrito.filter(p =>
        !(String(p.CODIGO) === String(codigo) && String(p.COLOR || "") === String(color || "") && !!p._esCaja === !!caja)
    );

    guardarCarrito();
    abrirCarrito();
}

function vaciarCarrito(){

    if(estado.carrito.length === 0) return;

    if(!confirm("¿Vaciar carrito?")) return;

    estado.carrito = [];

    guardarCarrito();
    abrirCarrito();

    mostrarToast("Carrito vaciado", "success");
}

/**
 * Vuelve a comparar cada ítem del carrito contra el stock ACTUAL
 * (el que ya está cargado en estado.productos, recién traído del
 * servidor) — el carrito puede tener quedado guardado en el
 * navegador de una visita anterior, con datos de stock y hasta de
 * precio ya viejos. Devuelve true si hubo que tocar algo (para poder
 * avisarle al cliente).
 *
 * - Producto que ya no existe/no está publicado → se quita del carrito.
 * - Producto sin stock (0 o negativo) → se quita del carrito.
 * - Cantidad pedida mayor a la disponible → se ajusta al máximo disponible.
 * - Precio actualizado → se refresca (por si cambió desde que se agregó).
 */
function sincronizarCarritoConStockActual(){
    if(estado.carrito.length === 0) return false;
    // v2.8.2: si el catálogo todavía no cargó (primera visita, servidor lento
    // o caído) NO se toca el carrito. Antes se comparaba contra una lista
    // vacía y se borraban todos los productos como "ya no está disponible".
    // El servidor igual revisa precio y stock al enviar el pedido.
    if(!estado.productos || estado.productos.length === 0) return false;

    let huboAjustes = false;
    const avisos = [];
    const nuevoCarrito = [];
    const restantePorCodigo = {}; // stock que queda por repartir entre las líneas del mismo producto

    estado.carrito.forEach(item => {
        const actual = estado.productos.find(p => String(p.CODIGO) === String(item.CODIGO));

        if(!actual){
            huboAjustes = true;
            avisos.push(`"${item.PRODUCTO}" ya no está disponible y se quitó del carrito`);
            return; // no se agrega al nuevo carrito
        }

        const stockActual = Number(String(actual.STOCK ?? "").trim()) || 0;

        if(stockActual <= 0){
            huboAjustes = true;
            avisos.push(`"${item.PRODUCTO}" se quedó sin stock y se quitó del carrito`);
            return;
        }

        if(!tienePrecio(actual)){
            huboAjustes = true;
            avisos.push(`"${item.PRODUCTO}" ya no tiene precio publicado y se quitó del carrito (consultalo por WhatsApp)`);
            return;
        }

        // Actualiza el precio y el stock "de referencia" del ítem por si cambiaron.
        // Si el precio cambió, se avisa al cliente en vez de ajustarlo en silencio
        // justo antes del checkout.
        const precioAnterior = Number(item.PRECIO) || 0;
        const precioCajaAnterior = Number(item.PRECIO_CAJA) || 0;

        let precioCambio;
        if(item._esCaja){
            const uds = Number(actual.UNIDADES_POR_CAJA) || 0;
            const pCaja = Number(actual.PRECIO_CAJA) || 0;
            if(uds <= 0 || pCaja <= 0){
                huboAjustes = true;
                avisos.push(`"${item.PRODUCTO}" ya no se vende por caja y se quitó del carrito`);
                return;
            }
            item.PRECIO = pCaja / uds;
            item.STOCK = stockActual;
            item.PRECIO_CAJA = pCaja;
            precioCambio = pCaja !== precioCajaAnterior;
        }else{
            item.PRECIO = actual.PRECIO;
            item.STOCK = stockActual;
            precioCambio = Number(actual.PRECIO) !== precioAnterior;
        }

        if(precioCambio){
            huboAjustes = true;
            const precioNuevo = item._esCaja ? item.PRECIO_CAJA : item.PRECIO;
            avisos.push(`"${item.PRODUCTO}": el precio se actualizó a $${formatearPrecio(precioNuevo)}`);
        }

        // v2.8.2: el stock se reparte entre TODAS las líneas del mismo
        // producto (colores, suelto y caja), no línea por línea.
        const clave = String(item.CODIGO);
        if(restantePorCodigo[clave] === undefined) restantePorCodigo[clave] = stockActual;
        const restante = restantePorCodigo[clave];
        const paso = item._esCaja ? (Number(actual.UNIDADES_POR_CAJA) || 1) : 1;
        // Una caja tiene que quedar en cajas enteras
        let permitida = Math.floor(Math.min(item.cantidad, restante) / paso) * paso;
        if(permitida <= 0){
            huboAjustes = true;
            avisos.push(item._esCaja
                ? `"${item.PRODUCTO}": no queda stock para una caja entera (quedan ${restante} unidad${restante !== 1 ? "es" : ""}) y se quitó del carrito.`
                : `"${item.PRODUCTO}": el stock que queda ya está en otras líneas del carrito y se quitó esta.`);
            return;
        }
        if(permitida !== item.cantidad){
            huboAjustes = true;
            avisos.push(`"${item.PRODUCTO}": tenías ${item.cantidad} y quedan ${stockActual} unidad${stockActual !== 1 ? "es" : ""} en stock${restante < stockActual ? " (parte está en otras líneas del carrito)" : ""}. Ajustamos la cantidad a ${permitida}.`);
            item.cantidad = permitida;
        }
        restantePorCodigo[clave] = restante - item.cantidad;

        nuevoCarrito.push(item);
    });

    estado.carrito = nuevoCarrito;

    if(huboAjustes){
        guardarCarrito();
        avisos.forEach(msg => avisarAjusteCarrito(msg));
    }

    return huboAjustes;
}

function abrirCarrito(){

    sincronizarCarritoConStockActual();

    const cont = document.getElementById("cart-items");
    const emptyEl = document.getElementById("cart-empty");

    let total = 0;

    if(estado.carrito.length === 0){

        cont.innerHTML = "";
        emptyEl.classList.remove("d-none");

    }else{

        emptyEl.classList.add("d-none");

        let html = "";

        estado.carrito.forEach(item=>{

            const subtotal = item.PRECIO * item.cantidad;
            total += subtotal;

            html += `
            <div class="cart-item-row" data-code="${escapeHtml(item.CODIGO)}" data-color="${escapeHtml(item.COLOR || "")}" data-caja="${item._esCaja ? "1" : ""}">

                <div class="cart-item-main">

                    <img
                        class="cart-item-thumb"
                        src="${escapeHtml(imgOptimizada(urlHttpSegura(item.IMAGEN), 160))}"
                        alt="${escapeHtml(item.PRODUCTO)}"
                        loading="lazy"
                        decoding="async"
                        onerror="this.onerror=null;this.src='${PLACEHOLDER_IMG}'">

                    <div class="cart-item-info">

                        <div class="d-flex justify-content-between align-items-center">

                            <span class="cart-item-name">
                                ${escapeHtml(item.PRODUCTO)}
                                ${item.COLOR ? `<span class="cart-item-color">Color: ${escapeHtml(item.COLOR)}</span>` : ""}
                            </span>

                            <button type="button" class="btn btn-sm btn-danger" data-action="eliminar" aria-label="Quitar producto">
                                🗑
                            </button>

                        </div>

                        <div class="qty-stepper">

                            <button type="button" class="qty-btn" data-action="menos" aria-label="Restar">−</button>

                            <input
                                type="number"
                                min="${pasoDeLinea(item)}"
                                step="${pasoDeLinea(item)}"
                                value="${item.cantidad}"
                                class="qty-input"
                                data-action-input="cantidad"
                                inputmode="numeric">

                            <button type="button" class="qty-btn" data-action="mas" aria-label="Sumar" ${item.cantidad + pasoDeLinea(item) > disponibleParaLinea(item) ? "disabled" : ""}>+</button>

                        </div>
                        ${item.cantidad + pasoDeLinea(item) > disponibleParaLinea(item) ? `<div class="cart-item-limite">Máximo disponible: ${item.cantidad}${disponibleParaLinea(item) < (Number(item.STOCK) || 0) ? " (el resto del stock está en otra línea del carrito)" : " (todo el stock)"}</div>` : ""}

                        <div class="cart-item-subtotal">$${formatearPrecio(subtotal)}</div>

                    </div>

                </div>

            </div>`;
        });

        cont.innerHTML = html;
    }

    pintarTotalesConCupon(total);

    const avisoMinimo = document.getElementById("cart-minimo-aviso");
    // El mínimo se compara con el total final (después del cupón)
    const totalFinal = total - descuentoDelCupon(total);
    if(avisoMinimo){
        if(totalFinal > 0 && totalFinal < pedidoMinimo){
            const falta = pedidoMinimo - totalFinal;
            avisoMinimo.textContent = totalFinal < total
                ? `⚠️ Con el cupón tu total es $${formatearPrecio(totalFinal)}: te faltan $${formatearPrecio(falta)} para el pedido mínimo de $${formatearPrecio(pedidoMinimo)}`
                : `⚠️ Te faltan $${formatearPrecio(falta)} para el pedido mínimo de $${formatearPrecio(pedidoMinimo)}`;
            avisoMinimo.classList.remove("d-none");
        }else{
            avisoMinimo.classList.add("d-none");
        }
    }

    const btnCheckout = document.getElementById("btn-checkout");
    btnCheckout.disabled = estado.carrito.length === 0;

    const modalElement = document.getElementById("cartModal");
    const modal = bootstrap.Modal.getOrCreateInstance(modalElement);

    modal.show();

    if(estado.carrito.length > 0) prepararServidorParaPedido();
}

/**
 * Mientras el cliente completa sus datos, despierta el servidor y le pide
 * que deje listo en caché lo que el pedido necesita. Así "Enviar pedido"
 * responde más rápido. No espera respuesta ni muestra nada; como mucho
 * una vez cada 4 minutos. Va directo a Apps Script (no usa el Worker).
 */
let _ultimoPreparePedido = 0;
function prepararServidorParaPedido(){
    const ahora = Date.now();
    if(!API_URL || ahora - _ultimoPreparePedido < 4 * 60 * 1000) return;
    _ultimoPreparePedido = ahora;
    try{
        fetch(API_URL + (API_URL.indexOf("?") === -1 ? "?" : "&") + "action=prepararPedido", { cache: "no-store" })
            .catch(()=>{ /* es solo un adelanto: si falla, el pedido funciona igual */ });
    }catch(e){}
}

// Al empezar a completar los datos (si el carrito quedó abierto un rato)
document.getElementById("cartModal")?.addEventListener("focusin", function(){
    if(estado.carrito.length > 0) prepararServidorParaPedido();
});

/* =========================================================
   CUPÓN DE DESCUENTO
   El carrito pregunta al servidor si el código sirve (validarCupon) y
   muestra el descuento. Al enviar, el servidor lo vuelve a validar y
   descuenta el uso junto con el pedido — acá es solo para mostrar.
========================================================= */

function descuentoDelCupon(subtotal){
    const c = estado.cupon;
    if(!c || !(subtotal > 0)) return 0;
    if(c.minimo > 0 && subtotal < c.minimo) return 0;
    let d = c.tipo === "MONTO" ? c.valor : subtotal * c.valor / 100;
    d = Math.min(Math.max(d, 0), subtotal);
    return Math.round(d * 100) / 100;
}

function mostrarMensajeCupon(texto, tipo){
    const el = document.getElementById("cupon-msg");
    if(!el) return;
    el.textContent = texto || "";
    el.className = "cupon-msg" + (tipo ? " " + tipo : "");
}

/** Subtotal, descuento y total del carrito (lo llama abrirCarrito). */
function pintarTotalesConCupon(subtotal){
    const c = estado.cupon;
    const desc = descuentoDelCupon(subtotal);
    const total = Math.round((subtotal - desc) * 100) / 100;
    document.getElementById("cart-total").innerText = formatearPrecio(total);
    const totFoot = document.getElementById("cart-total-footer");
    if(totFoot) totFoot.innerText = formatearPrecio(total);
    const notaFoot = document.getElementById("cart-footer-nota");
    if(notaFoot) notaFoot.textContent = desc > 0 ? " con cupón" : "";

    const filaSub = document.getElementById("cart-subtotal-row");
    const filaDesc = document.getElementById("cart-descuento-row");
    const form = document.getElementById("cupon-form");
    const aplicado = document.getElementById("cupon-aplicado");
    if(!filaSub || !filaDesc) return;

    filaSub.classList.toggle("d-none", !c);
    filaDesc.classList.toggle("d-none", !(c && desc > 0));
    form.classList.toggle("d-none", !!c);
    aplicado.classList.toggle("d-none", !c);
    document.getElementById("cart-subtotal").innerText = formatearPrecio(subtotal);

    if(c){
        document.getElementById("cupon-codigo").textContent = c.codigo;
        document.getElementById("cupon-detalle").textContent = c.tipo === "MONTO" ? "(−$" + formatearPrecio(c.valor) + ")" : "(" + c.valor + "% off)";
        document.getElementById("cart-descuento-label").textContent = "Cupón " + c.codigo;
        document.getElementById("cart-descuento").innerText = formatearPrecio(desc);
        if(c.minimo > 0 && subtotal < c.minimo){
            mostrarMensajeCupon(`Este cupón es para compras desde $${formatearPrecio(c.minimo)} — te faltan $${formatearPrecio(c.minimo - subtotal)}.`, "info");
        }else if(desc > 0){
            mostrarMensajeCupon(`¡Listo! Ahorrás $${formatearPrecio(desc)}.`, "info");
        }
    }
}

async function aplicarCupon(){
    const input = document.getElementById("cupon-input");
    const codigo = String(input.value || "").trim().toUpperCase().replace(/\s+/g, "");
    if(!codigo){ mostrarMensajeCupon("Escribí el código del cupón.", "error"); input.focus(); return; }
    let subtotal = 0;
    estado.carrito.forEach(item => { subtotal += item.PRECIO * item.cantidad; });
    if(!(subtotal > 0)){ mostrarMensajeCupon("Agregá productos al carrito antes de aplicar el cupón.", "error"); return; }

    const btn = document.getElementById("cupon-aplicar");
    btn.disabled = true; btn.textContent = "…";
    mostrarMensajeCupon("Verificando el cupón…", "info");
    try{
        const dni = (document.getElementById("clienteDni")?.value || "").trim();
        const url = API_URL + (API_URL.indexOf("?") === -1 ? "?" : "&") +
            "action=validarCupon&codigo=" + encodeURIComponent(codigo) + "&subtotal=" + encodeURIComponent(subtotal) +
            (dni ? "&dni=" + encodeURIComponent(dni) : "");
        const r = await fetchAPI(url, { cache: "no-store" }, { timeoutMs: 30000 });
        const data = await r.json();
        if(!data.success){
            mostrarMensajeCupon(data.message || "Ese cupón no es válido.", "error");
            return;
        }
        estado.cupon = { codigo: data.codigo, tipo: data.tipo, valor: Number(data.valor) || 0, minimo: Number(data.minimo) || 0, etiqueta: data.etiqueta || "" };
        input.value = "";
        abrirCarrito();
        if(typeof actualizarContador === "function") actualizarContador();
    }catch(e){
        mostrarMensajeCupon("No pudimos verificar el cupón (revisá tu conexión) y probá de nuevo.", "error");
    }finally{
        btn.disabled = false; btn.textContent = "Aplicar";
    }
}

function quitarCupon(){
    estado.cupon = null;
    mostrarMensajeCupon("");
    abrirCarrito();
    if(typeof actualizarContador === "function") actualizarContador();
}

/* Delegación de eventos dentro del carrito */
document.getElementById("cart-items").addEventListener("click", function(e){

    const btn = e.target.closest("[data-action]");
    if(!btn) return;

    const row = btn.closest(".cart-item-row");
    if(!row) return;

    const codigo = row.dataset.code;
    const color = row.dataset.color;
    const caja = row.dataset.caja === "1";

    if(btn.dataset.action === "eliminar") eliminarProducto(codigo, color, caja);
    if(btn.dataset.action === "menos") cambiarCantidad(codigo, -1, color, caja);
    if(btn.dataset.action === "mas") cambiarCantidad(codigo, 1, color, caja);
});

document.getElementById("cart-items").addEventListener("change", function(e){

    if(e.target.dataset.actionInput === "cantidad"){

        const row = e.target.closest(".cart-item-row");
        actualizarCantidadManual(row.dataset.code, e.target.value, row.dataset.color, row.dataset.caja === "1");
    }
});

/**
 * Se ejecuta con cada tecla en el campo "Transporte". Si lo que hay
 * escrito coincide con una empresa que el negocio no trabaja, muestra
 * un aviso debajo del campo — no bloquea el tipeo en sí, pero si al
 * momento de enviar el pedido sigue coincidiendo, ahí sí se bloquea
 * el envío (ver checkoutWhatsapp).
 */
function validarCampoTransporte(){
    const input = document.getElementById("clienteEmpresa");
    const errorEl = document.getElementById("clienteEmpresaError");
    if(!input || !errorEl) return true;

    const bloqueado = transporteEstaBloqueado(input.value);

    if(bloqueado){
        errorEl.textContent = "No trabajamos con esa empresa de transporte. Elegí otra, por favor.";
        errorEl.style.display = "block";
        input.classList.add("is-invalid");
    }else{
        errorEl.style.display = "none";
        input.classList.remove("is-invalid");
    }

    return !bloqueado;
}

/** true si el texto ingresado coincide con alguna empresa de transporte no disponible */
function transporteEstaBloqueado(texto){
    const normalizado = normalizarTextoTransporte(texto);
    if(!normalizado) return false;
    return transportesNoDisponibles.some(bloqueado => normalizado.indexOf(bloqueado) !== -1);
}

/* =========================================================
   CHECKOUT (WHATSAPP)
========================================================= */

// Bandera explícita además de btn.disabled — evita que dos clics
// disparados casi en simultáneo (doble clic muy rápido) entren ambos
// a la función antes de que el atributo "disabled" surta efecto.
let enviandoPedido = false;

/* Lo que falta para enviar el pedido se muestra en el pie del carrito (no
   como aviso flotante, que tapaba el formulario) y se marcan los campos. */
const CAMPOS_PEDIDO = [
    ["clienteNombre", "Nombre"], ["clienteDireccion", "Dirección"], ["clienteLocalidad", "Localidad"],
    ["clienteProvincia", "Provincia"], ["clienteTelefono", "Teléfono"], ["clienteDni", "DNI o CUIT"]
];
/* Errores de los datos (campos sin completar): el resumen va al principio
   del formulario y cada campo muestra su propio mensaje debajo. Antes iba
   en el pie del carrito, pegado a los últimos campos, y en el celular junto
   con los avisos flotantes tapaba el formulario. Los errores que no son de
   un campo (stock, servidor, conexión) siguen en el pie, junto al botón. */
function mostrarErrorPedido(texto, idsCampos){
    const deCampos = !!(idsCampos && idsCampos.length);
    const box = document.getElementById(deCampos ? "cart-form-error-datos" : "cart-form-error");
    (idsCampos || []).forEach(id => {
        const campo = document.getElementById(id);
        if(!campo) return;
        campo.classList.add("is-invalid");
        if(!campo.nextElementSibling || !campo.nextElementSibling.classList.contains("campo-error")){
            const msg = document.createElement("div");
            msg.className = "campo-error";
            const nombre = (CAMPOS_PEDIDO.find(([c]) => c === id) || [])[1];
            msg.textContent = nombre ? "Completá: " + nombre : "Revisá este dato";
            campo.insertAdjacentElement("afterend", msg);
        }
    });
    if(box){ box.textContent = texto; box.classList.remove("d-none"); }
    const primero = deCampos && document.getElementById(idsCampos[0]);
    if(primero){ primero.scrollIntoView({ block: "center", behavior: "smooth" }); setTimeout(() => primero.focus({ preventScroll: true }), 250); }
    else if(box && !deCampos){ box.scrollIntoView({ block: "nearest", behavior: "smooth" }); }
}
function limpiarErrorPedido(){
    document.getElementById("cart-form-error")?.classList.add("d-none");
    document.getElementById("cart-form-error-datos")?.classList.add("d-none");
    document.querySelectorAll(".campo-error").forEach(m => m.remove());
}
document.addEventListener("input", (e) => {
    if(e.target && e.target.id && CAMPOS_PEDIDO.some(([id]) => id === e.target.id)){
        if(e.target.value.trim()){
            e.target.classList.remove("is-invalid");
            const msg = e.target.nextElementSibling;
            if(msg && msg.classList.contains("campo-error")) msg.remove();
        }
        if(!document.querySelector(".cart-col-datos .is-invalid")) limpiarErrorPedido();
    }
});

/* Recordar los datos del cliente en este dispositivo (opcional) */
const CLAVE_DATOS_CLIENTE = "datosClientePedido";
const CAMPOS_RECORDAR = ["clienteNombre", "clienteEmpresa", "clienteDireccion", "clienteLocalidad", "clienteProvincia", "clienteCodigoPostal", "clienteTelefono", "clienteDni"];
function cargarDatosCliente(){
    let datos = null;
    try{ datos = JSON.parse(localStorage.getItem(CLAVE_DATOS_CLIENTE) || "null"); }catch(e){}
    const btn = document.getElementById("btnOlvidarDatos");
    if(btn) btn.classList.toggle("d-none", !datos);
    if(!datos) return;
    CAMPOS_RECORDAR.forEach(id => { const el = document.getElementById(id); if(el && !el.value && datos[id]) el.value = datos[id]; });
}
function guardarDatosCliente(){
    const recordar = document.getElementById("recordarDatos");
    try{
        if(recordar && !recordar.checked){ localStorage.removeItem(CLAVE_DATOS_CLIENTE); return; }
        const datos = {};
        CAMPOS_RECORDAR.forEach(id => { const el = document.getElementById(id); if(el) datos[id] = el.value.trim(); });
        localStorage.setItem(CLAVE_DATOS_CLIENTE, JSON.stringify(datos));
    }catch(e){}
}
function olvidarDatosCliente(){
    try{ localStorage.removeItem(CLAVE_DATOS_CLIENTE); }catch(e){}
    CAMPOS_RECORDAR.forEach(id => { const el = document.getElementById(id); if(el){ el.value = ""; el.classList.remove("is-invalid"); } });
    document.getElementById("btnOlvidarDatos")?.classList.add("d-none");
    mostrarToast("Borramos tus datos de este dispositivo", "success");
}
document.addEventListener("DOMContentLoaded", cargarDatosCliente);
document.getElementById("cartModal")?.addEventListener("show.bs.modal", () => { cargarDatosCliente(); pintarAvisosCarrito(); limpiarErrorPedido(); });

/* Pantalla de "pedido recibido" */
function mostrarPedidoRecibido(datos){
    document.getElementById("prNumero").textContent = datos.pedidoId;
    document.getElementById("prItems").textContent = datos.unidades + (datos.unidades === 1 ? " unidad" : " unidades") + " · " + datos.lineas + (datos.lineas === 1 ? " producto" : " productos");
    document.getElementById("prTotal").textContent = "$" + formatearPrecio(datos.total);
    const filaCupon = document.getElementById("prCuponFila");
    filaCupon.classList.toggle("d-none", !datos.cupon);
    if(datos.cupon) document.getElementById("prCupon").textContent = datos.cupon + " (−$" + formatearPrecio(datos.descuento) + ")";
    document.getElementById("prWhatsapp").href = datos.urlWhatsapp;
    // Pago online (v2.7.0)
    const cajaPago = document.getElementById("prPago");
    const avisoPago = document.getElementById("prPagoError");
    const textoPr = document.getElementById("prTexto");
    const btnWa = document.getElementById("prWhatsapp");
    if(datos.linkPago){
        cajaPago.classList.remove("d-none");
        const btnPagar = document.getElementById("prPagar");
        btnPagar.href = datos.linkPago;
        btnPagar.textContent = "Pagar $" + formatearPrecio(datos.total) + " con " + (datos.proveedorPago || "tarjeta");
        textoPr.textContent = "Tu pedido ya quedó registrado. Pagalo ahora: cuando se acredite, lo vas a ver como pagado en el estado del pedido.";
        btnWa.textContent = "Enviar también por WhatsApp";
        btnWa.classList.replace("btn-success", "btn-outline-success");
    } else {
        cajaPago.classList.add("d-none");
        textoPr.textContent = "Tu pedido quedó registrado. El stock se reserva al cobrar o preparar. Envianos el detalle por WhatsApp para coordinar el pago y el envío.";
        btnWa.textContent = "Enviar por WhatsApp";
        btnWa.classList.replace("btn-outline-success", "btn-success");
    }
    avisoPago.classList.toggle("d-none", !datos.errorPago);
    if(datos.errorPago){
        avisoPago.textContent = "No pudimos abrir el pago online (" + datos.errorPago.replace(/\.$/, "") + "). Coordiná el pago por WhatsApp.";
    }
    document.getElementById("prVerEstado").onclick = () => {
        bootstrap.Modal.getInstance(document.getElementById("pedidoRecibidoModal"))?.hide();
        abrirConsultaPedido();
        setTimeout(() => {
            const id = document.getElementById("consultaPedidoId"), dni = document.getElementById("consultaDni");
            if(id) id.value = datos.pedidoId; if(dni) dni.value = datos.dni || "";
        }, 350);
    };
    bootstrap.Modal.getOrCreateInstance(document.getElementById("pedidoRecibidoModal")).show();
}

/** Puts the checkout button into its "sending" state: spinner, disabled, locked */
function activarCargaCheckout(){
    enviandoPedido = true;
    const btn = document.getElementById("btn-checkout");
    const texto = document.getElementById("btn-checkout-texto");
    if(btn){ btn.disabled = true; btn.classList.add("loading"); }
    if(texto) texto.textContent = "Enviando pedido...";
}

/** Restores the checkout button to its normal, clickable state */
function desactivarCargaCheckout(){
    enviandoPedido = false;
    const btn = document.getElementById("btn-checkout");
    const texto = document.getElementById("btn-checkout-texto");
    if(btn){ btn.disabled = false; btn.classList.remove("loading"); }
    if(texto) texto.textContent = metodoPagoElegido() ? "Confirmar pedido e ir a pagar" : "Enviar pedido por WhatsApp";
}

/* =========================================================
   PAGOS ONLINE (v2.7.0) — Mercado Pago / Ualá Bis
   El negocio los activa en el panel. El carrito pregunta cuáles hay
   (directo a Apps Script, sin la caché del Worker) y muestra las
   opciones. El link de pago lo arma el servidor con el total real.
========================================================= */

let metodosPagoOnline = { mp: false, uala: false };
let _metodosPagoConsultadoEn = 0;
const CLAVE_PAGOS_PENDIENTES = "veekPagosPendientes";
const NOMBRE_METODO_PAGO = { mp: "Mercado Pago", uala: "Ualá" };

function metodoPagoElegido(){
    const r = document.querySelector('input[name="metodoPago"]:checked');
    const v = r ? r.value : "";
    return (v === "mp" && metodosPagoOnline.mp) || (v === "uala" && metodosPagoOnline.uala) ? v : "";
}

function pintarMetodosPagoOnline(){
    const box = document.getElementById("pago-online-box");
    if(!box) return;
    const hay = metodosPagoOnline.mp || metodosPagoOnline.uala;
    box.classList.toggle("d-none", !hay);
    document.getElementById("pago-op-mp")?.classList.toggle("d-none", !metodosPagoOnline.mp);
    document.getElementById("pago-op-uala")?.classList.toggle("d-none", !metodosPagoOnline.uala);
    // Si la opción elegida ya no está disponible, vuelve a "coordinar por WhatsApp"
    const elegido = document.querySelector('input[name="metodoPago"]:checked');
    if(elegido && elegido.value && !metodosPagoOnline[elegido.value]){
        const porDefecto = document.querySelector('input[name="metodoPago"][value=""]');
        if(porDefecto) porDefecto.checked = true;
    }
    if(!enviandoPedido) desactivarCargaCheckout();
}

function cambiarMetodoPago(){
    if(!enviandoPedido) desactivarCargaCheckout();
}

async function cargarMetodosPagoOnline(forzar){
    if(!API_URL) return;
    if(!forzar && Date.now() - _metodosPagoConsultadoEn < 5 * 60 * 1000){ pintarMetodosPagoOnline(); return; }
    try{
        const r = await fetchAPI(API_URL + (API_URL.indexOf("?") === -1 ? "?" : "&") + "action=metodosPagoOnline", { cache: "no-store" }, { timeoutMs: 20000, reintentos: 1 });
        const j = await r.json();
        if(j && j.success && j.metodos){
            metodosPagoOnline = { mp: !!j.metodos.mp, uala: !!j.metodos.uala };
            _metodosPagoConsultadoEn = Date.now();
        }
    }catch(e){ /* sin respuesta: se ofrece solo coordinar por WhatsApp */ }
    pintarMetodosPagoOnline();
}
// Se consulta cada vez que se abre el carrito: si el negocio desactiva un
// medio en el panel, deja de ofrecerse enseguida (no a los 5 minutos)
document.getElementById("cartModal")?.addEventListener("show.bs.modal", () => cargarMetodosPagoOnline(true));

/** Pagos online iniciados en este dispositivo (para verificar al volver), hasta 3 días */
function _leerPagosPendientes(){
    try{
        const lista = JSON.parse(localStorage.getItem(CLAVE_PAGOS_PENDIENTES) || "{}") || {};
        const limite = Date.now() - 3 * 24 * 3600 * 1000;
        Object.keys(lista).forEach(k => { if(!(lista[k].creado > limite)) delete lista[k]; });
        return lista;
    }catch(e){ return {}; }
}
function _guardarPagoPendiente(datos){
    try{
        const lista = _leerPagosPendientes();
        lista[datos.pedidoId] = Object.assign({ creado: Date.now() }, lista[datos.pedidoId] || {}, datos);
        localStorage.setItem(CLAVE_PAGOS_PENDIENTES, JSON.stringify(lista));
    }catch(e){}
}
function _quitarPagoPendiente(pedidoId){
    try{ const lista = _leerPagosPendientes(); delete lista[pedidoId]; localStorage.setItem(CLAVE_PAGOS_PENDIENTES, JSON.stringify(lista)); }catch(e){}
}

/** Dirección a la que vuelve el cliente después de pagar: esta misma página, sin parámetros */
function urlRetornoPago(){
    return location.origin + location.pathname;
}

/** Pide un link de pago para un pedido ya hecho (reintento) y va a pagar */
async function irAPagarPedido(pedidoId, dni, metodo, boton){
    if(boton){ boton.disabled = true; boton.dataset.textoOriginal = boton.dataset.textoOriginal || boton.textContent; boton.textContent = "Abriendo el pago…"; }
    try{
        const r = await fetchAPI(API_URL, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify({ action: "iniciarPagoOnline", pedidoId, dni, metodo, urlRetorno: urlRetornoPago() })
        }, { timeoutMs: 45000, reintentos: 0 });
        const j = await r.json();
        if(j && j.success && j.link){
            _guardarPagoPendiente({ pedidoId, dni, metodo });
            location.href = j.link;
            return;
        }
        mostrarToast((j && j.message) || "No pudimos abrir el pago. Probá de nuevo o coordinalo por WhatsApp.", "error", 6000);
    }catch(e){
        mostrarToast("No pudimos abrir el pago (sin respuesta del servidor). Probá de nuevo.", "error", 6000);
    }
    if(boton){ boton.disabled = false; boton.textContent = boton.dataset.textoOriginal; }
}

/**
 * Al volver de Mercado Pago / Ualá (?pago=ok|error|pendiente&pedido=N):
 * pregunta al servidor cómo quedó (el servidor le pregunta al proveedor) y
 * lo muestra. Mientras el proveedor no confirme, reintenta unos segundos.
 */
async function procesarRetornoDePago(){
    const params = new URLSearchParams(location.search);
    const resultado = params.get("pago");
    const pedidoId = (params.get("pedido") || "").replace(/[^A-Za-z0-9_-]/g, "");
    if(!resultado || !pedidoId) return;

    // Se limpia la dirección: recargar la página no vuelve a mostrar esto
    try{
        ["pago", "pedido", "collection_id", "collection_status", "payment_id", "status", "external_reference", "payment_type", "merchant_order_id", "preference_id", "site_id", "processing_mode", "merchant_account_id"].forEach(k => params.delete(k));
        const q = params.toString();
        history.replaceState(null, "", location.pathname + (q ? "?" + q : "") + location.hash);
    }catch(e){}

    const pendiente = _leerPagosPendientes()[pedidoId] || {};
    let dni = pendiente.dni || "";
    if(!dni){ try{ dni = (JSON.parse(localStorage.getItem(CLAVE_DATOS_CLIENTE) || "{}") || {}).clienteDni || ""; }catch(e){} }

    const modalEl = document.getElementById("pagoResultadoModal");
    if(!modalEl || typeof bootstrap === "undefined") return;
    const icono = document.getElementById("pagoResIcono");
    const titulo = document.getElementById("pagoResultadoTitulo");
    const texto = document.getElementById("pagoResTexto");
    const btnReintentar = document.getElementById("pagoResReintentar");
    const btnWhatsapp = document.getElementById("pagoResWhatsapp");
    document.getElementById("pagoResNumero").textContent = pedidoId;
    document.getElementById("pagoResVerEstado").onclick = () => {
        bootstrap.Modal.getInstance(modalEl)?.hide();
        abrirConsultaPedido();
        setTimeout(() => {
            const id = document.getElementById("consultaPedidoId"), d = document.getElementById("consultaDni");
            if(id) id.value = pedidoId; if(d) d.value = dni || "";
        }, 350);
    };
    const mostrar = (clase, t, x, conReintento) => {
        icono.className = "pr-check" + (clase ? " " + clase : "");
        icono.textContent = clase === "error" ? "!" : (clase === "pendiente" ? "…" : "✓");
        titulo.textContent = t; texto.textContent = x;
        btnReintentar.classList.toggle("d-none", !conReintento || !pendiente.metodo || !dni);
        btnReintentar.onclick = () => irAPagarPedido(pedidoId, dni, pendiente.metodo, btnReintentar);
        if(pendiente.urlWhatsapp){ btnWhatsapp.href = pendiente.urlWhatsapp; btnWhatsapp.classList.remove("d-none"); }
        else btnWhatsapp.classList.add("d-none");
    };
    mostrar("pendiente", "Verificando tu pago…", "Estamos confirmando el pago con " + (NOMBRE_METODO_PAGO[pendiente.metodo] || "el medio de pago") + ". Esto puede tardar unos segundos.", false);
    bootstrap.Modal.getOrCreateInstance(modalEl).show();

    if(!dni){
        mostrar("pendiente", "Volviste del pago", "Para ver si el pago se acreditó, consultá el estado del pedido con tu DNI.", false);
        return;
    }

    let estado = "";
    // Si el proveedor dijo "aprobado" o "pendiente", se espera un poco a que lo confirme
    const intentos = resultado === "error" ? 1 : 6;
    for(let i = 0; i < intentos; i++){
        try{
            const r = await fetchAPI(API_URL + (API_URL.indexOf("?") === -1 ? "?" : "&") + "action=verificarPagoOnline&pedidoId=" + encodeURIComponent(pedidoId) + "&dni=" + encodeURIComponent(dni), { cache: "no-store" }, { timeoutMs: 30000, reintentos: 1 }); // en fetchAPI "reintentos" es la cantidad de intentos: 0 = ninguno
            const j = await r.json();
            if(j && j.success) estado = j.estado;
            if(estado === "PAGADO") break;
        }catch(e){}
        if(i < intentos - 1) await new Promise(res => setTimeout(res, 4000));
    }

    if(estado === "PAGADO"){
        _quitarPagoPendiente(pedidoId);
        mostrar("", "¡Pago confirmado!", "Recibimos el pago de tu pedido. Te avisamos cuando lo despachemos.", false);
    } else if(resultado === "error" || estado === "RECHAZADO"){
        mostrar("error", "El pago no se completó", "Tu pedido sigue registrado. Podés intentar pagar de nuevo o coordinar el pago por WhatsApp.", true);
    } else {
        mostrar("pendiente", "Pago en proceso", "Todavía no se acreditó (si pagaste en efectivo, puede tardar hasta que lo procesen). Cuando se acredite, el pedido se marca como pagado solo.", resultado !== "pendiente");
    }
}

/* ---- Id del intento de pedido, persistente entre recargas (v2.8.2) ---- */
const CLAVE_ID_OPERACION_PEDIDO = "pedido_en_envio_v1";
const VIGENCIA_ID_OPERACION_MS = 6 * 60 * 60 * 1000; // lo que el servidor recuerda un reintento

function huellaPedido(dni, total, cupon){
    const lineas = estado.carrito
        .map(i => [String(i.CODIGO), String(i.COLOR || ""), i._esCaja ? 1 : 0, Number(i.cantidad) || 0].join("|"))
        .sort();
    return JSON.stringify([String(dni || "").replace(/\D/g, ""), Math.round(Number(total) || 0), String(cupon || ""), lineas]);
}

function idOperacionPedidoPara(huella){
    try{
        const g = JSON.parse(localStorage.getItem(CLAVE_ID_OPERACION_PEDIDO) || "null");
        if(g && g.id && g.huella === huella && Date.now() - Number(g.ts || 0) < VIGENCIA_ID_OPERACION_MS) return g.id;
    }catch(e){}
    const id = (window.crypto && crypto.randomUUID)
        ? crypto.randomUUID().replace(/-/g, "")
        : ("op" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
    try{ localStorage.setItem(CLAVE_ID_OPERACION_PEDIDO, JSON.stringify({ id, huella, ts: Date.now() })); }catch(e){}
    return id;
}

function olvidarIdOperacionPedido(){
    estado.idOperacionPedido = null;
    try{ localStorage.removeItem(CLAVE_ID_OPERACION_PEDIDO); }catch(e){}
}

async function checkoutWhatsapp(){

    // Primera línea de defensa contra doble envío: si ya hay un pedido
    // en curso, no hace nada más — ni siquiera vuelve a validar.
    if(enviandoPedido) return;
    activarCargaCheckout();

    // La configuración del negocio (de donde sale whatsappNumero) ya NO se
    // espera acá: el pedido se manda en paralelo y recién antes de abrir
    // WhatsApp se espera esa carga (normalmente ya terminó para entonces).

    const nombre = document.getElementById("clienteNombre").value.trim();
    const empresa = document.getElementById("clienteEmpresa").value.trim();
    const direccion = document.getElementById("clienteDireccion").value.trim();
    const localidad = document.getElementById("clienteLocalidad").value.trim();
    const provincia = document.getElementById("clienteProvincia").value.trim();
    const codigoPostal = document.getElementById("clienteCodigoPostal").value.trim();
    const telefono = document.getElementById("clienteTelefono").value.trim();
    const dni = document.getElementById("clienteDni").value.trim();

    limpiarErrorPedido();
    const faltan = CAMPOS_PEDIDO.filter(([id]) => !document.getElementById(id).value.trim());
    if(faltan.length){
        mostrarErrorPedido("Falta completar: " + faltan.map(([, n]) => n).join(", ") + ".", faltan.map(([id]) => id));
        desactivarCargaCheckout();
        return;
    }

    if(transporteEstaBloqueado(empresa)){
        validarCampoTransporte(); // muestra el aviso debajo del campo, por si no lo había visto
        mostrarErrorPedido("No trabajamos con la empresa de transporte indicada. Elegí otra para poder continuar.", ["clienteEmpresa"]);
        desactivarCargaCheckout();
        return;
    }

    if(estado.carrito.length === 0){
        mostrarErrorPedido("Tu carrito está vacío.");
        desactivarCargaCheckout();
        return;
    }

    // Último chequeo antes de enviar: puede haber pasado tiempo desde
    // que se abrió el carrito (o directamente nunca se abrió si el
    // cliente fue directo a completar sus datos con un carrito viejo
    // guardado de una visita anterior). Si algo cambió, se corta acá
    // y se le pide que revise el carrito ya actualizado, en vez de
    // mandar un pedido con datos viejos.
    if(sincronizarCarritoConStockActual()){
        abrirCarrito();
        mostrarErrorPedido("Algunos productos cambiaron (stock o precio): revisá los ajustes arriba del carrito y volvé a enviar.");
        document.getElementById("cart-avisos")?.scrollIntoView({ block: "start", behavior: "smooth" });
        desactivarCargaCheckout();
        return;
    }

    if(estado.carrito.length === 0){
        mostrarErrorPedido("Tu carrito quedó vacío después de actualizar el stock: agregá productos de nuevo.");
        desactivarCargaCheckout();
        return;
    }

    let total = 0;
    estado.carrito.forEach(item => { total += item.PRECIO * item.cantidad; });
    const subtotalPedido = total;
    const descuentoCuponPedido = descuentoDelCupon(subtotalPedido);
    const codigoCuponPedido = descuentoCuponPedido > 0 ? estado.cupon.codigo : "";
    total = Math.round((subtotalPedido - descuentoCuponPedido) * 100) / 100;

    // El mínimo NO se bloquea acá con el valor local (puede estar viejo
    // en caché y frenar pedidos válidos tras bajar el mínimo). La decisión
    // final la toma el servidor con el valor vigente de la hoja.

    try{

        // POST en vez de GET: con varios productos en el carrito, armar
        // todo en la URL (como antes) podía superar el límite de longitud
        // de URL de Safari/iOS y el pedido fallaba sin guardarse. Con el
        // carrito en el body, no hay ese límite. El backend (doPost) ya
        // espera exactamente este formato para action: "guardarPedido".
        // idOperacion: identifica ESTE intento de pedido. Si la respuesta se
        // pierde (timeout / mala señal) y se reintenta, el servidor devuelve
        // el pedido ya guardado en vez de duplicarlo.
        // v2.8.2: el id se guarda en el navegador junto con una "huella" del
        // pedido (productos, cantidades, DNI y total). Antes vivía solo en
        // memoria: si el envío daba timeout y el cliente recargaba la página
        // y volvía a enviar, se creaba un pedido duplicado.
        estado.idOperacionPedido = idOperacionPedidoPara(huellaPedido(dni, total, codigoCuponPedido));
        const cuerpoPedido = JSON.stringify({
            action: "guardarPedido",
            idOperacion: estado.idOperacionPedido,
            nombre,
            empresa,
            direccion,
            localidad,
            provincia,
            codigoPostal,
            telefono,
            dni,
            total,
            cupon: codigoCuponPedido,
            carrito: estado.carrito,
            // Pago online (v2.7.0): el servidor arma el link con el total real
            metodoPago: metodoPagoElegido(),
            urlRetorno: urlRetornoPago()
        });

        let resultado = null;
        let ultimoError = null;
        for(let intento = 1; intento <= 2 && !resultado; intento++){
            try{
                const response = await fetchAPI(API_URL, {
                    method: "POST",
                    headers: { "Content-Type": "text/plain;charset=utf-8" }, // evita preflight CORS contra Apps Script
                    body: cuerpoPedido
                }, { timeoutMs: 90000, reintentos: 0 }); // margen amplio: cortar antes y reintentar podía abrir una segunda ejecución en paralelo
                resultado = await response.json();
            }catch(errIntento){
                ultimoError = errIntento;
                console.warn("Intento " + intento + " de guardar pedido falló:", errIntento);
            }
        }
        if(!resultado) throw ultimoError || new Error("Sin respuesta del servidor");

        // Si el servidor informa un pedido mínimo distinto al que teníamos
        // (config vieja en caché), se actualiza y se avisa.
        if(resultado.pedidoMinimo !== undefined && !isNaN(Number(resultado.pedidoMinimo))){
            pedidoMinimo = Number(resultado.pedidoMinimo);
            try{
                const previa = JSON.parse(localStorage.getItem(CLAVE_CACHE_CONFIG) || "null");
                if(previa){ previa.pedidoMinimo = pedidoMinimo; localStorage.setItem(CLAVE_CACHE_CONFIG, JSON.stringify(previa)); }
            }catch(e){}
            if(typeof actualizarContador === "function") actualizarContador();
        }

        if(!resultado.success && resultado.cuponInvalido){
            // El cupón ya no sirve (se agotó, venció, ya lo usó este DNI…):
            // se quita y se muestra el total sin descuento para que decida.
            olvidarIdOperacionPedido();
            estado.cupon = null;
            abrirCarrito();
            mostrarMensajeCupon(resultado.message || "El cupón ya no se puede usar.", "error");
            mostrarErrorPedido((resultado.message || "El cupón ya no se puede usar.") + " Revisá el total y volvé a enviar el pedido.");
            desactivarCargaCheckout();
            return;
        }

        if(!resultado.success && Array.isArray(resultado.stockInsuficiente) && resultado.stockInsuficiente.length){
            // Otro cliente compró mientras tanto: se ajusta el carrito a lo que
            // queda y se explica cada cambio adentro del carrito.
            olvidarIdOperacionPedido();
            resultado.stockInsuficiente.forEach(f => {
                const disp = Math.max(0, Number(f.disponible) || 0);
                const lineas = estado.carrito.filter(i => f.codigo ? String(i.CODIGO) === String(f.codigo) : i.PRODUCTO === f.producto);
                let restante = disp;
                lineas.forEach(i => { i.STOCK = disp; const n = Math.min(i.cantidad, restante); restante -= n; i.cantidad = n; });
                estado.carrito = estado.carrito.filter(i => i.cantidad > 0);
                anotarAjusteCarrito(disp > 0
                    ? `"${f.producto}": pediste ${f.pedido}, pero ahora quedan ${disp} en stock (otro cliente compró mientras armabas el pedido). Ajustamos la cantidad a ${disp}.`
                    : `"${f.producto}": se agotó mientras armabas el pedido (otro cliente compró las últimas unidades) y lo quitamos del carrito.`);
            });
            guardarCarrito();
            abrirCarrito();
            mostrarErrorPedido("Algunos productos se vendieron mientras armabas el pedido. Ajustamos las cantidades (mirá el detalle arriba del carrito): revisá el total y volvé a enviar.");
            document.getElementById("cart-avisos")?.scrollIntoView({ block: "start", behavior: "smooth" });
            desactivarCargaCheckout();
            return;
        }

        if(!resultado.success){
            if(resultado.pedidoMinimo === undefined) olvidarIdOperacionPedido(); // error definitivo: el próximo intento es un pedido nuevo
            mostrarErrorPedido(resultado.message || "No se pudo guardar el pedido. Intentá de nuevo.");
            desactivarCargaCheckout();
            return;
        }

        // Nunca mandar un WhatsApp sin número de pedido. Si el servidor dijo
        // "ok" pero no devolvió el número, se le vuelve a preguntar con el
        // MISMO idOperacion (no duplica: devuelve el pedido ya guardado).
        if(!resultado.pedidoId){
            console.warn("[pedido] el servidor respondió sin número de pedido:", resultado);
            try{
                const r2 = await fetchAPI(API_URL, {
                    method: "POST",
                    headers: { "Content-Type": "text/plain;charset=utf-8" },
                    body: cuerpoPedido
                }, { timeoutMs: 90000, reintentos: 0 });
                const j2 = await r2.json();
                console.warn("[pedido] segunda consulta:", j2);
                if(j2 && j2.success && j2.pedidoId) resultado = j2;
            }catch(e){ console.warn("[pedido] segunda consulta falló:", e); }
        }
        if(!resultado.pedidoId){
            avisarErrorASoporte("Pedido sin número de pedido", "El servidor respondió OK pero sin número de pedido, también en la segunda consulta.", { respuesta: JSON.stringify(resultado).slice(0, 300) });
            mostrarErrorPedido("No pudimos confirmar el número de tu pedido. Tocá \"Enviar pedido\" de nuevo (no se va a duplicar).");
            desactivarCargaCheckout();
            return;
        }
        if(resultado.version) console.info("[pedido] backend " + resultado.version + " — " + resultado.pedidoId);

        let mensaje = `*PEDIDO ${nombreNegocio.toUpperCase()}*

🧾 Pedido: ${resultado.pedidoId}

👤 Cliente: ${nombre}
🚚 Transporte: ${empresa}
🏠 Dirección: ${direccion}
📍 Localidad: ${localidad} (${provincia})${codigoPostal ? " - CP: " + codigoPostal : ""}
📱 Teléfono: ${telefono}
🆔 DNI/CUIT: ${dni}

`;

        estado.carrito.forEach(item=>{

            const subtotal = item.PRECIO * item.cantidad;

            mensaje += `
• ${item.PRODUCTO}
${item.COLOR ? `Color: ${item.COLOR}\n` : ""}Cantidad: ${item.cantidad}
Subtotal: $${formatearPrecio(subtotal)}

`;
        });

        if(codigoCuponPedido){
            mensaje += `
Subtotal del pedido: $${formatearPrecio(subtotalPedido)}
🎟️ Cupón ${codigoCuponPedido}: -$${formatearPrecio(descuentoCuponPedido)}
`;
        }

        mensaje += `
💰 TOTAL: $${formatearPrecio(total)}
`;
        if(resultado.linkPago){
            mensaje += `💳 Pago: online con ${resultado.proveedorPago || "tarjeta"}
`;
        }

        const resumenRecibido = {
            pedidoId: resultado.pedidoId, total, dni,
            cupon: codigoCuponPedido, descuento: descuentoCuponPedido,
            lineas: estado.carrito.length,
            unidades: estado.carrito.reduce((t, i) => t + (Number(i.cantidad) || 0), 0),
            linkPago: resultado.linkPago || "",
            proveedorPago: resultado.proveedorPago || "",
            errorPago: resultado.errorPago || "",
            metodoPago: metodoPagoElegido()
        };
        guardarDatosCliente();
        _avisosCarrito = [];

        olvidarIdOperacionPedido();
        estado.cupon = null;
        estado.carrito = [];
        localStorage.removeItem("carrito");
        guardarCarrito();

        document.getElementById("cart-items").innerHTML = "";
        document.getElementById("cart-total").innerText = "0";

        const modalElement = document.getElementById("cartModal");
        const modal = bootstrap.Modal.getInstance(modalElement);
        if(modal) modal.hide();

        // Recién ahora hace falta el número de WhatsApp: si la configuración
        // todavía estaba cargando, se espera acá (en paralelo con el envío).
        if(apariencaCargadaPromise){
            try{ await apariencaCargadaPromise; }catch(e){ /* whatsappNumero ya tiene el valor de respaldo */ }
        }

        desactivarCargaCheckout();
        if(typeof actualizarContador === "function") actualizarContador();

        // Antes se abría WhatsApp directo, sin ninguna confirmación en la
        // página. Ahora se muestra "¡Recibimos tu pedido!" con el número, y
        // WhatsApp se abre con un toque (un toque del cliente nunca lo
        // bloquea el navegador).
        const numeroDestino = whatsappNumero ||
            String((typeof CONFIG_NEGOCIO_RESPALDO !== "undefined" && CONFIG_NEGOCIO_RESPALDO.WHATSAPP_NUMERO) || "");
        resumenRecibido.urlWhatsapp = `https://api.whatsapp.com/send?phone=${numeroDestino}&text=${encodeURIComponent(mensaje)}`;
        if(resumenRecibido.linkPago){
            // Para verificar el pago al volver (y ofrecer WhatsApp después)
            _guardarPagoPendiente({ pedidoId: resumenRecibido.pedidoId, dni, metodo: resumenRecibido.metodoPago, urlWhatsapp: resumenRecibido.urlWhatsapp, total });
        }
        setTimeout(() => mostrarPedidoRecibido(resumenRecibido), 350);

    }catch(error){

        console.error(error);
        _anotarErrorCatalogo(error && error.message, "checkout", error && error.stack);
        // Sin internet no es una falla del sistema
        if(navigator.onLine){
            avisarErrorASoporte("No se pudo enviar un pedido: " + String(error && (error.name === "AbortError" ? "el servidor no respondió a tiempo" : error.message) || "error").slice(0, 100),
                "Un cliente tocó Enviar pedido y falló.", { total: typeof estado !== "undefined" ? String(estado.carrito.reduce((t, i) => t + i.PRECIO * i.cantidad, 0)) : "" });
        }

        mostrarErrorPedido(navigator.onLine
            ? "No pudimos registrar el pedido (el servidor no respondió). Tocá Enviar pedido de nuevo: no se va a duplicar."
            : "Sin conexión a internet. Revisá tu conexión y tocá Enviar pedido de nuevo.");

        desactivarCargaCheckout();
    }
}

/* =========================================================
   VOLVER ARRIBA
========================================================= */

let _scrollPendiente = false;
window.addEventListener("scroll", function(){

    // passive + una sola actualización por frame: no frena el scroll
    if(_scrollPendiente) return;
    _scrollPendiente = true;
    requestAnimationFrame(function(){
        _scrollPendiente = false;
        const btn = document.getElementById("scroll-top-btn");
        if(btn) btn.classList.toggle("d-none", window.scrollY <= 400);
    });
}, { passive: true });

/* =========================================================
   SINCRONIZACIÓN AL VOLVER A LA PÁGINA
========================================================= */

window.addEventListener("pageshow", function(){

    estado.carrito = leerCarritoGuardado();

    actualizarContador();
});

// Recalcula la altura reservada para la barra del pedido mínimo si
// cambia el ancho de pantalla (p. ej. al rotar el celular), ya que
// el texto puede pasar de una a dos líneas y cambiar su alto real.
window.addEventListener("resize", function(){

    const cont = document.getElementById("minimo-progress");
    if(cont && !cont.classList.contains("d-none")){
        document.documentElement.style.setProperty("--minimo-bar-h", cont.offsetHeight + "px");
    }
});

/* =========================================================
   APARIENCIA (BANNER + TEMA) — DESDE GOOGLE SHEETS
   Se trae de la misma hoja CONFIGURACION que usa el panel
   admin, así ambos quedan siempre sincronizados.
========================================================= */

const CLAVE_CACHE_CONFIG = "config_negocio_cache_v1";

async function aplicarApariencia(){

    // Si ya visitó antes, se aplica al instante la última config guardada
    // (incluye el pedido mínimo) y luego se refresca desde el servidor.
    try{
        const previa = JSON.parse(localStorage.getItem(CLAVE_CACHE_CONFIG) || "null");
        if(previa && typeof previa === "object") aplicarConfigApariencia(previa);
    }catch(e){ /* caché ilegible: se ignora */ }

    try{

        // 30 s: Apps Script en frío puede pasar los 10 s; abortar antes
        // dejaba la config (y el pedido mínimo) sin cargar.
        // Reutiliza la misma promesa que config.js (una sola consulta por carga)
        let data;
        if(typeof obtenerConfiguracionNegocioCruda === "function"){
            data = await obtenerConfiguracionNegocioCruda(API_URL);
        }else{
            const res = await fetchAPI(API_URL_LECTURA + "?action=configuracionNegocio", {}, { timeoutMs: 30000 });
            data = await res.json();
        }

        if(!data.success || !data.config) return;

        try{ localStorage.setItem(CLAVE_CACHE_CONFIG, JSON.stringify(data.config)); }catch(e){}

        aplicarConfigApariencia(data.config);

    }catch(err){
        // Si falla, la página sigue mostrando los valores fijos del HTML
        // (o la última config guardada en este navegador).
        console.error("No se pudo cargar la apariencia desde Sheets:", err);
    }
}

function aplicarConfigApariencia(cfg){

    try{

        // --- Tema de color ---
        const tema = (cfg.tema || "navy").toLowerCase();
        document.body.setAttribute("data-tema", tema);


        // --- Texto e ícono del encabezado (navbar) ---
        const navbarTextoEl = document.getElementById("navbar-brand-texto");
        const navbarIconoEl = document.getElementById("navbar-brand-icono");

        if(navbarTextoEl && cfg.navbarTexto){
            navbarTextoEl.textContent = cfg.navbarTexto;
        }
        if(navbarIconoEl && cfg.navbarIcono){
            navbarIconoEl.textContent = cfg.navbarIcono;
        }

        // --- Gradiente propio (opcional, pisa el tema de arriba) ---
        if(cfg.gradPersonalizado && cfg.gradA && cfg.gradB){
            document.body.style.setProperty("--grad-a", cfg.gradA);
            document.body.style.setProperty("--grad-b", cfg.gradB);
        }else{
            document.body.style.removeProperty("--grad-a");
            document.body.style.removeProperty("--grad-b");
        }

        // --- Tema de temporada (Navidad, Día del Niño…) — después del gradiente, para que sus colores ganen ---
        // ?vistaTemporada=<id> muestra uno sin guardarlo (botón "Vista previa" del panel)
        try{
            if(window.VeekTemporadas){
                const qs = new URLSearchParams(location.search);
                const forzar = qs.get("vistaTemporada");
                const opciones = forzar ? { forzar, animacion: qs.get("anim") !== "0", colores: qs.get("colores") !== "0" } : {};
                const t = window.VeekTemporadas.aplicarCatalogo(cfg.temporada, opciones);
                window.__temporadaCartel = t ? (forzar ? (qs.get("cartel") !== null ? qs.get("cartel") : t.cartel) : ((cfg.temporada && cfg.temporada.cartel) || "")) : "";
            }
        }catch(errTemp){ console.warn("Tema de temporada:", errTemp); }

        aplicarBannerTop([cfg.bannerTopMensajes || "", window.__temporadaCartel || ""].filter(Boolean).join("\n"));
        // --- Título / subtítulo del banner ---
        // Si vienen vacíos desde Configuración, se ocultan del todo (en vez
        // de dejar el texto de respaldo del HTML para siempre) — pensado
        // para cuando el banner ya es una imagen con su propio diseño y
        // texto incorporado, que no necesita nada del sistema superpuesto.
        const tituloEl = document.getElementById("hero-titulo");
        const subtituloEl = document.getElementById("hero-subtitulo");

        const tituloVacio = !cfg.bannerTitulo || !cfg.bannerTitulo.trim();

        if(tituloEl){
            if(tituloVacio){
                tituloEl.style.display = "none";
            }else{
                tituloEl.textContent = cfg.bannerTitulo;
                tituloEl.style.display = "";
            }
        }

        if(subtituloEl){
            if(!cfg.bannerSubtitulo || !cfg.bannerSubtitulo.trim()){
                subtituloEl.style.display = "none";
            }else{
                subtituloEl.textContent = cfg.bannerSubtitulo;
                subtituloEl.style.display = "";
            }
        }

        // --- Imagen de fondo del banner (opcional) ---
        const heroEl = document.getElementById("hero");

        if(heroEl && !cfg.bannerImagen){
            heroEl.style.removeProperty("--hero-bg-img");
            heroEl.classList.remove("hero--imagen","hero--sin-degradado");
        }
        if(heroEl && cfg.bannerImagen){
            // El banner incluido en el sitio tiene versión WebP (≈75 KB en
            // vez de ≈200 KB): se usa si el navegador la soporta.
            let fondoHero = `url("${cfg.bannerImagen}")`;
            if(/(^|\/)img\/banner-hero\.png$/.test(cfg.bannerImagen) &&
               window.CSS && CSS.supports("background-image", 'image-set(url("a.webp") type("image/webp"))')){
                const webp = cfg.bannerImagen.replace(/\.png$/, ".webp");
                fondoHero = `image-set(url("${webp}") type("image/webp"), url("${cfg.bannerImagen}") type("image/png"))`;
            }
            heroEl.style.setProperty("--hero-bg-img", fondoHero);
            heroEl.classList.add("hero--imagen");

            // Si no hay título de texto del sistema, tampoco hace falta el
            // oscurecido que existe solo para que ese texto se lea bien
            // sobre la foto — así la imagen del banner se ve nítida, sin
            // ningún velo encima.
            heroEl.classList.toggle("hero--sin-degradado", tituloVacio && !cfg.bannerSubtitulo);
        }

        // --- Título de la pestaña del navegador ---
        // El resto de los metadatos SEO/OG/Twitter/schema.org los aplica
        // aplicarConfigSEO() en config.js (ver el script inline al final
        // de index.html) — no se duplica acá para evitar dos fetches y
        // dos escrituras compitiendo sobre los mismos meta tags.
        if(cfg.nombre){
            document.title = cfg.nombre;
            nombreNegocio = cfg.nombre;
        }

        // --- Sección "Beneficios" (chips bajo el banner) ---
        tienda.config(cfg);
        aplicarBeneficios(cfg);

    }catch(err){
        console.error("No se pudo aplicar la apariencia:", err);
    }
}

/**
 * Limpia un número de teléfono dejando solo dígitos y un "+" inicial
 * opcional, para armar un link tel: válido a partir de lo que el
 * admin haya escrito en Sheets (con guiones, espacios, paréntesis, etc).
 */
function limpiarTelefonoParaLink(telefono){
    return String(telefono || "").trim().replace(/[^\d+]/g, "");
}

/**
 * Devuelve el número de teléfono "para mostrar": igual a
 * limpiarTelefonoParaLink pero además le saca el código de país
 * argentino (549 / +549) del inicio, para mostrarlo más corto
 * en el modal de ubicación.
 */
function limpiarTelefonoParaMostrar(telefono){
    return limpiarTelefonoParaLink(telefono).replace(/^\+?549/, "");
}

/**
 * Muestra u oculta un chip de la sección Beneficios según tenga
 * contenido o no, para no dejar espacios vacíos en la fila.
 */
function configurarChipBeneficio(wrapId, visible){
    const wrap = document.getElementById(wrapId);
    if(wrap) wrap.classList.toggle("d-none", !visible);
}

function aplicarBeneficios(cfg){

    // --- WhatsApp: actualiza el botón flotante y la variable de checkout ---
    const numeroWa = limpiarTelefonoParaLink(cfg.beneficioWhatsappNumero) || whatsappNumero ||
        String((typeof CONFIG_NEGOCIO_RESPALDO !== "undefined" && CONFIG_NEGOCIO_RESPALDO.WHATSAPP_NUMERO) || "");
    whatsappNumero = numeroWa;

    const btnFlotanteWa = document.getElementById("whatsapp-float-btn");
    if(btnFlotanteWa){
        btnFlotanteWa.href = `https://wa.me/${numeroWa}`;
    }

    // --- Instagram ---
    const instagramRaw = String(cfg.beneficioInstagramUrl || "").trim();
    // Puede ser "@usuario" (solo texto, sin link) o una URL http(s); nunca javascript:
    const instagramUrl = (/^[a-z][a-z0-9+.-]*:/i.test(instagramRaw) && !urlHttpSegura(instagramRaw)) ? "" : instagramRaw;
    const instagramEl = document.getElementById("beneficio-instagram");
    const instagramTextoEl = document.getElementById("beneficio-instagram-texto");

    if(instagramEl && instagramTextoEl && instagramUrl){
        instagramEl.href = esLinkValido(instagramUrl)
            ? (/^https?:/i.test(instagramUrl) ? instagramUrl : "https://"+instagramUrl)
            : "https://www.instagram.com/"+encodeURIComponent(instagramUrl.replace(/^@/,""))+"/";
        // Si pegaron solo "@usuario" o "usuario", se usa como texto;
        // si es una URL completa, se muestra "Instagram" como texto fijo.
        instagramTextoEl.textContent = instagramUrl.startsWith("http")
            ? "Instagram"
            : instagramUrl;
    }
    configurarChipBeneficio("beneficio-instagram-wrap", !!instagramUrl);

    // --- Teléfono 1 ---
    const tel1 = String(cfg.beneficioTelefono1 || "").trim();
    const tel1El = document.getElementById("beneficio-telefono1");
    const tel1TextoEl = document.getElementById("beneficio-telefono1-texto");

    if(tel1El && tel1TextoEl && tel1){
        tel1El.href = "https://wa.me/" + limpiarTelefonoParaLink(tel1);
        tel1TextoEl.textContent = "WhatsApp";
    }
    configurarChipBeneficio("beneficio-telefono1-wrap", !!tel1);

    // --- Teléfono 2 ---
    const tel2 = String(cfg.beneficioTelefono2 || "").trim();
    const tel2El = document.getElementById("beneficio-telefono2");
    const tel2TextoEl = document.getElementById("beneficio-telefono2-texto");

    if(tel2El && tel2TextoEl && tel2){
        tel2El.href = "https://wa.me/" + limpiarTelefonoParaLink(tel2);
        tel2TextoEl.textContent = "WhatsApp";
    }
    configurarChipBeneficio("beneficio-telefono2-wrap", !!tel2);

    // --- Dirección: chip que abre el modal de ubicación ---
    const direccion = String(cfg.beneficioDireccion || cfg.direccion || "").trim();
    const direccionTextoEl = document.getElementById("beneficio-direccion-texto");

    if(direccionTextoEl && direccion){
        direccionTextoEl.textContent = direccion;
    }
    configurarChipBeneficio("beneficio-direccion-wrap", !!direccion);

    // --- Modal de ubicación: minimapa + dirección + teléfonos ---
    // Se completa siempre que haya al menos dirección o algún teléfono
    // cargado en el panel admin, aunque el chip de dirección de arriba
    // (que es el que lo abre) solo se muestra si hay dirección.
    const mapaWrap = document.getElementById("modalUbicacion-mapa-wrap");
    const mapaIframe = document.getElementById("modalUbicacion-mapa-iframe");

    if(mapaWrap && mapaIframe){
        if(direccion){
            // Embed público de Google Maps — no requiere API key
            mapaIframe.src = "https://maps.google.com/maps?q=" + encodeURIComponent(direccion) + "&z=15&output=embed";
            mapaWrap.classList.remove("d-none");
        } else {
            mapaIframe.src = "";
            mapaWrap.classList.add("d-none");
        }
    }

    const modalDireccionEl = document.getElementById("modalUbicacion-direccion");
    if(modalDireccionEl){
        modalDireccionEl.querySelector("span").textContent = direccion;
        modalDireccionEl.classList.toggle("d-none", !direccion);
    }

    const modalTel1El = document.getElementById("modalUbicacion-telefono1");
    if(modalTel1El){
        modalTel1El.href = "https://wa.me/" + limpiarTelefonoParaLink(tel1);
        modalTel1El.querySelector("span").textContent = limpiarTelefonoParaMostrar(tel1);
        modalTel1El.classList.toggle("d-none", !tel1);
    }

    const modalTel2El = document.getElementById("modalUbicacion-telefono2");
    if(modalTel2El){
        modalTel2El.href = "https://wa.me/" + limpiarTelefonoParaLink(tel2);
        modalTel2El.querySelector("span").textContent = limpiarTelefonoParaMostrar(tel2);
        modalTel2El.classList.toggle("d-none", !tel2);
    }

    const modalComoLlegarEl = document.getElementById("modalUbicacion-comofllegar");
    if(modalComoLlegarEl){
        if(direccion){
            modalComoLlegarEl.href = "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(direccion);
            modalComoLlegarEl.classList.remove("d-none");
        } else {
            modalComoLlegarEl.classList.add("d-none");
        }
    }

    // --- Textos libres (si el contenido es un link, se muestra como
    // botón clickable con el nombre de la red social detectada en vez
    // del texto plano original) ---
    const texto1 = String(cfg.beneficioTextoLibre1 || "").trim();
    renderBeneficioTextoLibre("beneficio-texto1-wrap", texto1);
    configurarChipBeneficio("beneficio-texto1-wrap", !!texto1);

    const texto2 = String(cfg.beneficioTextoLibre2 || "").trim();
    renderBeneficioTextoLibre("beneficio-texto2-wrap", texto2);
    configurarChipBeneficio("beneficio-texto2-wrap", !!texto2);

    document.querySelector(".beneficios").hidden = !document.querySelector("#beneficios-row > :not(.d-none)");
    // Pedido mínimo configurable
    const minimoConfigurado = Number(cfg.pedidoMinimo);
    if(!isNaN(minimoConfigurado) && minimoConfigurado >= 0){
        pedidoMinimo = minimoConfigurado;
    }

    // Recalcula la barra de progreso del mínimo por si el carrito ya
    // traía productos de una visita anterior (localStorage) antes de
    // que llegara este valor configurado del negocio.
    actualizarContador();

    // Transportes que el negocio no trabaja — el cliente no puede
    // escribirlos en el campo "Transporte" del carrito (ver
    // validarCampoTransporte()).
    transportesNoDisponibles = String(cfg.transportesNoDisponibles || "")
        .split("\n")
        .map(normalizarTextoTransporte)
        .filter(Boolean);

    // Popup promocional — se muestra si está activo y tiene imagen
    cargarPopupPromo(cfg);
}

/**
 * Muestra la franja superior con los mensajes configurados desde
 * Configuración → "Banner superior" (uno por línea). Si no hay
 * ningún mensaje, la franja queda oculta y el navbar/contenido vuelven
 * a su posición normal (--top-banner-h en 0). Con más de un mensaje,
 * rota entre ellos cada pocos segundos con un fade simple.
 */
let bannerTopIntervalId = null;
if(window.ResizeObserver){
    new ResizeObserver(([entry])=>{
        document.documentElement.style.setProperty("--top-banner-h",entry.target.offsetHeight+"px");
    }).observe(document.getElementById("top-banner"));
}

function aplicarBannerTop(mensajesTexto){
    const banner = document.getElementById("top-banner");
    const track = document.getElementById("top-banner-track");
    if(!banner || !track) return;

    if(bannerTopIntervalId){
        clearInterval(bannerTopIntervalId);
        bannerTopIntervalId = null;
    }

    const mensajes = String(mensajesTexto || "")
        .split(/\r\n?|\n|\\n/)
        .map(m => m.trim())
        .filter(m => m.length > 0);

    if(mensajes.length === 0){
        banner.classList.add("d-none");
        document.documentElement.style.setProperty("--top-banner-h", "0px");
        return;
    }

    track.innerHTML = mensajes
        .map((m, i) => `<span class="msg${i === 0 ? " activo" : ""}">${escapeHtml(m)}</span>`)
        .join("");

    banner.classList.remove("d-none");

    // La altura real (34px definidos en CSS para .top-banner-track,
    // pero se mide en vivo por si el texto necesita más de una línea
    // en pantallas angostas) se aplica recién después de que el
    // navegador ya puso la franja en el DOM, para que la medición sea
    // exacta — sin esto, podría medir 0 y dejar el navbar mal ubicado.
    requestAnimationFrame(() => {
        const alturaReal = banner.offsetHeight;
        document.documentElement.style.setProperty("--top-banner-h", alturaReal + "px");
    });

    if(mensajes.length > 1){
        let indiceActual = 0;
        bannerTopIntervalId = setInterval(() => {
            const spans = track.querySelectorAll(".msg");
            spans[indiceActual].classList.remove("activo");
            indiceActual = (indiceActual + 1) % spans.length;
            spans[indiceActual].classList.add("activo");
        }, 4000);
    }
}

/**
 * Lista de redes sociales/plataformas que se reconocen por su dominio,
 * con el nombre y la clase de ícono (Bootstrap Icons) que se muestran
 * en el chip cuando el texto libre es un link a ese sitio. Si el link
 * no coincide con ninguna, se usa el genérico "Visitar enlace" (ver
 * más abajo).
 */
const REDES_SOCIALES_CONOCIDAS = [
    { dominio: "tiktok.com",     nombre: "TikTok",    iconoClase: "bi-tiktok" },
    { dominio: "instagram.com",  nombre: "Instagram", iconoClase: "bi-instagram" },
    { dominio: "facebook.com",   nombre: "Facebook",  iconoClase: "bi-facebook" },
    { dominio: "fb.com",         nombre: "Facebook",  iconoClase: "bi-facebook" },
    { dominio: "wa.me",          nombre: "WhatsApp",  iconoClase: "bi-whatsapp" },
    { dominio: "whatsapp.com",   nombre: "WhatsApp",  iconoClase: "bi-whatsapp" },
    { dominio: "youtube.com",    nombre: "YouTube",   iconoClase: "bi-youtube" },
    { dominio: "youtu.be",       nombre: "YouTube",   iconoClase: "bi-youtube" },
    { dominio: "twitter.com",    nombre: "Twitter",   iconoClase: "bi-twitter-x" },
    { dominio: "x.com",          nombre: "X",         iconoClase: "bi-twitter-x" },
    { dominio: "linkedin.com",   nombre: "LinkedIn",  iconoClase: "bi-linkedin" },
    { dominio: "t.me",           nombre: "Telegram",  iconoClase: "bi-telegram" }
];

/** Returns {nombre, iconoClase} for a known social network, by matching its domain against the URL */
function detectarRedSocial(url){
    const urlMin = url.toLowerCase();
    const encontrada = REDES_SOCIALES_CONOCIDAS.find(r => urlMin.includes(r.dominio));
    return encontrada || { nombre: "Visitar enlace", iconoClase: "bi-link-45deg" };
}

/** Returns true if the text looks like a URL (with or without an explicit http(s):// scheme) */
function esLinkValido(texto){
    if(/^https?:\/\//i.test(texto)) return true;
    // También se acepta sin "https://" adelante (ej. "tiktok.com/@negocio"),
    // siempre que tenga la forma de un dominio con algo después.
    return /^[a-z0-9.-]+\.[a-z]{2,}\/?\S*$/i.test(texto);
}

/**
 * Pinta el contenido de un chip de "texto libre": si el texto es un
 * link, lo muestra como botón clickable (mismo estilo que el chip de
 * Instagram) con el nombre de la red social detectada; si no, lo
 * muestra como antes, como texto plano sin link.
 */
function renderBeneficioTextoLibre(idWrap, texto){
    const wrap = document.getElementById(idWrap);
    if(!wrap) return;

    if(!texto){
        wrap.innerHTML = `<span class="beneficio-item"></span>`;
        return;
    }

    if(esLinkValido(texto)){
        const href = /^https?:\/\//i.test(texto) ? texto : ("https://" + texto);
        const { nombre, iconoClase } = detectarRedSocial(texto);

        wrap.innerHTML = `
            <a href="${escapeHtml(href)}" class="beneficio-item beneficio-link" data-red="${escapeHtml(iconoClase.replace(/^bi-/, ""))}" target="_blank" rel="noopener">
                <svg class="bi-icon"><use href="#${escapeHtml(iconoClase.replace(/^bi-/, "ic-"))}"></use></svg> <span>${escapeHtml(nombre)}</span>
            </a>
        `;
    } else {
        wrap.innerHTML = `<span class="beneficio-item">${escapeHtml(texto)}</span>`;
    }
}

/* =========================================================
   DESCARGA DE CATÁLOGO EN PDF
   El PDF lo arma la app de escritorio una vez por día (al abrirse la
   caja principal, o a mano desde Configuración → Catálogo web) y lo
   publica en Drive — ver desktop/src/catalogo-pdf.js y subirCatalogoPDF
   en code.gs. Acá no se genera nada: solo se pide el link ya listo
   (?action=catalogoPDFInfo) y se abre para descargar. Por eso el
   botón responde casi al instante en vez de tener que armar el PDF
   en el navegador del cliente cada vez que lo aprieta.
========================================================= */

/** Main entry point: pide el link del catálogo PDF ya generado y lo descarga */
async function descargarCatalogoPDF(){

    const btn = document.getElementById("btn-descargar-pdf");
    const textoOriginal = btn ? btn.innerHTML : "";
    if(btn){ btn.disabled = true; btn.innerHTML = "⏳ Preparando..."; }

    try{

        const response = await fetchAPI(API_URL_LECTURA + "?action=catalogoPDFInfo");
        const data = await response.json();

        if(!data.success){
            mostrarToast(data.message || "No se pudo obtener el catálogo en PDF.", "error");
            return;
        }

        // Descarga directa del archivo ya generado en Drive.
        const link = document.createElement("a");
        link.href = data.url;
        link.target = "_blank";
        link.rel = "noopener";
        document.body.appendChild(link);
        link.click();
        link.remove();

        mostrarToast("Descargando catálogo...", "success");

    }catch(error){
        console.error("Error al descargar el catálogo PDF:", error);
        mostrarToast("No se pudo descargar el catálogo. Intentá de nuevo.", "error");
    }finally{
        if(btn){ btn.disabled = false; btn.innerHTML = textoOriginal; }
    }
}


/* =========================================================
   INICIO
========================================================= */

// Inicialización: primero fijar API_URL desde config.js, luego
// apariencia y productos para que API_URL ya esté lista.
(async () => {
  // v2.8.2: la pantalla de carga tapa la página como mucho 6 segundos desde
  // que abre (aunque la configuración del negocio tarde en llegar); después
  // se ven las tarjetas "esqueleto" hasta que llega el catálogo.
  setTimeout(() => {
    const grilla = document.getElementById("productos");
    if(grilla && !grilla.children.length) mostrarSkeleton();
    quitarPantallaCarga();
  }, 6000);
  const copiaInicial = leerCatalogoLocal();
  if(copiaInicial){
    try {
      const previa = JSON.parse(localStorage.getItem(CLAVE_CACHE_CONFIG)||"null");
      if(previa) aplicarConfigApariencia(previa);
      procesarProductos(copiaInicial);
      tienda.aviso("Actualizando precios y disponibilidad…");
      quitarPantallaCarga();
    } catch(e){console.warn("No se pudo mostrar la copia guardada",e)}
  }
  await cargarConfigCliente();
  apariencaCargadaPromise = aplicarApariencia();
  actualizarContador();
  await cargarProductos();
  // Si viene de pagar con Mercado Pago / Ualá (v2.7.0): con la página ya
  // cargada, para que el aviso no aparezca encima de la pantalla de carga
  procesarRetornoDePago();
  abrirProductoDesdeURL();
  abrirCategoriaDesdeURL();
})();

/* =========================================================
   SEGUIMIENTO DE PEDIDO
========================================================= */

function abrirConsultaPedido() {
  resetConsultaPedido();
  const modal = bootstrap.Modal.getOrCreateInstance(document.getElementById("modalConsultaPedido"));
  modal.show();
  setTimeout(() => document.getElementById("consultaPedidoId").focus(), 300);
}

function resetConsultaPedido() {
  document.getElementById("consultaForm").style.display = "block";
  document.getElementById("consultaResultado").style.display = "none";
  document.getElementById("consultaPedidoId").value = "";
  document.getElementById("consultaDni").value = "";
  document.getElementById("consultaError").classList.add("d-none");
  document.getElementById("consultaError").textContent = "";
  const btn = document.getElementById("btnConsultar");
  btn.disabled = false;
  btn.textContent = "Consultar";
}

/** "28/12 · 10:30" a partir de una fecha ISO o "yyyy-MM-dd HH:mm:ss"; vacío si no hay. */
function fechaPasoPedido(valor) {
  if (!valor) return "";
  const d = new Date(String(valor).replace(/^(\d{4}-\d{2}-\d{2}) /, "$1T"));
  if (isNaN(d)) return "";
  return d.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit" }) + " · " +
         d.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hour12: false });
}

/** Línea de tiempo del pedido, al estilo del seguimiento de un correo. */
function lineaTiempoPedido(p) {
  const paso = (titulo, detalle, fecha, hecho) => ({ titulo, detalle, fecha, hecho });
  const recibido = paso("Pedido recibido", "Ya tenemos tu pedido.", p.FECHA, true);
  let pasos;
  if (p.ESTADO === "CANCELADO") {
    pasos = [recibido, { ...paso("Pedido cancelado", "Si tenés dudas, escribinos.", p.FECHA_CANCELADO, true), cancelado: true }];
  } else {
    const enviado = p.ESTADO === "ENVIADO";
    const preparando = enviado || p.ESTADO === "PREPARANDO" || p.COMPROBADO;
    pasos = [recibido,
      paso("En preparación", "Estamos armando tu pedido.", p.FECHA_PREPARANDO, preparando),
      paso("Comprobado", "Revisamos tus productos.", p.COMPROBADO ? p.FECHA_COMPROBADO : "", !!p.COMPROBADO),
      paso("Enviado", p.EMPRESA ? "Va por " + p.EMPRESA + "." : "Tu pedido está en camino.", p.FECHA_ENVIADO, enviado)];
    // Enviado sin comprobar: no se muestra un paso que no se hizo
    if (enviado && !p.COMPROBADO) pasos.splice(2, 1);
  }
  const ultimo = pasos.map(x => x.hecho).lastIndexOf(true);
  return `<ol class="seguimiento">${pasos.map((x, i) => {
    const clases = [x.hecho ? "hecho" : "pendiente", i === ultimo ? "actual" : "", x.cancelado ? "cancelado" : ""].join(" ").trim();
    const fecha = x.hecho ? fechaPasoPedido(x.fecha) : "";
    return `<li class="${clases}"${i === ultimo ? ' aria-current="step"' : ""}>
      <span class="punto" aria-hidden="true">${x.cancelado ? "✕" : (x.hecho ? "✓" : "")}</span>
      <div><strong>${escapeHtml(x.titulo)}</strong>${x.hecho ? "" : '<span class="visually-hidden"> (pendiente)</span>'}
        ${x.hecho ? `<small>${escapeHtml(x.detalle)}</small>` : ""}
        ${fecha ? `<time>${escapeHtml(fecha)}</time>` : ""}</div>
    </li>`;
  }).join("")}</ol>`;
}

async function ejecutarConsultaPedido() {
  // Pedidos nuevos: 1001, 1002…; los viejos (PED-xxxxxx) también se encuentran
  const pedidoId = document.getElementById("consultaPedidoId").value.trim().replace(/^#/, "");
  const dni = document.getElementById("consultaDni").value.trim();
  const errorBox = document.getElementById("consultaError");

  errorBox.classList.add("d-none");

  if (!pedidoId || !dni) {
    errorBox.textContent = "Completá el número de pedido y tu DNI.";
    errorBox.classList.remove("d-none");
    return;
  }

  const btn = document.getElementById("btnConsultar");
  btn.disabled = true;
  btn.textContent = "Consultando...";

  try {
    // Con timeout (fetchAPI). Va directo a Apps Script, NUNCA por el caché:
    // son datos personales. Se limita en el servidor/Worker el número de intentos.
    const response = await fetchAPI(
      API_URL + "?action=consultarPedido&pedidoId=" + encodeURIComponent(pedidoId) + "&dni=" + encodeURIComponent(dni),
      {}, { timeoutMs: 20000, reintentos: 1 }
    );
    const data = await response.json();

    if (!data.success) {
      errorBox.textContent = data.message || "No se pudo consultar el pedido.";
      errorBox.classList.remove("d-none");
      btn.disabled = false;
      btn.textContent = "Consultar";
      return;
    }

    const { pedido, items } = data;
    const simbolo = String(pedido.MONEDA || "ARS").toUpperCase() === "USD" ? "US$" : "$";
    const fecha = pedido.FECHA ? new Date(pedido.FECHA).toLocaleDateString("es-AR", {day:"2-digit", month:"2-digit", year:"numeric"}) : "—";

    const itemsHtml = items.map(i =>
      `<div style="display:flex;justify-content:space-between;padding:5px 0;border-bottom:1px solid #eee;font-size:13px;">
        <span>${escapeHtml(i.cantidad)}x ${escapeHtml(i.PRODUCTO)}</span>
        <span style="font-weight:600;">${simbolo}${Number(i.subtotal || 0).toLocaleString("es-AR")}</span>
      </div>`
    ).join("");

    const envioHtml = escapeHtml([pedido.DIRECCION, pedido.LOCALIDAD, pedido.PROVINCIA].filter(Boolean).join(", "));

    document.getElementById("consultaResultadoBody").innerHTML = `
      <div style="border-radius:12px;background:#f7f8fa;padding:16px;margin-bottom:12px;">
        <div style="font-size:11px;font-weight:700;color:#6b7585;letter-spacing:.06em;text-transform:uppercase;margin-bottom:4px;">${escapeHtml(pedido.PEDIDO_ID)} · ${escapeHtml(fecha)}</div>
        <div style="font-size:17px;font-weight:800;color:#0b1633;">${escapeHtml(pedido.NOMBRE)}</div>
      </div>

      ${lineaTiempoPedido(pedido)}

      ${envioHtml ? `<div style="font-size:13px;color:#6b7585;margin-bottom:4px;">📍 ${envioHtml}</div>` : ""}
      ${pedido.EMPRESA ? `<div style="font-size:13px;color:#6b7585;margin-bottom:12px;">🚚 Transporte: ${escapeHtml(pedido.EMPRESA)}</div>` : `<div style="margin-bottom:12px;"></div>`}

      <div style="background:#fff;border-radius:10px;padding:12px;border:1px solid #e2e6ed;">
        <div style="font-size:12px;font-weight:700;color:#6b7585;text-transform:uppercase;letter-spacing:.05em;margin-bottom:8px;">Resumen del pedido</div>
        ${itemsHtml}
        <div style="display:flex;justify-content:space-between;padding-top:10px;font-weight:800;font-size:15px;color:#0b1633;">
          <span>Total</span>
          <span>${simbolo}${Number(pedido.TOTAL || 0).toLocaleString("es-AR")}</span>
        </div>
      </div>`;

    document.getElementById("consultaForm").style.display = "none";
    document.getElementById("consultaResultado").style.display = "block";

  } catch (error) {
    console.error("Error al consultar el pedido:", error);
    errorBox.textContent = "Error de conexión. Intentá de nuevo en unos segundos.";
    errorBox.classList.remove("d-none");
    btn.disabled = false;
    btn.textContent = "Consultar";
  }
}

// Permitir consultar con Enter
document.addEventListener("DOMContentLoaded", () => {
  ["consultaPedidoId", "consultaDni"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener("keydown", e => { if (e.key === "Enter") ejecutarConsultaPedido(); });
  });
});

/* =========================================================
   POPUP PROMOCIONAL
========================================================= */

// Extensiones que se consideran video. Si la URL no tiene ninguna
// de estas extensiones (por ej. viene de Google Drive sin .mp4 al final),
// se puede forzar el tipo con el 2do parámetro ("imagen" | "video").
const EXTENSIONES_VIDEO_POPUP = [".mp4", ".webm", ".ogg", ".mov", ".m4v"];

function esUrlDeVideo(url) {
  const limpia = String(url || "").split("?")[0].toLowerCase();
  return EXTENSIONES_VIDEO_POPUP.some(ext => limpia.endsWith(ext));
}

function mostrarPopupPromo(url, tipo) {
  url = urlHttpSegura(url);
  if (!url) return;
  const popup = document.getElementById("popupPromo");
  const img = document.getElementById("popupPromoImg");
  const video = document.getElementById("popupPromoVideo");
  if (!popup || !img || !video) return;

  const esVideo = tipo ? tipo === "video" : esUrlDeVideo(url);

  if (esVideo) {
    img.style.display = "none";
    img.src = "";
    video.src = url;
    video.style.display = "block";
    video.currentTime = 0;
    video.play().catch(() => {}); // algunos navegadores bloquean autoplay con sonido
  } else {
    video.style.display = "none";
    video.pause();
    video.src = "";
    img.src = url;
    img.style.display = "block";
  }

  popup.style.display = "flex";
  document.body.style.overflow = "hidden";
}

function cerrarPopupPromo() {
  const popup = document.getElementById("popupPromo");
  const video = document.getElementById("popupPromoVideo");
  if (popup) popup.style.display = "none";
  if (video) video.pause();
  document.body.style.overflow = "";
}

// Cargar popup si está activo — se llama desde aplicarApariencia
// Soporta config.popupImagen (imagen o video, se detecta por extensión)
// y opcionalmente config.popupTipo ("imagen" | "video") para forzar el tipo
// cuando la URL no tiene extensión reconocible (ej: enlaces de Drive/Sheets).
function cargarPopupPromo(config) {
  if (config && config.popupActivo && config.popupImagen) {
    // Pequeña espera para que el catálogo cargue primero
    setTimeout(() => mostrarPopupPromo(config.popupImagen, config.popupTipo), 800);
  }
}
