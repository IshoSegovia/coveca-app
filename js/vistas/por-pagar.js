// Cuentas por pagar a proveedores (pedido de Jose Daniel, diseño aprobado el 15-12-2026; migración 0066).
// Es el crédito de ventas al revés: lo que COVECA le debe a cada proveedor.
//   * Bloque "Cuenta con el proveedor" en su ficha: lo que se debe, lo vencido, compras a crédito pendientes,
//     registrar pagos (con foto opcional del comprobante), anular pagos y el saldo anterior.
//   * Reporte "Cuentas por pagar" (#/reportes/por-pagar) con PDF.
// Solo administradores y con señal. Los pagos pagan primero el saldo anterior y después las compras más antiguas.
import { $, $$, esc, barra, icono, vacio, aviso, clp, fecha, leerForm, hoyChile, plural, sumarDias, verFoto } from '../ui.js';
import * as datos from '../datos.js';
import { entreDias } from '../fiado.js';
import { prepararDocumento } from '../fotos.js';
import { accionesHtml, activarAcciones } from './reportes.js';
import { nuevoReporte, COLORES } from '../pdf.js';

export const PAGOS_PROV = { transferencia: 'Transferencia', efectivo: 'Efectivo' };
const TIPO_CORTO = { factura: 'Factura', guia: 'Guía', boleta: 'Boleta', otro: 'Doc.' };
export const docCompra = (d) => (d.documento ? `${TIPO_CORTO[d.tipo_documento] || 'Doc.'} N° ${d.documento}` : 'Compra sin N° de documento');

// Chip de vencimiento (con texto: el estado no se comunica solo con color)
export function chipVence(d) {
  if (d.dias_atraso > 0) return `<span class="chip alerta">${icono('alerta', 'ico-s')} Vencida hace ${plural(d.dias_atraso, 'día')}</span>`;
  if (!d.vence_en) return '<span class="chip">Sin vencimiento</span>';
  const n = entreDias(hoyChile(), d.vence_en);
  return `<span class="chip">${n === 0 ? 'Vence hoy' : `Vence en ${plural(n, 'día')}`}</span>`;
}

// ---------------------------------------------------------------- Ficha del proveedor
// cu = datos.cuentaProveedor(id) · p = proveedor
export function cuentaHtml(cu, p) {
  const sa = cu.saldoAnterior;
  const pend = cu.deudas.filter((d) => d.pendiente > 0 && !d.es_saldo_anterior);
  const hayAlgo = cu.deudas.length || cu.pagos.length;
  return `
    <h2 class="sec-t" id="cuenta">Cuenta con el proveedor</h2>
    <div class="resumen fiado-res">
      <div><p class="resumen-n monto">${clp(cu.deuda)}</p><p>Le debes</p></div>
      <div class="${cu.vencido ? 'alerta' : ''}"><p class="resumen-n monto">${clp(cu.vencido)}</p><p>Vencido</p></div>
      <div><p class="resumen-n">${p.plazo_credito_dias ? plural(p.plazo_credito_dias, 'día') : 'Sin plazo'}</p><p>Plazo</p></div>
    </div>
    ${cu.vencido ? `<p class="nota-falta alerta">${icono('alerta', 'ico-s')} Tienes ${clp(cu.vencido)} vencido con este proveedor (hace ${plural(cu.dias_atraso, 'día')}).</p>` : ''}
    ${cu.saldo_favor ? `<p class="nota-falta">Tienes ${clp(cu.saldo_favor)} a favor con este proveedor (pagaste más de lo que se le debe).</p>` : ''}
    ${sa && sa.pendiente > 0 ? `<div class="lista mt"><div class="fila"><div class="fila-txt">
        <p class="fila-t">Saldo anterior</p>
        <p class="fila-s">Deuda al ${fecha(sa.fecha)}${sa.pagado ? ` · pagado ${clp(sa.pagado)} de ${clp(sa.total)}` : ''}</p>
        ${sa.detalle ? `<p class="fila-s">${esc(sa.detalle)}</p>` : ''}
        ${chipVence(sa)}</div>
        <span class="monto">${clp(sa.pendiente)}</span></div></div>` : ''}
    ${sa && !sa.pendiente ? `<p class="ayuda pad-x">${icono('check', 'ico-s')} Saldo anterior de ${clp(sa.total)} (deuda al ${fecha(sa.fecha)}): pagado.</p>` : ''}
    ${pend.length ? `<div class="lista ${sa?.pendiente ? '' : 'mt'}" id="compras-por-pagar">${pend.map((d) => `
      <a class="fila" href="#/compras/${d.compra_id}"><div class="fila-txt">
        <p class="fila-t">${esc(docCompra(d))}</p>
        <p class="fila-s">${fecha(d.fecha)}${d.vence_en ? ` · vence ${fecha(d.vence_en)}` : ''}${d.pagado ? ` · pagado ${clp(d.pagado)} de ${clp(d.total)}` : ''}</p>
        ${chipVence(d)}</div>
        <span class="monto">${clp(d.pendiente)}</span>${icono('derecha', 'ico-chev')}</a>`).join('')}</div>`
      : sa?.pendiente ? '' : `<p class="texto-suave pad-x">${hayAlgo ? `${icono('check', 'ico-s')} No le debes nada.` : 'Sin compras a crédito. Al registrar una compra elige "A crédito" si queda debiéndose.'}</p>`}
    ${saldoForm(sa)}

    ${cu.deuda > 0 ? `<div class="pad"><button type="button" id="abrir-pago" class="btn sec">${icono('mas')} Registrar pago</button></div>
    <form id="form-pago" class="form pad abono-form" hidden novalidate>
      <h3 class="sub-t">Registrar pago al proveedor</h3>
      <label class="campo"><span>Monto ($)</span>
        <input name="monto" type="number" inputmode="numeric" min="1" placeholder="Le debes ${clp(cu.deuda)}" required></label>
      <button type="button" id="pago-todo" class="btn link izq">Paga todo: ${clp(cu.deuda)}</button>
      <label class="campo"><span>Fecha del pago</span><input name="fecha" type="date" max="${hoyChile()}" value="${hoyChile()}" required></label>
      <fieldset class="opciones"><legend>Forma de pago</legend>
        ${Object.entries(PAGOS_PROV).map(([k, t], i) => `<label class="opcion"><input type="radio" name="forma_pago" value="${k}" ${i ? '' : 'checked'}> ${t}</label>`).join('')}
      </fieldset>
      <label class="campo"><span>Nota (opcional)</span><input name="nota" maxlength="120" placeholder="Ej.: abono factura 4398"></label>
      <div id="pago-foto"></div>
      <p class="ayuda">El pago cubre primero ${sa?.pendiente ? 'el saldo anterior y después ' : ''}las compras más antiguas.</p>
      <p id="err-pago" class="error" role="alert"></p>
      <div class="fila-botones"><button type="button" id="cancelar-pago" class="btn sec">Cancelar</button>
        <button type="submit" class="btn prin sin-margen">Guardar pago</button></div>
    </form>` : ''}

    ${cu.pagos.length ? `<h3 class="sub-t pad-x">Pagos</h3>
    <div class="lista" id="pagos-prov">${cu.pagos.slice(0, 10).map((x) => `
      <div class="fila"><div class="fila-txt">
        <p class="fila-t">${fecha(x.fecha)} · ${esc(PAGOS_PROV[x.forma_pago] || x.forma_pago)}${x.anulado ? ' · <span class="txt-alerta">Anulado</span>' : ''}</p>
        ${x.nota || x.anulado_motivo ? `<p class="fila-s">${esc(x.anulado ? 'Motivo: ' + x.anulado_motivo : x.nota)}</p>` : ''}
        <div class="pago-btns">${x.foto ? `<button type="button" class="btn link izq ver-comprobante" data-foto="${esc(x.foto)}">${icono('camara', 'ico-s')} Ver comprobante</button>` : ''}
        ${!x.anulado ? `<button type="button" class="btn link izq anular-pago" data-id="${esc(x.id)}">Anular pago</button>` : ''}</div></div>
        <span class="monto ${x.anulado ? 'tachado' : ''}">${clp(x.monto)}</span></div>`).join('')}</div>` : ''}`;
}

// Saldo anterior: lo que se le debía al proveedor antes de usar la app (un monto, sin vencimiento obligatorio)
function saldoForm(sa) {
  const hoy = hoyChile();
  return `<div class="pad-x"><button type="button" id="abrir-saldo-prov" class="btn link izq">${icono(sa ? 'editar' : 'mas', 'ico-s')} ${sa ? 'Corregir saldo anterior' : 'Agregar saldo anterior'}</button></div>
    <form id="form-saldo-prov" class="form pad abono-form" hidden novalidate>
      <h3 class="sub-t">Saldo anterior con el proveedor</h3>
      <p class="ayuda">Lo que ya le debías antes de registrar compras a crédito en la app. Los pagos lo cubren primero.</p>
      <label class="campo"><span>Monto que le debías ($)</span>
        <input name="monto" type="number" inputmode="numeric" min="1" max="99999999" value="${sa ? sa.total : ''}" required></label>
      <label class="campo"><span>Deuda al</span><input name="fecha" type="date" max="${hoy}" value="${sa ? sa.fecha : hoy}" required></label>
      <label class="campo"><span>Vence el (opcional)</span><input name="vence_en" type="date" max="${sumarDias(hoy, 365)}" value="${sa?.vence_en || ''}"></label>
      <label class="campo"><span>Detalle (opcional)</span><input name="detalle" maxlength="120" value="${esc(sa?.detalle || '')}" placeholder="Ej.: facturas de noviembre"></label>
      <p id="err-saldo-prov" class="error" role="alert"></p>
      <div class="fila-botones"><button type="button" id="cancelar-saldo-prov" class="btn sec">Cancelar</button>
        <button type="submit" class="btn prin sin-margen">Guardar saldo</button></div>
      ${sa ? '<button type="button" id="quitar-saldo-prov" class="btn link izq txt-alerta">Quitar saldo anterior</button>' : ''}
    </form>`;
}

// Foto del comprobante (una, opcional): se sube al tomarla, en la carpeta del pago
function fotoPagoHtml(foto) {
  return foto ? `<div class="compra-fotos"><div class="compra-foto"><button type="button" class="compra-foto-ver" data-ver-pago aria-label="Ver comprobante"><img src="${esc(datos.urlFotoCompra(foto))}" alt=""></button>
      <button type="button" class="btn link quitar-foto" data-quitar-pago>Quitar</button></div></div>`
    : `<p class="fila-s">Foto del comprobante (opcional)</p><div class="fila-botones compra-foto-btns">
      <label class="btn sec">${icono('camara')} Tomar foto<input class="foto-pago" type="file" accept="image/*" capture="environment" hidden></label>
      <label class="btn sec">${icono('cuadricula')} Galería<input class="foto-pago" type="file" accept="image/*" hidden></label></div>`;
}

export function activarCuenta(v, p, cu, recargar) {
  const form = $('#form-pago', v), abrir = $('#abrir-pago', v);
  let pagoId = crypto.randomUUID(), foto = null;
  const cajaFoto = $('#pago-foto', v);
  const pintarFoto = () => { if (cajaFoto) cajaFoto.innerHTML = fotoPagoHtml(foto) + '<p class="ayuda foto-estado" aria-live="polite"></p>'; };
  pintarFoto();
  cajaFoto?.addEventListener('change', async (e) => {
    if (!e.target.classList.contains('foto-pago') || !e.target.files[0]) return;
    $('.foto-estado', cajaFoto).textContent = 'Subiendo foto…';
    try { foto = await datos.subirFotoCompra(pagoId, await prepararDocumento(e.target.files[0])); pintarFoto(); }
    catch (x) { pintarFoto(); $('.foto-estado', cajaFoto).textContent = x.message; }
  });
  cajaFoto?.addEventListener('click', (e) => {
    if (e.target.closest('[data-ver-pago]')) return verFoto(datos.urlFotoCompra(foto), 'Comprobante del pago');
    if (e.target.closest('[data-quitar-pago]')) { datos.borrarFotoCompra(foto); foto = null; pintarFoto(); }
  });
  const mostrar = (si) => { if (!form) return; form.hidden = !si; abrir.hidden = si; };
  abrir?.addEventListener('click', () => { mostrar(true); form.monto.focus(); form.scrollIntoView({ block: 'center' }); });
  $('#cancelar-pago', v)?.addEventListener('click', () => { if (foto) datos.borrarFotoCompra(foto); foto = null; pintarFoto(); mostrar(false); });
  $('#pago-todo', v)?.addEventListener('click', () => { form.monto.value = cu.deuda; });
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = leerForm(form), err = $('#err-pago', v);
    const monto = Math.floor(Number(d.monto) || 0);
    if (monto <= 0) { err.textContent = 'Escribe el monto del pago.'; return; }
    if (monto > cu.deuda) { err.textContent = `El pago no puede ser mayor que lo que le debes (${clp(cu.deuda)}).`; return; }
    if (!d.fecha || d.fecha > hoyChile()) { err.textContent = 'La fecha del pago no puede ser futura.'; return; }
    const b = form.querySelector('[type="submit"]'); b.disabled = true; b.textContent = 'Guardando…';
    try {
      await datos.registrarPagoProveedor({ id: pagoId, proveedor_id: Number(p.id), monto, fecha: d.fecha, forma_pago: d.forma_pago || 'transferencia', nota: d.nota, foto });
      aviso(monto === cu.deuda ? `Pago de ${clp(monto)} registrado: quedas al día con ${p.nombre}` : `Pago de ${clp(monto)} registrado`);
      pagoId = crypto.randomUUID(); foto = null;
      recargar();
    } catch (x) { err.textContent = x.message; b.disabled = false; b.textContent = 'Guardar pago'; }
  });
  $$('.ver-comprobante', v).forEach((b) => b.addEventListener('click', () => verFoto(datos.urlFotoCompra(b.dataset.foto), 'Comprobante del pago')));
  // Anular un pago: pide el motivo en la misma fila
  $$('.anular-pago', v).forEach((btn) => btn.addEventListener('click', () => {
    const fila = btn.closest('.fila');
    if (fila.nextElementSibling?.classList.contains('anular-form')) return;
    btn.hidden = true;
    fila.insertAdjacentHTML('afterend', `<form class="form pad anular-form" novalidate>
      <label class="campo"><span>Motivo de la anulación</span><input name="motivo" maxlength="120" placeholder="Ej.: se registró dos veces"></label>
      <p class="error" role="alert"></p>
      <div class="fila-botones"><button type="button" class="btn sec cancelar">Cancelar</button>
        <button type="submit" class="btn peligro sin-margen">Anular pago</button></div></form>`);
    const f = fila.nextElementSibling;
    f.motivo.focus();
    f.querySelector('.cancelar').addEventListener('click', () => { f.remove(); btn.hidden = false; });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const motivo = f.motivo.value.trim();
      if (!motivo) { f.querySelector('.error').textContent = 'Escribe el motivo.'; return; }
      try { await datos.anularPagoProveedor(btn.dataset.id, motivo); aviso('Pago anulado'); recargar(); }
      catch (x) { f.querySelector('.error').textContent = x.message; }
    });
  }));
  activarSaldo(v, p, recargar);
}

function activarSaldo(v, p, recargar) {
  const form = $('#form-saldo-prov', v), abrir = $('#abrir-saldo-prov', v), err = $('#err-saldo-prov', v);
  if (!form) return;
  const mostrar = (si) => { form.hidden = !si; abrir.hidden = si; };
  abrir.addEventListener('click', () => { mostrar(true); form.monto.focus(); form.scrollIntoView({ block: 'center' }); });
  $('#cancelar-saldo-prov', v).addEventListener('click', () => { err.textContent = ''; form.reset(); mostrar(false); });
  const guardar = async (monto, d, b, texto) => {
    b.disabled = true; const antes = b.textContent; b.textContent = texto;
    try {
      await datos.guardarSaldoProveedor({ proveedor_id: Number(p.id), monto, fecha: d.fecha, vence_en: d.vence_en, detalle: d.detalle });
      aviso(monto ? `Saldo anterior de ${clp(monto)} guardado` : 'Saldo anterior quitado');
      recargar();
    } catch (x) { err.textContent = x.message; b.disabled = false; b.textContent = antes; }
  };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const d = leerForm(form), monto = Math.floor(Number(d.monto) || 0), hoy = hoyChile();
    err.textContent = '';
    if (monto <= 0) { err.textContent = 'Escribe el monto que le debías.'; return; }
    if (monto > 99999999) { err.textContent = 'El monto es demasiado grande.'; return; }
    if (!d.fecha || d.fecha > hoy) { err.textContent = 'La fecha de la deuda no puede ser futura.'; return; }
    if (d.vence_en && d.vence_en < d.fecha) { err.textContent = 'El vencimiento no puede ser anterior a la fecha de la deuda.'; return; }
    guardar(monto, d, form.querySelector('[type="submit"]'), 'Guardando…');
  });
  $('#quitar-saldo-prov', v)?.addEventListener('click', (e) => {
    if (!confirm(`¿Quitar el saldo anterior con ${p.nombre}? Lo que le debes baja en ese monto. Los pagos ya registrados se quedan y pasan a cubrir sus compras.`)) return;
    guardar(0, {}, e.currentTarget, 'Quitando…');
  });
}

// ---------------------------------------------------------------- Reporte: cuentas por pagar
export async function vistaPorPagar(v) {
  barra({ titulo: 'Cuentas por pagar', atras: '#/reportes' });
  if (!datos.esAdmin()) { v.innerHTML = vacio('Solo para administradores', 'Lo que se debe a los proveedores lo ve un administrador.'); return; }
  const [m, provs] = await Promise.all([datos.porPagarTodos(), datos.proveedores()]);
  const nombre = new Map(provs.map((p) => [p.id, p.nombre]));
  const filas = [...m.values()].filter((f) => f.deuda > 0).map((f) => ({ ...f, nombre: nombre.get(f.proveedor_id) || '—' }))
    .sort((a, b) => b.vencido - a.vencido || b.dias_atraso - a.dias_atraso || b.deuda - a.deuda);
  const aFavor = [...m.values()].filter((f) => f.saldo_favor > 0).map((f) => ({ ...f, nombre: nombre.get(f.proveedor_id) || '—' }));
  const total = filas.reduce((s, f) => s + f.deuda, 0), vencido = filas.reduce((s, f) => s + f.vencido, 0);
  const proxima = filas.map((f) => f.proximo_vencimiento).filter((x) => x && x >= hoyChile()).sort()[0];
  if (!filas.length && !aFavor.length) {
    v.innerHTML = vacio('No le debes a nadie', 'No hay compras a crédito pendientes. Al registrar una compra elige "A crédito" si queda debiéndose.');
    return;
  }
  const detalle = (f) => [f.compras_pendientes ? plural(f.compras_pendientes, 'compra') : '', f.saldo_anterior ? `saldo anterior ${clp(f.saldo_anterior)}` : ''].filter(Boolean).join(' + ');
  v.innerHTML = `
    <div class="resumen fiado-res">
      <div><p class="resumen-n monto">${clp(total)}</p><p>Por pagar</p></div>
      <div class="${vencido ? 'alerta' : ''}"><p class="resumen-n monto">${clp(vencido)}</p><p>Vencido</p></div>
      <div><p class="resumen-n">${filas.length}</p><p>${filas.length === 1 ? 'Proveedor' : 'Proveedores'}</p></div>
    </div>
    ${proxima ? `<p class="ayuda pad-x">Próximo vencimiento: ${fecha(proxima)}.</p>` : ''}
    ${accionesHtml()}
    <h2 class="sec-t">Por proveedor · ${filas.length}</h2>
    ${filas.length ? `<div class="lista" id="lista-por-pagar">${filas.map((f) => `
      <a class="fila" href="#/proveedores/${f.proveedor_id}"><div class="fila-txt">
        <p class="fila-t">${esc(f.nombre)}</p>
        <p class="fila-s">${esc(detalle(f))}</p>
        ${f.vencido ? `<span class="chip alerta">${icono('alerta', 'ico-s')} ${clp(f.vencido)} vencido · ${plural(f.dias_atraso, 'día')}</span>`
          : f.proximo_vencimiento ? `<span class="chip">Vence ${fecha(f.proximo_vencimiento)}</span>` : '<span class="chip">Sin vencimiento</span>'}</div>
        <span class="monto">${clp(f.deuda)}</span>${icono('derecha', 'ico-chev')}</a>`).join('')}</div>`
      : `<p class="texto-suave pad-x">${icono('check', 'ico-s')} No le debes a ningún proveedor.</p>`}
    ${aFavor.length ? `<h2 class="sec-t">Saldo a favor</h2><div class="lista">${aFavor.map((f) => `
      <a class="fila" href="#/proveedores/${f.proveedor_id}"><div class="fila-txt"><p class="fila-t">${esc(f.nombre)}</p>
        <p class="fila-s">Pagaste más de lo que se le debe</p></div><span class="monto">${clp(f.saldo_favor)}</span>${icono('derecha', 'ico-chev')}</a>`).join('')}</div>` : ''}`;
  activarAcciones(v, {
    nombre: () => `COVECA-cuentas-por-pagar-${hoyChile()}.pdf`,
    pdf: async () => {
      const r = await nuevoReporte({ titulo: 'Cuentas por pagar', subtitulo: `Proveedores · al ${fecha(hoyChile())}` });
      r.resumen([
        { valor: clp(total), etiqueta: 'Por pagar', color: COLORES.AZUL, grande: true },
        { valor: clp(vencido), etiqueta: 'Vencido', color: vencido ? COLORES.ROJO_TEXTO : undefined },
        { valor: String(filas.length), etiqueta: 'Proveedores' },
      ]);
      if (filas.length) {
        r.seccion('Por proveedor', 'Primero lo vencido. Los pagos cubren primero el saldo anterior y después las compras más antiguas.');
        r.tabla([{ titulo: 'Proveedor' }, { titulo: 'Detalle', ancho: 40 }, { titulo: 'Vence', ancho: 22 }, { titulo: 'Vencido', ancho: 24, alinear: 'right' }, { titulo: 'Debes', ancho: 26, alinear: 'right' }],
          filas.map((f) => [f.nombre, detalle(f), f.proximo_vencimiento ? fecha(f.proximo_vencimiento) : '—', f.vencido ? clp(f.vencido) : '—', clp(f.deuda)]),
          { pie: ['Total', '', '', clp(vencido), clp(total)], colorFila: (i, col) => (filas[i].vencido && col >= 3 ? COLORES.ROJO_TEXTO : null) });
      }
      if (aFavor.length) {
        r.seccion('Saldo a favor', 'Pagaste más de lo que se le debe a estos proveedores.');
        r.tabla([{ titulo: 'Proveedor' }, { titulo: 'A favor', ancho: 30, alinear: 'right' }], aFavor.map((f) => [f.nombre, clp(f.saldo_favor)]));
      }
      return r.terminar();
    },
    mensaje: () => '*COVECA – Cuentas por pagar* · proveedores',
  });
}
