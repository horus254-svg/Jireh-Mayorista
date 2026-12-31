// Coordenadas relativas al marco 4:1, independientes de la resolución de pantalla.
const EncuadrePortada=(()=>{
  const limitar=(n,min,max)=>Math.min(max,Math.max(min,n));
  function leer(v){
    const numero=(n,d)=>Number.isFinite(n)?n:d;
    return {zoom:limitar(numero(v?.zoom,1),1,5),x:limitar(numero(v?.x,.5),0,1),y:limitar(numero(v?.y,.5),0,1)};
  }
  function aplicar(img,valor){
    const {zoom,x,y}=leer(valor);
    const ratio=img.naturalWidth && img.naturalHeight ? img.naturalWidth/img.naturalHeight/4 : 1;
    const w=zoom*Math.min(1,ratio), h=zoom*Math.min(1,1/ratio);
    Object.assign(img.style,{width:w*100+"%",height:h*100+"%",left:(1-w)*x*100+"%",top:(1-h)*y*100+"%"});
    return {w,h};
  }
  return {leer,aplicar,limitar};
})();
