// Precio por embalaje (ticket N° 23, migración 0064). Regla única del precio de una línea: la usan el pedido, la
// cotización, el modo de ejemplo y las pruebas. Sin dependencias: también la carga n.html (página pública).
//
// Un producto puede tener "precio por embalaje": desde cantidad_mayor unidades, TODA la línea va a precio_mayor
// (para todos los clientes; se define en la ficha del producto). La nota muestra el precio normal tachado y el ahorro.
//
// p = producto con { precio, cantidad_mayor?, precio_mayor?, fijo? }
//   fijo = { precio, normal, cantidad }: precio ya pactado (línea de la nota original al editar, o de una cotización
//   vigente). Se respeta mientras la cantidad no cambie; si cambia, se aplica la regla sobre p.precio (que en ese
//   caso es el precio normal pactado, no necesariamente el de hoy).

/** ¿El producto tiene un precio por embalaje definido (aunque hoy no se aplique)? */
export const definioEmbalaje = (p) => !!p && Number(p.cantidad_mayor) >= 2 && Number(p.precio_mayor) > 0;
/** ¿El precio por embalaje se aplica hoy? No, si no es menor que el normal o quedó bajo el costo (una compra más cara). */
export const tieneEmbalaje = (p) => definioEmbalaje(p) && Number(p.precio_mayor) < Number(p.precio) && Number(p.precio_mayor) >= (Number(p.costo) || 0);

/** Precio de una línea de n unidades: { precio, normal } (normal = precio sin embalaje, o null si no aplica). */
export function precioLinea(p, n) {
  const f = p?.fijo;
  if (f && f.cantidad === n && f.precio > 0) return { precio: f.precio, normal: f.normal > f.precio ? f.normal : null };
  if (tieneEmbalaje(p) && n >= Number(p.cantidad_mayor)) return { precio: Number(p.precio_mayor), normal: Number(p.precio) };
  return { precio: Number(p?.precio) || 0, normal: null };
}

/** Cuánto ahorra el cliente en una línea (0 si no es por embalaje). Acepta { cant|cantidad, precio, normal|precio_normal }. */
export function ahorroLinea(it) {
  const cant = Number(it.cant ?? it.cantidad) || 0;
  const normal = Number(it.normal ?? it.precio_normal) || 0;
  return normal > it.precio ? (normal - it.precio) * cant : 0;
}

/** Ahorro total por embalaje de una nota o cotización. */
export const ahorroNota = (items = []) => items.reduce((s, it) => s + ahorroLinea(it), 0);

/** Unidades que faltan para llegar al precio por embalaje (0 si ya llegó o el producto no tiene). */
export const faltanEmbalaje = (p, n) => (tieneEmbalaje(p) && n > 0 && n < Number(p.cantidad_mayor) ? Number(p.cantidad_mayor) - n : 0);

/**
 * Revisa los datos del embalaje en la ficha. Devuelve un texto de error o '' si está bien.
 * costo: para no vender bajo costo (la base también lo impide con precio_mayor > 0 y < precio).
 */
export function revisarEmbalaje({ precio, costo, cantidad_mayor, precio_mayor }) {
  const cant = Number(cantidad_mayor), pm = Number(precio_mayor), pr = Number(precio);
  if (!Number.isInteger(cant) || cant < 2 || cant > 9999) return 'La cantidad del embalaje debe ser un número entre 2 y 9.999.';
  if (!Number.isInteger(pm) || pm <= 0) return 'Escribe el precio por embalaje.';
  if (!(pr > 0)) return 'Primero escribe el precio normal del producto.';
  if (pm >= pr) return 'El precio por embalaje debe ser menor que el precio normal.';
  if (Number(costo) > 0 && pm < Number(costo)) return 'El precio por embalaje queda bajo el costo. Revisa el precio.';
  return '';
}
