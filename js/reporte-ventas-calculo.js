// Reporte de ventas por producto, proveedor o semana (ticket N° 22). Misma regla que la función reporte_ventas del
// servidor (migración 0063); aquí la usa el modo de ejemplo y la prueba `scripts/prueba-reporte-ventas.mjs`.
// Días de Chile; sin anuladas; descuentos de la nota repartidos entre sus líneas (suma exacta); costo de la línea al vender;
// proveedor actual del producto; "comprado" = compras vigentes del período. Sin dependencias: corre también en node.

const ZONA = 'America/Santiago';
const fmtDia = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit' });
export const diaDe = (f) => fmtDia.format(new Date(f));
const MS_DIA = 864e5;
const aFecha = (d) => new Date(d + 'T12:00:00Z');
export function lunesDeDia(d) {   // 'AAAA-MM-DD' del lunes de esa semana
  const x = aFecha(d); return new Date(x.getTime() - ((x.getUTCDay() + 6) % 7) * MS_DIA).toISOString().slice(0, 10);
}
const fechaValida = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(aFecha(d).getTime()) && aFecha(d).toISOString().slice(0, 10) === d;

export function revisarPeriodo(desde, hasta) {
  if (!desde || !hasta) throw new Error('Elige desde y hasta qué fecha.');
  if (!fechaValida(desde) || !fechaValida(hasta)) throw new Error('Las fechas del reporte no son válidas.');
  if (hasta < desde) throw new Error('La fecha "hasta" debe ser igual o posterior a "desde".');
  if ((aFecha(hasta) - aFecha(desde)) / MS_DIA > 400) throw new Error('Elige un período de 400 días o menos.');
}

// Reparte el total de la nota entre sus líneas por acumulado redondeado (cada nota suma exactamente su total).
export function ventaPorLinea(items, total) {
  const sub = items.reduce((a, i) => a + i.subtotal, 0);
  let acum = 0;
  return items.map((i) => {
    const antes = acum; acum += i.subtotal;
    return sub > 0 ? Math.round((acum * total) / sub) - Math.round((antes * total) / sub) : 0;
  });
}

// datos = { pedidos: [{ id, cliente_id, fecha, estado, total, items: [{ id?, producto_id, cantidad, subtotal, costo }] }],
//           productos: [{ id, nombre, ref, marca, activo, proveedor_id }], proveedores: [{ id, nombre }],
//           compras: [{ proveedor_id, fecha 'AAAA-MM-DD', estado, items: [{ producto_id, cantidad, costo }] }] }
// p = { desde, hasta, agrupar: 'producto'|'proveedor'|'semana', proveedor_id? (0 = sin proveedor), producto_id? }
export function calcularReporte(datos, p) {
  const { desde, hasta } = p;
  const agrupar = p.agrupar || 'producto';
  revisarPeriodo(desde, hasta);
  if (!['producto', 'proveedor', 'semana'].includes(agrupar)) throw new Error('Agrupación no válida.');
  const prov = p.proveedor_id === undefined || p.proveedor_id === null || p.proveedor_id === '' ? null : Number(p.proveedor_id);
  const prod = p.producto_id === undefined || p.producto_id === null || p.producto_id === '' ? null : Number(p.producto_id);
  const productoDe = new Map((datos.productos || []).map((x) => [Number(x.id), x]));
  const provDe = new Map((datos.proveedores || []).map((x) => [Number(x.id), x]));
  const provActual = (id) => productoDe.get(Number(id))?.proveedor_id ?? null;
  const pasaFiltro = (productoId) => (prov === null || (prov === 0 ? provActual(productoId) == null : Number(provActual(productoId)) === prov))
    && (prod === null || Number(productoId) === prod);
  const claveDe = (productoId, dia) => agrupar === 'producto' ? String(productoId)
    : agrupar === 'proveedor' ? String(provActual(productoId) ?? 0) : lunesDeDia(dia);

  const filas = new Map();
  const fila = (clave) => {
    if (!filas.has(clave)) filas.set(clave, { clave, unidades: 0, venta: 0, venta_lista: 0, costo: 0, sin_costo: 0,
      notas: new Set(), clientes: new Set(), comprado_unidades: 0, comprado_costo: 0 });
    return filas.get(clave);
  };
  const tot = { unidades: 0, venta: 0, venta_lista: 0, costo: 0, sin_costo: 0, notas: new Set(), clientes: new Set() };

  for (const ped of datos.pedidos || []) {
    if (ped.estado === 'anulado' || ped.historial) continue;
    const dia = diaDe(ped.fecha);
    if (dia < desde || dia > hasta) continue;
    const items = [...(ped.items || [])].sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
    const ventas = ventaPorLinea(items, Number(ped.total) || 0);
    items.forEach((i, k) => {
      if (!pasaFiltro(i.producto_id)) return;
      const costo = Number(i.costo) || 0;
      for (const f of [fila(claveDe(i.producto_id, dia)), tot]) {
        f.unidades += i.cantidad; f.venta += ventas[k]; f.venta_lista += i.subtotal; f.costo += i.cantidad * costo;
        if (!costo) f.sin_costo += i.cantidad;
        f.notas.add(ped.id); f.clientes.add(ped.cliente_id);
      }
    });
  }
  for (const c of datos.compras || []) {
    if (c.estado !== 'vigente' || c.fecha < desde || c.fecha > hasta) continue;
    for (const i of c.items || []) {
      if (prod !== null && Number(i.producto_id) !== prod) continue;
      const ok = prov === null ? true : agrupar === 'proveedor' ? Number(c.proveedor_id) === prov
        : prov === 0 ? provActual(i.producto_id) == null : Number(provActual(i.producto_id)) === prov;
      if (!ok) continue;
      const clave = agrupar === 'producto' ? String(i.producto_id) : agrupar === 'proveedor' ? String(c.proveedor_id) : lunesDeDia(c.fecha);
      const f = fila(clave); f.comprado_unidades += i.cantidad; f.comprado_costo += i.cantidad * i.costo;
    }
  }

  const lista = [...filas.values()].map((f) => {
    const pr = agrupar === 'producto' ? productoDe.get(Number(f.clave)) : null;
    const pv = agrupar === 'proveedor' ? provDe.get(Number(f.clave)) : agrupar === 'producto' && pr?.proveedor_id ? provDe.get(Number(pr.proveedor_id)) : null;
    return {
      clave: f.clave,
      nombre: agrupar === 'producto' ? pr?.nombre || `Producto ${f.clave}` : agrupar === 'proveedor' ? pv?.nombre || 'Sin proveedor asignado' : f.clave,
      ref: pr?.ref ?? null, marca: pr?.marca ?? null, activo: pr?.activo ?? null,
      proveedor_id: agrupar === 'producto' ? pr?.proveedor_id ?? null : agrupar === 'proveedor' ? pv?.id ?? null : null,
      proveedor: agrupar === 'semana' ? null : pv?.nombre || (agrupar === 'proveedor' ? 'Sin proveedor asignado' : null),
      unidades: f.unidades, venta: f.venta, venta_lista: f.venta_lista, costo: f.costo, utilidad: f.venta - f.costo,
      sin_costo: f.sin_costo, notas: f.notas.size, clientes: f.clientes.size,
      comprado_unidades: f.comprado_unidades, comprado_costo: f.comprado_costo,
    };
  }).sort((a, b) => b.venta - a.venta || (a.clave < b.clave ? -1 : a.clave > b.clave ? 1 : 0));

  const vigentes = (datos.pedidos || []).filter((x) => x.estado !== 'anulado' && !x.historial);
  return {
    desde, hasta, agrupar,
    historia_desde: vigentes.length ? vigentes.map((x) => diaDe(x.fecha)).sort()[0] : null,
    totales: { unidades: tot.unidades, venta: tot.venta, venta_lista: tot.venta_lista, costo: tot.costo, utilidad: tot.venta - tot.costo,
      sin_costo: tot.sin_costo, notas: tot.notas.size, clientes: tot.clientes.size,
      comprado_unidades: lista.reduce((a, f) => a + f.comprado_unidades, 0), comprado_costo: lista.reduce((a, f) => a + f.comprado_costo, 0) },
    filas: lista,
  };
}
