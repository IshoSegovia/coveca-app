// Reporte de ventas por producto y por proveedor, con fechas a elegir (ticket N° 22, versión 2.15.0).
// Una sola pantalla: #/reportes/ventas?por=producto|proveedor[&proveedor=ID][&producto=ID].
// El cálculo lo hace el servidor (reporte_ventas, migración 0063): días de Chile, sin anuladas, descuentos de la nota
// repartidos, costo guardado al vender y proveedor actual del producto. Solo administradores, con señal.
import { $, esc, barra, icono, vacio, aviso, clp, pct, fecha, plural, normal, leerAjuste, guardarAjuste, hoyChile, sumarDias } from '../ui.js';
import * as datos from '../datos.js';
import { siluetas } from '../anima.js';
import { nuevoReporte, COLORES } from '../pdf.js';
import { esEscritorio, tabla } from '../escritorio.js';
import { accionesHtml, activarAcciones } from './reportes.js';
import { lunesDeDia } from '../reporte-ventas-calculo.js';

// Atajos de período (se recuerda el último). "otro" = fechas elegidas a mano.
// Claves no numéricas: así el objeto conserva este orden en el selector.
const PERIODOS = { semana: 'Esta semana', 'semana-ant': 'Semana pasada', mes: 'Este mes', 'mes-ant': 'Mes pasado', d30: 'Últimos 30 días', d90: 'Últimos 90 días', otro: 'Elegir fechas' };
export function rangoDe(clave, hoy = hoyChile()) {
  const lunes = lunesDeDia(hoy), mes1 = hoy.slice(0, 8) + '01';
  switch (clave) {
    case 'semana': return [lunes, hoy];
    case 'semana-ant': return [sumarDias(lunes, -7), sumarDias(lunes, -1)];
    case 'mes': return [mes1, hoy];
    case 'mes-ant': { const fin = sumarDias(mes1, -1); return [fin.slice(0, 8) + '01', fin]; }
    case 'd30': return [sumarDias(hoy, -29), hoy];
    case 'd90': return [sumarDias(hoy, -89), hoy];
    default: return null;
  }
}
const ORDEN = { venta: 'Venta', utilidad: 'Utilidad', unidades: 'Unidades', margen: 'Margen' };
const margenDe = (f) => (f.venta > 0 ? f.utilidad / f.venta : null);
const corta = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('es-CL', { day: 'numeric', month: 'short', timeZone: 'UTC' }).replace('.', '');
const textoPeriodo = (d, h) => (d === h ? fecha(d) : `${fecha(d)} al ${fecha(h)}`);
// La vuelta del detalle de un producto viene en la dirección (`de`): solo se acepta una dirección interna simple,
// porque barra() la pone tal cual en el enlace de la flecha.
const VOLVER_DEFECTO = '#/reportes/ventas?por=producto';
export const volverSeguro = (x) => (/^#\/[A-Za-z0-9_\-/?=&%.]*$/.test(x || '') ? x : VOLVER_DEFECTO);
const nombreSeguro = (s) => String(s || '').normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '');

function soloAdmin(v) {
  barra({ titulo: 'Ventas', atras: '#/reportes' });
  v.innerHTML = vacio('Solo para administradores', 'Este reporte muestra costos y utilidad: lo ve un administrador.');
}

export async function vistaReporteVentas(v) {
  if (!datos.esAdmin()) return soloAdmin(v);
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  const productoId = /^\d{1,12}$/.test(q.get('producto') || '') ? q.get('producto') : null;
  const por = productoId ? 'producto' : q.get('por') === 'proveedor' ? 'proveedor' : 'producto';
  const provFijo = /^\d{1,12}$/.test(q.get('proveedor') || '') ? q.get('proveedor') : null;   // viene de tocar un proveedor
  const titulo = productoId ? 'Ventas del producto' : por === 'proveedor' ? 'Ventas por proveedor' : 'Ventas por artículo';
  barra({ titulo, atras: productoId ? volverSeguro(q.get('de'))
    : provFijo ? '#/reportes/ventas?por=proveedor' : '#/reportes' });

  let periodo = leerAjuste('rv-periodo', 'mes');
  if (!PERIODOS[periodo]) periodo = 'mes';
  let [desde, hasta] = rangoDe(periodo) || [leerAjuste('rv-desde', sumarDias(hoyChile(), -29)), leerAjuste('rv-hasta', hoyChile())];
  let prov = provFijo ?? leerAjuste('rv-prov', '');
  let orden = leerAjuste('rv-orden', 'venta'); if (!ORDEN[orden]) orden = 'venta';
  let busqueda = '';
  const estadoTabla = { k: 'venta', dir: 'desc' };

  const provs = por === 'producto' && !productoId ? await datos.proveedores().catch(() => []) : [];
  // Un proveedor guardado que ya no existe o está desactivado no sale en el selector: se vuelve a "Todos".
  if (prov && prov !== '0' && !provFijo && !provs.some((x) => String(x.id) === prov && x.activo !== false)) prov = '';
  const nombreProv = () => (prov === '0' ? 'Sin proveedor asignado' : provs.find((x) => String(x.id) === prov)?.nombre || '');

  let carga = 0;   // si se cambia el período rápido, solo se dibuja la última respuesta
  const cargar = async () => {
    const n = ++carga;
    v.innerHTML = siluetas();
    let r;
    const p = productoId ? { desde, hasta, agrupar: 'semana', producto_id: Number(productoId) }
      : { desde, hasta, agrupar: por, ...(prov !== '' && por === 'producto' ? { proveedor_id: Number(prov) } : {}) };
    try { r = await datos.reporteVentas(p); }
    catch (e) {
      if (n !== carga) return;
      v.innerHTML = filtrosHtml() + vacio('No se pudo cargar el reporte', e.message || 'Revisa la señal e intenta de nuevo.');
      activarFiltros(); return;
    }
    if (n !== carga) return;
    pintar(r);
  };

  const filtrosHtml = () => `
    <div class="pad filtro-rep rv-filtros">
      <label class="campo"><span>Período</span>
        <select id="rv-periodo">${Object.entries(PERIODOS).map(([k, t]) => `<option value="${k}" ${k === periodo ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      ${periodo === 'otro' ? `<div class="dos">
        <label class="campo"><span>Desde</span><input id="rv-desde" type="date" value="${desde}" max="${hoyChile()}"></label>
        <label class="campo"><span>Hasta</span><input id="rv-hasta" type="date" value="${hasta}" max="${hoyChile()}"></label></div>` : ''}
      ${por === 'producto' && !productoId && !provFijo ? `<label class="campo"><span>Proveedor</span>
        <select id="rv-prov"><option value="">Todos los proveedores</option>
          ${provs.filter((x) => x.activo !== false).map((x) => `<option value="${x.id}" ${prov === String(x.id) ? 'selected' : ''}>${esc(x.nombre)}</option>`).join('')}
          <option value="0" ${prov === '0' ? 'selected' : ''}>Sin proveedor asignado</option></select></label>` : ''}
    </div>`;

  const activarFiltros = () => {
    $('#rv-periodo', v)?.addEventListener('change', (e) => {
      periodo = e.target.value; guardarAjuste('rv-periodo', periodo);
      const r = rangoDe(periodo); if (r) [desde, hasta] = r;
      cargar();
    });
    for (const id of ['rv-desde', 'rv-hasta']) $('#' + id, v)?.addEventListener('change', () => {
      const d = $('#rv-desde', v).value, h = $('#rv-hasta', v).value;
      if (!d || !h) return;
      if (h < d) { aviso('La fecha "hasta" debe ser igual o posterior a "desde".', 'error'); return; }
      desde = d; hasta = h; guardarAjuste('rv-desde', d); guardarAjuste('rv-hasta', h); cargar();
    });
    $('#rv-prov', v)?.addEventListener('change', (e) => { prov = e.target.value; guardarAjuste('rv-prov', prov); cargar(); });
  };

  const avisosHtml = (r) => {
    const t = r.totales, l = [];
    if (r.historia_desde && desde < r.historia_desde) l.push(`Las ventas se registran en la app desde el ${fecha(r.historia_desde)}. Antes de esa fecha no hay detalle.`);
    if (por === 'proveedor') l.push('Lo vendido se cuenta según el proveedor actual de cada producto; lo comprado, según a quién se le compró.');
    else if (prov !== '' && !productoId) l.push('Se cuenta según el proveedor actual de cada producto.');
    if (t.sin_costo > 0) l.push(`${plural(t.sin_costo, 'unidad vendida', 'unidades vendidas')} sin costo registrado: su utilidad sale igual a la venta.`);
    return l.length ? `<div class="pad rv-avisos">${l.map((x) => `<p class="ayuda">${icono('alerta', 'ico-s')} ${esc(x)}</p>`).join('')}</div>` : '';
  };

  const resumenHtml = (r, etiqueta) => {
    const t = r.totales, m = margenDe(t);
    return `<div class="total-semana pad"><p class="fila-s">${esc(etiqueta)}</p><p class="monto grande">${clp(t.venta)}</p>
        <p class="fila-s">Utilidad <b class="monto">${clp(t.utilidad)}</b> (${pct(m)} sobre venta)</p></div>
      <div class="resumen">
        <div><p class="resumen-n">${t.unidades}</p><p>Unidades</p></div>
        <div><p class="resumen-n">${t.notas}</p><p>Notas</p></div>
        <div><p class="resumen-n">${t.clientes}</p><p>Clientes</p></div>
      </div>
      ${t.comprado_unidades ? `<p class="ayuda pad mt">Comprado en el período (compras registradas): <b>${t.comprado_unidades} unid.</b> · ${clp(t.comprado_costo)}</p>` : ''}`;
  };

  const filaSub = (f) => !f.unidades ? `Sin ventas · comprado ${f.comprado_unidades} unid.` : `${f.unidades} unid. · utilidad ${clp(f.utilidad)} (${pct(margenDe(f))})${f.comprado_unidades ? ` · comprado ${f.comprado_unidades}` : ''}`;

  const pintar = (r) => {
    const periodoTxt = textoPeriodo(r.desde, r.hasta);
    if (productoId) return pintarProducto(r, periodoTxt);
    const etiqueta = por === 'proveedor' ? 'Total vendido' : `Total vendido${prov !== '' ? ' · ' + nombreProv() : ''}`;
    const cuenta = por === 'proveedor' ? (n) => plural(n, 'proveedor', 'proveedores') : (n) => plural(n, 'producto');
    const hrefFila = (f) => (por === 'proveedor' ? `#/reportes/ventas?por=producto&proveedor=${f.clave}`
      : `#/reportes/ventas?producto=${f.clave}&de=${encodeURIComponent(location.hash)}`);
    const conVenta = r.filas.filter((f) => f.unidades || f.comprado_unidades);

    v.innerHTML = `${filtrosHtml()}
      <p class="ayuda pad">${esc(periodoTxt)} · montos con los descuentos de cada nota ya restados.</p>
      ${avisosHtml(r)}
      ${!conVenta.length ? vacio('Sin ventas en este período', 'Prueba con otro período o proveedor.') : `
      ${resumenHtml(r, etiqueta)}
      ${accionesHtml()}
      <h2 class="sec-t">${por === 'proveedor' ? 'Proveedores' : 'Productos'} · ${conVenta.length}</h2>
      ${por === 'producto' ? `<div class="buscador">${icono('buscar')}<input id="rv-q" type="search" placeholder="Buscar producto, marca o REF" aria-label="Buscar producto" value="${esc(busqueda)}"></div>` : ''}
      ${esEscritorio() ? '' : `<div class="pad filtro-rep rv-orden"><label class="campo"><span>Ordenar por</span><select id="rv-orden">${Object.entries(ORDEN).map(([k, t]) => `<option value="${k}" ${k === orden ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>`}
      <div id="rv-lista"></div>`}`;
    activarFiltros();
    if (!conVenta.length) return;

    const dibujarLista = () => {
      const nq = normal(busqueda);
      const lista = conVenta.filter((f) => !nq || normal(`${f.nombre} ${f.marca || ''} ${f.ref || ''}`).includes(nq));
      const cont = $('#rv-lista', v);
      if (!lista.length) { cont.innerHTML = vacio('Sin resultados', 'Prueba con otra palabra.'); return; }
      if (esEscritorio()) {
        tabla(cont, {
          etiqueta: por === 'proveedor' ? 'Ventas por proveedor' : 'Ventas por artículo', estado: estadoTabla, filas: lista, href: hrefFila,
          cols: [
            { k: 'nombre', t: por === 'proveedor' ? 'Proveedor' : 'Producto', html: (f) => esc(f.nombre) + (f.ref ? ` <span class="ayuda">${esc(f.ref)}</span>` : ''), val: (f) => f.nombre },
            { k: 'unidades', t: 'Unid.', num: true, html: (f) => String(f.unidades), val: (f) => f.unidades },
            { k: 'venta', t: 'Venta', num: true, html: (f) => clp(f.venta), val: (f) => f.venta },
            { k: 'costo', t: 'Costo', num: true, prio2: true, html: (f) => clp(f.costo), val: (f) => f.costo },
            { k: 'utilidad', t: 'Utilidad', num: true, html: (f) => clp(f.utilidad), val: (f) => f.utilidad },
            { k: 'margen', t: 'Margen', num: true, html: (f) => pct(margenDe(f)), val: (f) => margenDe(f) ?? -1 },
            { k: 'comprado', t: 'Comprado', num: true, prio3: true, html: (f) => (f.comprado_unidades ? String(f.comprado_unidades) : '—'), val: (f) => f.comprado_unidades },
          ],
        });
        return;
      }
      const clave = orden === 'margen' ? (f) => margenDe(f) ?? -1 : (f) => f[orden];
      cont.innerHTML = `<div class="lista">${[...lista].sort((a, b) => clave(b) - clave(a)).map((f) => `
        <a class="fila" href="${esc(hrefFila(f))}"><div class="fila-txt"><p class="fila-t">${esc(f.nombre)}</p>
          <p class="fila-s">${esc(filaSub(f))}</p></div>
          <span class="monto">${clp(f.venta)}</span>${icono('derecha', 'ico-chev')}</a>`).join('')}</div>`;
    };
    dibujarLista();
    $('#rv-q', v)?.addEventListener('input', (e) => { busqueda = e.target.value; dibujarLista(); });
    $('#rv-orden', v)?.addEventListener('change', (e) => { orden = e.target.value; guardarAjuste('rv-orden', orden); dibujarLista(); });

    const sufijo = por === 'proveedor' ? 'proveedores' : 'productos' + (prov !== '' ? '-' + nombreSeguro(nombreProv()) : '');
    activarAcciones(v, {
      nombre: () => `COVECA-ventas-${sufijo}-${r.desde}-a-${r.hasta}.pdf`,
      mensaje: () => `*COVECA – ${titulo}*${prov !== '' && por === 'producto' ? ` · ${nombreProv()}` : ''} · ${periodoTxt}`,
      pdf: async () => {
        const t = r.totales;
        const rep = await nuevoReporte({ titulo, subtitulo: `${periodoTxt}${prov !== '' && por === 'producto' ? ' · ' + nombreProv() : ''}` });
        rep.resumen([
          { valor: clp(t.venta), etiqueta: 'Total vendido', color: COLORES.AZUL, grande: true },
          { valor: clp(t.utilidad), etiqueta: `Utilidad (${pct(margenDe(t))})`, color: COLORES.VERDE, grande: true },
          { valor: t.unidades, etiqueta: 'Unidades' },
          { valor: t.notas, etiqueta: 'Notas de venta' },
        ]);
        rep.seccion(por === 'proveedor' ? 'Por proveedor' : 'Por producto',
          `${cuenta(conVenta.length)}. Montos con los descuentos de cada nota ya restados. Utilidad = venta − costo; margen = utilidad ÷ venta.`
          + (por === 'proveedor' || prov !== '' ? ' Se cuenta según el proveedor actual de cada producto.' : ''));
        rep.tabla([{ titulo: por === 'proveedor' ? 'Proveedor' : 'Producto' }, { titulo: 'Unid.', ancho: 16, alinear: 'right' },
          { titulo: 'Venta', ancho: 26, alinear: 'right' }, { titulo: 'Utilidad', ancho: 26, alinear: 'right' }, { titulo: 'Margen', ancho: 20, alinear: 'right' },
          { titulo: 'Comprado', ancho: 20, alinear: 'right' }],
        conVenta.map((f) => [f.nombre, String(f.unidades), clp(f.venta), clp(f.utilidad), pct(margenDe(f)), f.comprado_unidades ? String(f.comprado_unidades) : '—']),
        { pie: ['Total', String(t.unidades), clp(t.venta), clp(t.utilidad), pct(margenDe(t)), t.comprado_unidades ? String(t.comprado_unidades) : '—'] });
        if (r.historia_desde && r.desde < r.historia_desde) rep.seccion('Ojo', `Las ventas se registran en la app desde el ${fecha(r.historia_desde)}.`);
        return rep.terminar();
      },
    });
  };

  const pintarProducto = (r, periodoTxt) => {
    const semanas = r.filas.filter((f) => f.unidades || f.comprado_unidades).sort((a, b) => (a.clave < b.clave ? 1 : -1));
    v.innerHTML = `${filtrosHtml()}
      <p class="ayuda pad">${esc(periodoTxt)} · montos con los descuentos de cada nota ya restados.</p>
      ${avisosHtml(r)}
      ${!semanas.length ? vacio('Sin ventas en este período', 'Prueba con un período más largo.') : `
      ${resumenHtml(r, 'Total vendido')}
      ${accionesHtml()}
      <h2 class="sec-t">Por semana</h2>
      <div class="lista">${semanas.map((f) => `<div class="fila"><div class="fila-txt">
        <p class="fila-t">Semana del ${esc(corta(f.clave))}</p><p class="fila-s">${esc(filaSub(f))}</p></div>
        <span class="monto">${clp(f.venta)}</span></div>`).join('')}</div>`}
      <div class="lista mt"><a class="fila" href="#/inventario/${esc(productoId)}" id="rv-ficha">${icono('inventario', 'ico-s')}
        <div class="fila-txt"><p class="fila-t">Ver ficha del producto</p></div>${icono('derecha', 'ico-chev')}</a></div>`;
    activarFiltros();
    // Nombre del producto en la barra (el reporte por semana no lo trae)
    datos.producto(Number(productoId)).then((p) => { if (p?.nombre && location.hash.includes(`producto=${productoId}`)) barra({ titulo: 'Ventas del producto', sub: p.nombre, atras: volverSeguro(q.get('de')) }); }).catch(() => {});
    if (!semanas.length) return;
    activarAcciones(v, {
      nombre: () => `COVECA-ventas-producto-${productoId}-${r.desde}-a-${r.hasta}.pdf`,
      mensaje: () => `*COVECA – Ventas del producto* · ${periodoTxt}`,
      pdf: async () => {
        const t = r.totales;
        const p = await datos.producto(Number(productoId)).catch(() => null);
        const rep = await nuevoReporte({ titulo: 'Ventas del producto', subtitulo: `${p?.nombre || ''} · ${periodoTxt}` });
        rep.resumen([
          { valor: clp(t.venta), etiqueta: 'Total vendido', color: COLORES.AZUL, grande: true },
          { valor: clp(t.utilidad), etiqueta: `Utilidad (${pct(margenDe(t))})`, color: COLORES.VERDE, grande: true },
          { valor: t.unidades, etiqueta: 'Unidades' },
          { valor: t.clientes, etiqueta: 'Clientes' },
        ]);
        rep.seccion('Por semana', 'Montos con los descuentos de cada nota ya restados.');
        rep.tabla([{ titulo: 'Semana del' }, { titulo: 'Unid.', ancho: 18, alinear: 'right' }, { titulo: 'Venta', ancho: 28, alinear: 'right' },
          { titulo: 'Utilidad', ancho: 28, alinear: 'right' }, { titulo: 'Comprado', ancho: 22, alinear: 'right' }],
        semanas.map((f) => [fecha(f.clave), String(f.unidades), clp(f.venta), clp(f.utilidad), f.comprado_unidades ? String(f.comprado_unidades) : '—']),
        { pie: ['Total', String(t.unidades), clp(t.venta), clp(t.utilidad), t.comprado_unidades ? String(t.comprado_unidades) : '—'] });
        return rep.terminar();
      },
    });
  };

  await cargar();
}
