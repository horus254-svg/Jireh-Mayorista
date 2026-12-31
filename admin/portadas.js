// Configuración visual de la tienda. Las subidas usan el mismo servicio de Drive del catálogo.
(() => {
  const $=id=>document.getElementById(id);
  if(!$("webPortadas"))return;
  let pendientes=0, listo=false, guardando=false, temporizador;
  const lista=$("listaCampanas");
  const filas=()=>Array.from(lista.children);
  const https=s=>/^https:\/\/[^\s]+$/i.test(s);
  const campos=["titulo","texto","imagen","categoria","desde","hasta"];
  const dato=(fila,k)=>fila.querySelector('[name="'+k+'"]');
  const plantilla={imagen:"verano",titulo:"Todo para el verano",texto:"Ver colección",categoria:"Verano",activa:true};
  function modo(){
    const m=$("cfgPortada").value;
    $("editorCampanas").hidden=m!=="auto";
    $("modoInfo").textContent=m==="auto"?($("incluirPrincipal").checked?"La rotación comienza con la imagen del banner principal si está disponible.":"Si no hay una portada vigente, se muestra el banner principal."):"sin"===m?"El contenido queda guardado y oculto.":"Se muestra el banner principal de abajo. Las campañas quedan pausadas.";
  }
  function mensajes(){
    clearInterval(temporizador);
    const avisos=$("cfgBannerTopMensajes").value.split(/\r?\n/).map(t=>t.trim()).filter(Boolean);
    let i=0;
    const pintar=()=>{$("muestraMensajes").textContent=avisos[i]||"Sin avisos regulares"};
    pintar();
    if(avisos.length>1)temporizador=setInterval(()=>{i=(i+1)%avisos.length;pintar()},4000);
  }
  // El lienzo transparente es también el archivo que se enviará a Drive.
  function ajustarLogo(bitmap){
    const dialog=$("logoDialog"), marco=$("logoMarco"), zoom=$("logoZoom");
    const W=marco.width,H=marco.height,base=Math.min(W/bitmap.width,H/bitmap.height);
    let x=W/2,y=H/2,z=1;
    const puntos=new Map();
    const limitar=(n,a,b)=>Math.max(a,Math.min(b,n));
    function pintar(){
      const w=bitmap.width*base*z,h=bitmap.height*base*z;
      x=limitar(x,Math.min(12,w/2)-w/2,W+w/2-Math.min(12,w/2));
      y=limitar(y,Math.min(12,h/2)-h/2,H+h/2-Math.min(12,h/2));
      const ctx=marco.getContext("2d");
      ctx.clearRect(0,0,W,H);
      ctx.imageSmoothingQuality="high";
      ctx.drawImage(bitmap,x-w/2,y-h/2,w,h);
      for(const vista of [$("logoPC"),$("logoMovil")]){
        const g=vista.getContext("2d"),s=Math.min(vista.width/W,vista.height/H);
        g.clearRect(0,0,vista.width,vista.height);
        g.imageSmoothingQuality="high";
        g.drawImage(marco,(vista.width-W*s)/2,(vista.height-H*s)/2,W*s,H*s);
      }
      zoom.value=Math.round(z*100);
      $("logoPorcentaje").textContent=zoom.value+"%";
    }
    function escalar(valor,cx=W/2,cy=H/2){
      const nuevo=limitar(valor,.25,8);
      x=cx+(x-cx)*nuevo/z;
      y=cy+(y-cy)*nuevo/z;
      z=nuevo;
      pintar();
    }
    function posicion(e){
      const r=marco.getBoundingClientRect();
      return {x:(e.clientX-r.left)*W/r.width,y:(e.clientY-r.top)*H/r.height};
    }
    function gesto(){
      const [a,b]=puntos.values();
      return b?{x:(a.x+b.x)/2,y:(a.y+b.y)/2,d:Math.hypot(a.x-b.x,a.y-b.y)}:a;
    }
    const eventos=new AbortController();
    const on=(el,t,fn)=>el.addEventListener(t,fn,{signal:eventos.signal,passive:false});
    on(marco,"pointerdown",e=>{
      if(e.button!==0 || puntos.size>=2)return;
      marco.setPointerCapture(e.pointerId);
      puntos.set(e.pointerId,posicion(e));
      marco.style.cursor="grabbing";
    });
    on(marco,"pointermove",e=>{
      if(!puntos.has(e.pointerId))return;
      const a=gesto();
      puntos.set(e.pointerId,posicion(e));
      const b=gesto();
      x+=b.x-a.x;y+=b.y-a.y;
      escalar(a.d>0?z*b.d/a.d:z,b.x,b.y);
    });
    for(const tipo of ["pointerup","pointercancel","lostpointercapture"])on(marco,tipo,e=>{
      puntos.delete(e.pointerId);
      if(!puntos.size)marco.style.cursor="grab";
    });
    on(marco,"wheel",e=>{
      e.preventDefault();
      const p=posicion(e);
      escalar(z*Math.exp(-e.deltaY*.0015),p.x,p.y);
    });
    on(dialog,"keydown",e=>e.stopPropagation());
    on(marco,"keydown",e=>{
      const d={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
      if(!d)return;
      e.preventDefault();
      const paso=e.shiftKey?10:1;
      x+=d[0]*paso;y+=d[1]*paso;pintar();
    });
    on(zoom,"input",()=>escalar(Number(zoom.value)/100));
    on($("logoMas"),"click",()=>escalar(z*1.15));
    on($("logoMenos"),"click",()=>escalar(z/1.15));
    on($("logoReset"),"click",()=>{z=1;x=W/2;y=H/2;pintar()});
    on($("logoConfirmar"),"click",()=>dialog.close("aplicar"));
    for(const id of ["logoCancelar","logoCerrar"])on($(id),"click",()=>dialog.close("cancelar"));
    return new Promise(resolve=>{
      dialog.returnValue="";
      on(dialog,"close",()=>{
        eventos.abort();
        marco.style.cursor="grab";
        resolve(dialog.returnValue==="aplicar"?marco:null);
      });
      pintar();
      dialog.showModal();
    });
  }
  async function subir(entrada,url,info,logo){
    const file=entrada.files[0];
    if(!file)return;
    entrada.value="";
    if(!/^image\/(jpeg|webp|png)$/.test(file.type)||file.size>12*1024*1024){info.textContent="Usá una imagen JPG, PNG o WebP de hasta 12 MB.";return}
    pendientes++;
    entrada.disabled=url.disabled=true;
    info.textContent=logo?"Preparando el logo…":"Subiendo a Drive…";
    try{
      const bitmap=await createImageBitmap(file);
      let canvas;
      try{
        if(logo){
          canvas=await ajustarLogo(bitmap);
          if(!canvas){info.textContent="Se conservó el logo anterior.";return;}
          info.textContent="Subiendo a Drive…";
        }else{
          const scale=Math.min(1,1800/Math.max(bitmap.width,bitmap.height));
          canvas=document.createElement("canvas");
          canvas.width=Math.max(1,Math.round(bitmap.width*scale));
          canvas.height=Math.max(1,Math.round(bitmap.height*scale));
          canvas.getContext("2d").drawImage(bitmap,0,0,canvas.width,canvas.height);
        }
      }finally{bitmap.close();}
      const tipoMime=logo?"image/png":"image/jpeg";
      const r=await fetchAPI(API_URL,{method:"POST",headers:{"Content-Type":"text/plain;charset=utf-8"},
        body:JSON.stringify({action:"subirImagenProducto",imagenBase64:canvas.toDataURL(tipoMime,.9),tipoMime,codigoProducto:logo?"LOGO_TIENDA":"PORTADA_TIENDA"})},{timeoutMs:45000});
      const d=await r.json();
      if(!d.success || !https(d.url))throw Error(d.message||"Falló la subida.");
      url.value=d.url;
      url.dispatchEvent(new Event("input",{bubbles:true}));
      info.textContent="Imagen subida. Tocá Guardar apariencia para publicarla.";
    }catch(e){info.textContent="No se cambió la foto. "+e.message}
    finally{entrada.disabled=url.disabled=false;pendientes--}
  }
  function logo(){
    const vista=$("logoVista"),src=$("logoUrl").value.trim();
    vista.textContent=$("cfgNavbarTexto").value || $("cfgNombreLocal").value || "Nombre del local";
    if(!https(src))return;
    const img=new Image();img.alt="Logo";img.style="width:155px;height:76px;object-fit:contain";
    img.onerror=()=>{if(img.isConnected)vista.textContent="No se pudo cargar la vista previa del logo. Probá abrir la URL en otra pestaña."};
    img.src=src;vista.replaceChildren(img);
  }
  function indicadores(){
    const principal=$("incluirPrincipal").checked && $("cfgBannerImagen").value.trim()?1:0;
    const activas=filas().filter(f=>dato(f,"activa").checked && dato(f,"imagen").value.trim());
    const total=activas.length+principal;
    for(const f of filas()){
      const i=activas.indexOf(f),barra=f.querySelector(".barraVista");
      barra.hidden=i<0 || total<2;
      barra.querySelector("span").textContent=(i+1+principal)+" / "+total;
    }
  }
  function numerar(){
    indicadores();
    filas().forEach((fila,i)=>{
      fila.querySelector("strong").textContent="Portada "+(i+1);
      fila.querySelector(".arriba").disabled=i===0;
      fila.querySelector(".abajo").disabled=i===lista.childElementCount-1;
    });
  }
  let secuenciaGuia=0;
  function agregar(c={},enfocar=false){
    if(lista.childElementCount>=12){toast("Podés configurar hasta 12 portadas.","error");return}
    const guiaId="guia-portada-"+(++secuenciaGuia);
    const f=document.createElement("fieldset");
    f.className="border rounded p-3 mb-3";
    f.innerHTML=`<div class="d-flex gap-2 align-items-center flex-wrap mb-2">
      <strong class="me-auto"></strong><label><input type="checkbox" name="activa"> Activa</label>
      <button type="button" class="btn btn-outline-secondary btn-sm arriba">Subir</button>
      <button type="button" class="btn btn-outline-secondary btn-sm abajo">Bajar</button>
      <button type="button" class="btn btn-outline-danger btn-sm quitar">Eliminar</button></div>
      <div class="edicionPortada mb-3" hidden>
        <div class="d-flex gap-2 flex-wrap align-items-center mb-2">
          <span class="small me-auto">Vista previa de la tienda</span>
          <select class="form-select form-select-sm w-auto dispositivo" aria-label="Tamaño de la vista previa">
            <option value="pc">Computadora</option><option value="movil">Celular</option>
          </select>
        </div>
        <div class="portadaMarco" tabindex="0" role="group" aria-label="Mover imagen con el mouse o las flechas">
          <div class="portadaArea"><div class="portadaPlano"><img alt="Vista de la portada" draggable="false"></div>
            <div class="portadaCopy"><strong></strong><span class="portadaBoton"></span></div>
          </div>
          <div class="barraVista" hidden aria-hidden="true"><i>‹</i><i>Ⅱ</i><span></span><i>›</i></div>
        </div>
        <div class="d-flex gap-2 align-items-center flex-wrap mt-2">
          <span class="small">Zoom</span>
          <button type="button" class="btn btn-sm btn-outline-secondary menos" aria-label="Alejar">−</button>
          <input type="range" min="100" max="500" step="1" class="form-range zoomPortada" aria-label="Zoom de la portada">
          <button type="button" class="btn btn-sm btn-outline-secondary mas" aria-label="Acercar">+</button>
          <output class="small porcentaje"></output>
          <button type="button" class="btn btn-sm btn-outline-secondary llenar">Llenar marco</button>
          <button type="button" class="btn btn-sm btn-outline-secondary centrar">Centrar</button>
          <button type="button" class="btn btn-sm btn-outline-secondary reiniciar">Restablecer</button>
        </div>
        <div class="form-text">Arrastrá la foto para moverla. Si ocupa justo el marco, acercala primero. El título y el botón quedan fijos. Guardá la apariencia para publicar.</div>
      </div>
      <label class="d-block">Subir imagen panorámica<input type="file" aria-describedby="${guiaId}" class="form-control form-control-sm" accept="image/jpeg,image/png,image/webp"></label>
      <div class="form-text guia-imagen" id="${guiaId}"><strong>Se recomienda 2240 × 560 px (4:1)</strong> · JPG/JPEG, PNG y WebP · hasta 12 MB por archivo. Dejá espacio a la izquierda para el título y el botón. Al subir el archivo, el lado mayor se reduce a 1800 px si lo supera.</div>
      <label class="d-block mt-2">Imagen · URL HTTPS o plantilla «verano»<input name="imagen" aria-describedby="${guiaId}" maxlength="2048" class="form-control"></label>
      <div role="status" class="small mb-1"></div>
      <div class="row g-2">
        <label class="col-sm-6">Título opcional<input name="titulo" maxlength="100" class="form-control"></label>
        <label class="col-sm-6">Texto del botón<input name="texto" placeholder="Ver colección" maxlength="45" class="form-control"></label>
        <label class="col-12">Categoría de destino<input name="categoria" list="destinosTienda" placeholder="Todo el catálogo" maxlength="180" class="form-control"></label>
        <label class="col-sm-6">Desde<input name="desde" type="date" class="form-control"></label>
        <label class="col-sm-6">Hasta<input name="hasta" type="date" class="form-control"></label>
      </div>`;
    campos.forEach(k=>dato(f,k).value=c[k]||"");
    dato(f,"activa").checked=c.activa!==false;
    const img=f.querySelector("img"),info=f.querySelector('[role="status"]');
    const marco=f.querySelector(".portadaMarco"),plano=f.querySelector(".portadaPlano");
    const zoom=f.querySelector(".zoomPortada"),editor=f.querySelector(".edicionPortada");
    let ajuste=EncuadrePortada.leer(c.encuadre),anterior=null,arrastre=null;
    f.leerEncuadre=()=>({...ajuste});
    const dibujar=()=>{
      zoom.value=Math.round(ajuste.zoom*100);
      f.querySelector(".porcentaje").value=zoom.value+"%";
      f.querySelector(".menos").disabled=ajuste.zoom<=1;
      f.querySelector(".mas").disabled=ajuste.zoom>=5;
      return EncuadrePortada.aplicar(img,ajuste);
    };
    const escalar=z=>{ajuste.zoom=EncuadrePortada.limitar(Math.round(z*100)/100,1,5);dibujar()};
    function desplazar(dx,dy){
      const {w,h}=dibujar(),r=plano.getBoundingClientRect();
      if(Math.abs(1-w)*r.width>0.5)ajuste.x=EncuadrePortada.limitar(ajuste.x+dx/((1-w)*r.width),0,1);
      if(Math.abs(1-h)*r.height>0.5)ajuste.y=EncuadrePortada.limitar(ajuste.y+dy/((1-h)*r.height),0,1);
      dibujar();
    }
    marco.onpointerdown=e=>{
      if(e.button!==0 || !e.isPrimary)return;
      marco.setPointerCapture(e.pointerId);
      arrastre={id:e.pointerId,x:e.clientX,y:e.clientY};
    };
    marco.onpointermove=e=>{
      if(arrastre?.id!==e.pointerId)return;
      desplazar(e.clientX-arrastre.x,e.clientY-arrastre.y);
      arrastre.x=e.clientX;arrastre.y=e.clientY;
    };
    marco.onpointerup=marco.onlostpointercapture=marco.onpointercancel=()=>{arrastre=null};
    marco.onkeydown=e=>{
      const v={ArrowLeft:[-5,0],ArrowRight:[5,0],ArrowUp:[0,-5],ArrowDown:[0,5]}[e.key];
      if(v){e.preventDefault();desplazar(...v)}
    };
    zoom.oninput=()=>escalar(+zoom.value/100);
    f.querySelector(".menos").onclick=()=>escalar(ajuste.zoom-.1);
    f.querySelector(".mas").onclick=()=>escalar(ajuste.zoom+.1);
    f.querySelector(".centrar").onclick=()=>{ajuste.x=ajuste.y=.5;dibujar()};
    f.querySelector(".reiniciar").onclick=()=>{ajuste=EncuadrePortada.leer();dibujar()};
    f.querySelector(".llenar").onclick=()=>{
      if(!img.naturalWidth)return;
      const r=img.naturalWidth/img.naturalHeight/4;
      escalar(Math.ceil(Math.max(r,1/r)*100)/100);
    };
    f.querySelector(".dispositivo").onchange=e=>marco.classList.toggle("movil",e.target.value==="movil");
    const pintar=()=>{
      const src=dato(f,"imagen").value.trim();
      const path=src==="verano"?"verano.webp":https(src)?src:"";
      if(anterior!==path){
        if(anterior!==null)ajuste=EncuadrePortada.leer();
        anterior=path;
        info.textContent="";
        if(path)img.src=path;else img.removeAttribute("src");
        dibujar();
      }
      editor.hidden=!path;
      marco.style.setProperty("--acento-portada",$("cfgAcentoTienda").value);
      marco.querySelector("strong").textContent=dato(f,"titulo").value.trim();
      marco.querySelector(".portadaBoton").textContent=dato(f,"texto").value.trim()||"Ver colección";
    };
    img.onload=dibujar;
    img.onerror=()=>{info.textContent="No se pudo ver esta imagen. Revisá el enlace."};
    f.oninput=e=>{
      if(e.target!==zoom)pintar();
      if(["activa","imagen"].includes(e.target.name))indicadores();
    };
    f.querySelector('input[type="file"]').onchange=e=>subir(e.target,dato(f,"imagen"),info,false);
    f.querySelector(".arriba").onclick=()=>{if(f.previousElementSibling)lista.insertBefore(f,f.previousElementSibling);numerar()};
    f.querySelector(".abajo").onclick=()=>{if(f.nextElementSibling)lista.insertBefore(f.nextElementSibling,f);numerar()};
    f.querySelector(".quitar").onclick=()=>{if(!pendientes){f.remove();numerar()}};
    lista.append(f);numerar();pintar();
    if(enfocar)f.scrollIntoView({block:"center"});
  }
  function leer(){
    if(guardando || pendientes)throw Error("Esperá a que termine la carga o el guardado.");
    if(!listo){
      if($("logoUrl").value.trim() || lista.childElementCount)throw Error("Actualizá Apps Script a 3.2.1 y volvé a abrir Configuración.");
      return {};
    }
    const logoTienda=$("logoUrl").value.trim();
    if(logoTienda&&!https(logoTienda))throw Error("Revisá la URL HTTPS del logo.");
    const campanasTienda=filas().map((f,i)=>{
      const c={activa:dato(f,"activa").checked};
      campos.forEach(k=>c[k]=dato(f,k).value.trim());
      if(!https(c.imagen)&&c.imagen!=="verano")throw Error("Falta la imagen de la portada "+(i+1)+".");
      if(c.desde && c.hasta && c.hasta<c.desde)throw Error("Revisá las fechas de la portada "+(i+1)+".");
      const v=f.leerEncuadre();
      if(v.zoom!==1 || v.x!==.5 || v.y!==.5)c.encuadre=v;
      return c;
    });
    // Usar el campo de modo existente sin consumir una campaña.
    const m=$("cfgPortada").value;
    const portada=m==="auto" && $("incluirPrincipal").checked?"autoPrincipal":m;
    return {logoTienda,campanasTienda,portada};
  }
  $("cfgAcentoTienda").addEventListener("input",e=>lista.querySelectorAll(".portadaMarco").forEach(m=>m.style.setProperty("--acento-portada",e.target.value)));
  $("atajosWeb").onclick=e=>{const id=e.target.dataset.salto;if(id)$(id).scrollIntoView({block:"start"})};
  $("cfgPortada").onchange=modo;
  $("incluirPrincipal").onchange=()=>{modo();indicadores()};
  $("cfgBannerImagen").addEventListener("input",indicadores);
  $("cfgBannerTopMensajes").addEventListener("input",mensajes);
  $("nuevaPortada").onclick=()=>agregar({},true);
  $("plantillaVerano").onclick=()=>agregar(plantilla,true);
  $("logoArchivo").onchange=e=>subir(e.target,$("logoUrl"),$("logoInfo"),true);
  $("logoUrl").oninput=logo;
  $("cfgNavbarTexto").addEventListener("input",logo);
  $("sinLogo").onclick=()=>{if(!pendientes){$("logoUrl").value="";$("logoInfo").textContent="Guardá la apariencia para confirmar.";logo()}};
  window.editorPortadas={
    leer,mensajes,guardando:v=>{guardando=v},
    cargar(cfg){
      listo=Array.isArray(cfg.campanasTienda);
      $("estadoVersionTienda").textContent=listo?"":"El servidor todavía no ofrece las portadas nuevas. Actualizá Apps Script a 3.2.1.";
      $("logoUrl").value=cfg.logoTienda||"";$("logoInfo").textContent="";
      lista.replaceChildren();
      const anterior=cfg.portada==="verano";
      $("incluirPrincipal").checked=cfg.portada==="autoPrincipal";
      $("cfgPortada").value=anterior || $("incluirPrincipal").checked?"auto":cfg.portada||"auto";
      (anterior?[plantilla]:listo?cfg.campanasTienda:[]).forEach(c=>agregar(c));
      modo();logo();mensajes();indicadores();
      if(!$("destinosTienda").children.length && API_URL){
        fetchAPI(API_URL+"?action=categorias").then(r=>r.json()).then(d=>{
          if(Array.isArray(d.categorias))$("destinosTienda").replaceChildren(...d.categorias.filter(Boolean).map(t=>new Option(t,t)));
        }).catch(()=>{});
      }
    }
  };
})();
