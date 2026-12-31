# Catálogo multiempresa 3.2.11

Para actualizar una web existente, copiá el contenido del ZIP web en la raíz del repositorio, incluida la carpeta oculta `.github`. Conservá el `config.json` de esa empresa, sus imágenes, los iconos y el favicon. El ZIP web es una actualización y requiere los demás archivos de la tienda.

En cada repositorio verificá una vez `empresa`, `sitioUrl` (URL pública completa de ese catálogo) y `apiUrl` (Apps Script). Si usás Worker, revisá también `apiUrlLectura`. Los secretos de Actions `API_URL` y `SITE_URL`, si existen, deben corresponder a esa misma empresa. No guardes contraseñas ni tokens privados en archivos públicos.

## Datos públicos opcionales de config.json

- Para la presentación usá `descripcion`, `seoTitulo`, `seoKeywords`, `presentacion`, `tituloPresentacion`, `nombreCatalogo`, `descripcionCatalogo` y `mayorista` (true o false).
- Para el contacto usá `telefono` o `whatsapp`, `direccionComercial` o `direccion`, `calle`, `localidad`, `provincia`, `codigoPostal`, `pais`, `codigoPais` y `locale`.
- Para ventas usá `moneda`, `rangoPrecios`, `mediosPago` (texto o lista), `envios` (texto visible) y `areaServida` (zona de cobertura).

Cada cambio en main ejecuta Generar SEO. También podés iniciarlo desde Actions. Necesita acceso de escritura, una API accesible y productos con stock. Esperá que termine la verificación y comprobá el despliegue de Pages. Si el catálogo está vacío, el proceso se detiene para proteger lo publicado.

Google y las redes leen el HTML generado a partir de config.json. Los ajustes del panel tienen prioridad en el navegador y no se copian automáticamente a ese archivo. Para que un cambio aparezca también en los enlaces compartidos, mantené actualizado config.json.
