// Mismos campos públicos en GitHub Actions y en la página. Nunca se serializa la configuración completa.
(function (root) {
  function empresaPublica(c) {
    const texto = (...valores) => valores.map(v => typeof v === "string" || typeof v === "number" ? String(v).trim() : "").find(Boolean) || "";
    const lista = v => Array.isArray(v) ? v.map(x => texto(x)).filter(Boolean).join(", ") : texto(v);
    const nombre = texto(c.empresa, "Catálogo");
    const sitio = texto(c.sitioUrl).replace(/\/+$/, "");
    const url = sitio ? sitio + "/" : "";
    const descripcion = texto(c.descripcion, c.seoDescripcion, "Catálogo online de " + nombre + ".");
    const titulo = texto(c.seoTitulo, nombre + " | Catálogo online");
    const palabras = lista(c.seoKeywords) || lista(c.palabrasClave) || nombre + ", catálogo online";
    const direccion = texto(c.direccionComercial, c.direccion, c.calle);
    const pais = texto(c.pais);
    const codigo = texto(c.codigoPais, c.paisCodigo, {argentina:"AR",bolivia:"BO",uruguay:"UY",chile:"CL",perú:"PE",peru:"PE",paraguay:"PY",méxico:"MX",mexico:"MX",colombia:"CO",españa:"ES"}[pais.toLowerCase()], pais.length===2 ? pais : "").toUpperCase();
    const locale = texto(c.locale, c.idioma).replace("-", "_");
    const idioma = /^[a-z]{2}_[A-Z]{2}$/.test(locale) ? locale : (/^[A-Z]{2}$/.test(codigo) ? "es_"+codigo : "es");
    const telefono = texto(c.telefono,c.whatsapp);
    const envio = texto(c.envios,c.textoEnvios);
    const pagos = lista(c.mediosPago) || lista(c.formasPago) || lista(c.paymentAccepted);
    const zona = texto(c.areaServida, c.zonaEnvios, c.areaServed);
    const catalogo = {"@type":"OfferCatalog",name:texto(c.nombreCatalogo,"Catálogo de "+nombre),description:texto(c.descripcionCatalogo,descripcion)};
    const schema = {"@context":"https://schema.org","@type":"Store",name:nombre,description:descripcion};
    if(url) schema.url=url;
    if(telefono) schema.telephone= !texto(c.telefono) && /^\d+$/.test(telefono) ? "+"+telefono : telefono;
    const address = {"@type":"PostalAddress"};
    const campos = {streetAddress:texto(c.calle,direccion),addressLocality:texto(c.localidad,c.ciudad),addressRegion:texto(c.provincia,c.region),postalCode:texto(c.codigoPostal),addressCountry:codigo||pais};
    for(const [k,v] of Object.entries(campos)) if(v) address[k]=v;
    if(direccion || address.addressLocality || address.addressRegion || address.postalCode) schema.address=address;
    schema.logo=schema.image=url+"icon-512.png";
    if(texto(c.rangoPrecios,c.priceRange)) schema.priceRange=texto(c.rangoPrecios,c.priceRange);
    if(texto(c.moneda)) schema.currenciesAccepted=texto(c.moneda).toUpperCase();
    if(pagos) schema.paymentAccepted=pagos;
    if(zona) schema.areaServed=zona===pais ? {"@type":"Country",name:zona} : zona;
    schema.hasOfferCatalog=catalogo;
    return {nombre,url,descripcion,titulo,palabras,direccion,idioma,envio,pagos,schema,
      presentacion:texto(c.presentacion,descripcion), encabezado:texto(c.tituloPresentacion,nombre),
      mayorista:c.mayorista===true || (c.mayorista!==false && /\b(mayorista|al por mayor)\b/i.test(nombre+" "+descripcion))};
  }
  if(typeof module==="object" && module.exports) module.exports=empresaPublica;
  else root.empresaPublica=empresaPublica;
})(globalThis);
