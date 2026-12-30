// Editor aislado de Apariencia. Solo envía la categoría que se está editando.
(() => {
  const el=id=>document.getElementById(id);
  const editor=el("editorCategorias");
  if(!editor)return;
  const lista=el("fotoCat"), archivo=el("fotoArchivo"), url=el("fotoUrl");
  let fotos=new Map(), local="", ocupado=false, ciclo=0;
  function avisar(texto){ el("fotoEstado").textContent=texto; }
  function vista(src){
    const caja=el("fotoVista");
    caja.textContent=lista.value.slice(0,1);
    if(!src)return;
    const img=new Image();
    img.alt="Vista previa";
    img.style.cssText="width:88px;height:88px;object-fit:contain";
    img.onerror=()=>{
      if(!img.isConnected)return;
      caja.textContent="Sin vista";
      avisar("No se pudo ver la foto. Revisá el acceso público al enlace.");
    };
    img.src=src;
    caja.replaceChildren(img);
  }
  function limpiar(){
    if(local) URL.revokeObjectURL(local);
    local="";
    archivo.value="";
  }
  function mostrar(){
    limpiar();
    url.value=fotos.get(lista.value)||"";
    vista(url.value);
    avisar(url.value?"Foto personalizada":"Automática. Se usa una foto del catálogo cuando hay productos disponibles.");
    el("fotoAuto").disabled=!url.value;
  }
  async function listar(){
    const id=++ciclo;
    el("fotoCampos").disabled=true;
    avisar("Cargando categorías…");
    // En escritorio la primera configuración puede provenir de SQLite.
    // Actualizar únicamente esta sección sin tocar otros campos en edición.
    try{
      const r=await (await fetchAPI(API_URL+"?action=configuracionNegocio")).json();
      if(id!==ciclo)return;
      if(r.success && r.config?.imagenesCategoria) fotos=new Map(Object.entries(r.config.imagenesCategoria));
      else if(r.success && r.config){
        avisar("Actualizá Apps Script a la versión 3.2.0 para editar imágenes de categorías.");
        return;
      }
    }catch{ /* Usar la última configuración. El servidor comprobará el valor anterior. */ }
    const todas=new Set(fotos.keys());
    try{
      const datos=await (await fetchAPI(API_URL+"?action=categorias")).json();
      if(!datos.success || !Array.isArray(datos.categorias))throw Error();
      datos.categorias.forEach(c=>{if(String(c||"").trim())todas.add(String(c).trim())});
    }catch{
      for(const p of (typeof productosAdminGlobal!=="undefined" && productosAdminGlobal || [])){
        if(p.CATEGORIA)todas.add(String(p.CATEGORIA).trim());
      }
    }
    if(id!==ciclo)return;
    lista.replaceChildren();
    for(const c of [...todas].sort((a,b)=>a.localeCompare(b,"es"))) lista.add(new Option(c,c));
    if(!lista.length){avisar("Sin categorías disponibles. Cerrá y abrí esta sección para actualizar.");return}
    el("fotoCampos").disabled=false;
    mostrar();
  }
  async function post(datos){
    const r=await fetchAPI(API_URL,{method:"POST",headers:{"Content-Type":"text/plain;charset=utf-8"},body:JSON.stringify(datos)},{timeoutMs:45000});
    const d=await r.json();
    if(!d.success)throw Error(d.message||"No se pudo guardar la foto. Verificá la versión de Apps Script.");
    return d;
  }
  async function guardar(auto){
    const categoria=lista.value;
    if(!categoria||ocupado)return;
    let enlace=auto?"":url.value.trim();
    const file=archivo.files[0];
    if(!auto && !file && (!/^https:\/\//i.test(enlace)||!url.validity.valid))return avisar("Seleccioná una foto o pegá un enlace HTTPS válido.");
    ocupado=true;
    el("fotoCampos").disabled=true;
    try{
      if(!auto && file){
        avisar("Subiendo la imagen a Drive…");
        const {base64,tipoMime}=await comprimirImagenProducto(file);
        const foto=await post({action:"subirImagenProducto",imagenBase64:base64,tipoMime,codigoProducto:"CATEGORIA"});
        enlace=foto.url;
        if(!enlace)throw Error("Drive no devolvió el enlace de la imagen.");
      }
      avisar("Guardando la portada…");
      const d=await post({action:"guardarImagenCategoria",categoria,url:enlace,anterior:fotos.get(categoria)||""});
      if(d.categoria!==categoria||d.url!==enlace)throw Error("No se pudo confirmar el cambio. Actualizá la configuración.");
      if(enlace) fotos.set(categoria,enlace);else fotos.delete(categoria);
      configNegocioCache.imagenesCategoria=Object.fromEntries(fotos);
      mostrar();
      avisar("Cambio guardado para "+categoria+". Puede tardar unos minutos en verse en la tienda.");
    }catch(e){avisar(e.message||"No se pudo guardar la foto.")}
    finally{ocupado=false;el("fotoCampos").disabled=false;}
  }
  editor.ontoggle=()=>{if(editor.open&&!ocupado)listar()};
  lista.onchange=mostrar;
  archivo.onchange=()=>{
    const f=archivo.files[0];if(!f)return;
    if(local)URL.revokeObjectURL(local);
    local=URL.createObjectURL(f);url.value="";vista(local);
    avisar("Vista previa. Guardá la foto para publicarla en Drive y en la tienda.");
  };
  url.oninput=()=>{limpiar();vista(/^https:\/\//i.test(url.value.trim())?url.value.trim():"");avisar("Cambio pendiente de guardar.")};
  el("fotoGuardar").onclick=()=>guardar(false);
  el("fotoAuto").onclick=()=>guardar(true);
  window.editorFotosCategoria={cargar(cfg){
    if(ocupado)return;
    fotos=new Map(Object.entries(cfg.imagenesCategoria||{}));
    if(editor.open)listar();
  }};
})();
