// Boleta o factura de cada nota (migraciones 0065 y 0067). COVECA es facturador electrónico: toda venta lleva boleta o
// factura. Se pueden emitir en el SII y registrar aquí su número (folio) y fecha, o (0067) emitir desde la app por el
// proveedor de facturación: solo administradores, el servidor arma el documento con los datos de la base. Para
// corregir una ya emitida: nota de crédito.
import { $, esc, barra, icono, aviso, clp, fecha, hoyChile, vacio, plural } from '../ui.js';
import { esEscritorio } from '../escritorio.js';
import { imprimirPdf, guardarPdf } from '../pdf.js';
import * as datos from '../datos.js';
import { desgloseIva, TIPOS_DOC, nombreDoc, nombreDocFrase, saldoDoc, docVigente, faltaParaFactura, estadoDoc, tiposEmision } from '../iva.js';

const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
  : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));

// En qué ambiente emite la app según configuracion.facturacion.emite (0067): null = no emite (se registra a mano).
export const ambienteEmision = (emite) => (emite === 'proveedor' ? 'produccion' : emite === 'pruebas' ? 'pruebas' : null);

// Bloque "Boleta o factura" de la nota. puede = quien tomó el pedido o un administrador, con la nota ya subida.
// fact = configuracion.facturacion: con emite 'pruebas' o 'proveedor' un administrador emite desde la app los tipos
// habilitados (fact.tipos, 0068).
export function documentosNotaHtml(docs, p, puede, fact = {}) {
  const admin = datos.esAdmin();
  const amb = admin ? ambienteEmision(fact.emite) : null;
  const tipos = tiposEmision(fact);
  const emiteVenta = tipos.includes(33) || tipos.includes(39);
  const queEmite = tipos.includes(39) ? (tipos.includes(33) ? 'boleta o factura' : 'boleta') : 'factura';
  const vivos = docs.filter((d) => !d.quitado_en);
  const vig = docVigente(vivos);
  const anulada = p.estado === 'anulado';
  if (anulada && !vivos.length) return '';
  const fila = (d) => {
    const ref = d.referencia_id ? vivos.find((x) => x.id === d.referencia_id) : null;
    const sub = d.tipo === 61 ? `Corrige ${ref ? esc(nombreDocFrase(ref)) : 'un documento'}${d.motivo ? ` · ${esc(d.motivo)}` : ''}`
      : `Neto ${clp(d.neto)} · IVA ${clp(d.iva)}${d.receptor?.razon_social ? ` · ${esc(d.receptor.razon_social)}` : ''}`;
    const quitar = admin && d.origen === 'externo' && !vivos.some((x) => x.referencia_id === d.id);
    const est = estadoDoc(d);
    const app = d.origen === 'app';
    const enCurso = app && !d.folio && ['por_emitir', 'enviando'].includes(d.estado);
    const nc = amb && app && d.folio && [33, 39].includes(d.tipo) && ['emitido', 'aceptado'].includes(d.estado)
      && d.ambiente === amb && saldoDoc(d, vivos) > 0 && tipos.includes(61);
    const pdf = app && d.folio && d.proveedor_ref;
    const ver = pdf || d.url_consulta;
    const revisar = d.error && !['por_emitir', 'rechazado'].includes(d.estado);   // emitido, pero con algo que revisar
    return `<div class="fila doc-fila${est.tipo === 'error' ? ' doc-error' : ''}" data-doc="${esc(d.id)}"><div class="fila-txt">
        <p class="fila-t">${icono(est.tipo === 'error' ? 'alerta' : 'nota', 'ico-s')} ${esc(nombreDoc(d))}${d.ambiente === 'pruebas' ? ' <span class="chip chip-prueba">Prueba</span>' : ''}</p>
        <p class="fila-s">${fecha(d.fecha_emision)} · ${app ? esc(est.txt) : 'Emitida en el SII'}</p>
        <p class="fila-s">${sub}</p>
        ${d.error ? `<p class="fila-s txt-alerta doc-aviso">${revisar ? `${icono('alerta', 'ico-s')} Revisar: ` : ''}${esc(d.error)}</p>` : ''}
        ${admin && (enCurso || ver || nc) ? `<div class="doc-acciones">
          ${enCurso ? `<button type="button" class="btn sec sin-margen doc-reintentar" data-id="${esc(d.id)}">${d.error ? 'Reintentar' : 'Revisar de nuevo'}</button>` : ''}
          ${pdf ? `<button type="button" class="btn link izq doc-ver" data-id="${esc(d.id)}" data-nombre="${esc(`${TIPOS_DOC[d.tipo]?.nombre || 'Documento'}-${d.folio}`)}">${icono('impresora', 'ico-s')} Ver e imprimir</button>`
            : d.url_consulta ? `<a class="btn link izq doc-ver" data-externo href="${esc(d.url_consulta)}" target="_blank" rel="noopener">${icono('impresora', 'ico-s')} Ver e imprimir</a>` : ''}
          ${nc ? `<a class="btn link izq doc-nc" href="#/pedidos/${esc(p.id)}/emitir?nc=${esc(d.id)}">${icono('editar', 'ico-s')} Emitir nota de crédito</a>` : ''}
        </div>` : ''}
        ${admin && enCurso && d.estado === 'por_emitir' && d.error ? `<details class="doc-quitar"><summary>Descartar este intento</summary>
          <form class="form" data-descartar="${esc(d.id)}">
            <p class="ayuda">Úsalo si vas a emitir el documento de otra forma (por ejemplo, en el SII). Si el proveedor sí lo alcanzó a emitir, reintentar lo recupera sin duplicarlo.</p>
            <label class="campo"><span>Motivo</span><input name="motivo" maxlength="120" required placeholder="Ej.: se emitirá en el SII"></label>
            <button type="submit" class="btn peligro sin-margen">Descartar intento</button></form></details>` : ''}
        ${quitar ? `<details class="doc-quitar"><summary>Quitar este registro</summary>
          <form class="form" data-quitar="${esc(d.id)}">
            <p class="ayuda">Solo si se registró por error (por ejemplo, un número equivocado). No anula nada en el SII.</p>
            <label class="campo"><span>Motivo</span><input name="motivo" maxlength="120" required placeholder="Ej.: el número era de otra nota"></label>
            <button type="submit" class="btn peligro sin-margen">Quitar registro</button></form></details>` : ''}
      </div><span class="monto">${d.tipo === 61 ? '-' : ''}${clp(d.total)}</span></div>`;
  };
  const falta = !anulada && !vig && !p.porSubir;
  const prueba = vivos.some((d) => [33, 39].includes(d.tipo) && d.ambiente === 'pruebas' && d.estado !== 'rechazado' && saldoDoc(d, vivos) > 0);
  const real = amb === 'produccion';
  return `<h2 class="sec-t">Boleta o factura</h2>
    ${falta ? `<div class="nota-bajo-lista doc-falta">
      <p class="fila-t">${icono('alerta', 'ico-s')} Esta venta todavía no tiene boleta ni factura</p>
      <p class="fila-s">${real && emiteVenta ? `${tipos.includes(39) ? 'Emítela aquí.' : 'Si es factura, emítela aquí; la boleta, en el SII.'} Si ya la emitiste en el SII, registra su número.` : 'Emítela en el SII y registra aquí su número.'} Toda venta debe llevar boleta o factura.</p></div>` : ''}
    ${vivos.length ? `<div class="lista">${vivos.map(fila).join('')}</div>` : ''}
    ${puede && !p.porSubir ? `<div class="pad nota-documento">
      ${falta && real && emiteVenta ? `<a class="btn sec" id="emitir-doc" href="#/pedidos/${esc(p.id)}/emitir">${icono('nota')} Emitir ${queEmite}</a>` : ''}
      ${falta ? `<a class="btn ${real && emiteVenta ? 'link izq' : 'sec'}" id="registrar-doc" href="#/pedidos/${esc(p.id)}/documento">${real && emiteVenta ? `${icono('editar', 'ico-s')} Ya la emití en el SII: registrar su número` : `${icono('nota')} Registrar boleta o factura`}</a>` : ''}
      ${amb === 'pruebas' && emiteVenta && !anulada && !prueba ? `<a class="btn link izq" id="emitir-doc" href="#/pedidos/${esc(p.id)}/emitir">${icono('nota', 'ico-s')} Probar emisión (ambiente de pruebas)</a>` : ''}
      ${vig && vig.folio ? `<a class="btn link izq" id="registrar-nc" href="#/pedidos/${esc(p.id)}/documento?nc=${esc(vig.id)}">${icono('editar', 'ico-s')} Registrar nota de crédito</a>
        <p class="ayuda">${vig.origen === 'app' && real && tipos.includes(61) ? 'Para corregir o anular esta venta, emite la nota de crédito desde la boleta o factura. Si la emitiste en el SII, regístrala aquí.'
          : 'Si hay que corregir o anular esta venta: emite la nota de crédito en el SII y regístrala aquí.'}</p>` : ''}
    </div>` : ''}`;
}

// Acciones del bloque: quitar un registro equivocado, reintentar o descartar un envío. alCambiar redibuja la nota.
export function activarDocumentos(v, alCambiar) {
  v.querySelectorAll('form[data-quitar]').forEach((f) => f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const motivo = f.motivo.value.trim();
    if (!motivo) { aviso('Escribe por qué se quita el registro.', 'error'); return; }
    const b = f.querySelector('[type="submit"]'); b.disabled = true;
    try { await datos.quitarDocumento(f.dataset.quitar, motivo); aviso('Registro quitado'); alCambiar(); }
    catch (err) { b.disabled = false; aviso(err.message, 'error'); }
  }));
  v.querySelectorAll('form[data-descartar]').forEach((f) => f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const motivo = f.motivo.value.trim();
    if (!motivo) { aviso('Escribe por qué se descarta.', 'error'); return; }
    const b = f.querySelector('[type="submit"]'); b.disabled = true;
    try { await datos.descartarEmision(f.dataset.descartar, motivo); aviso('Intento descartado'); alCambiar(); }
    catch (err) { b.disabled = false; aviso(err.message, 'error'); }
  }));
  v.querySelectorAll('button.doc-ver').forEach((b) => b.addEventListener('click', async () => {
    const txt = b.innerHTML; b.disabled = true; b.innerHTML = `${icono('reloj', 'ico-s')} Trayendo el documento…`;
    try {
      const base64 = await datos.pdfDocumento(b.dataset.id);
      if (esEscritorio()) imprimirPdf(base64);   // PC: impresora normal (decisión del 16-12-2026)
      else aviso(`Guardado en ${await guardarPdf(base64, `${b.dataset.nombre}.pdf`)}`);
    } catch (err) { aviso(err.message, 'error'); }
    b.disabled = false; b.innerHTML = txt;
  }));
  v.querySelectorAll('.doc-reintentar').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    try { const d = await datos.enviarDocumento(b.dataset.id); aviso(`${nombreDoc(d)} emitida`); }
    catch (err) { aviso(err.message, 'error'); }
    alCambiar();
  }));
}

// #/pedidos/:id/documento  (boleta o factura)  ·  ?nc=<id del documento> (nota de crédito)
export async function vistaDocumentoNuevo(v, id) {
  const ncId = new URLSearchParams(location.hash.split('?')[1] || '').get('nc');
  const [p, docs] = await Promise.all([datos.pedido(id), datos.documentosPedido(id)]);
  const vivos = docs.filter((d) => !d.quitado_en);
  const ref = ncId ? vivos.find((d) => d.id === ncId) : null;
  const titulo = ref ? 'Nota de crédito' : 'Boleta o factura';
  barra({ titulo, sub: `Nota N° ${p.numero ?? '—'} · ${p.cliente}`, atras: `#/pedidos/${id}` });
  if (ncId && !ref) throw new Error('No se encontró el documento que corrige la nota de crédito.');
  if (!ref && docVigente(vivos)) { location.hash = `#/pedidos/${id}`; return; }
  const cli = p.cliente_id != null ? await datos.cliente(p.cliente_id).catch(() => null) : null;
  const falta = faltaParaFactura(cli);
  const idDoc = uuid();   // uno por formulario: reintentar no duplica
  let tipo = ref ? 61 : 39;
  const saldo = ref ? saldoDoc(ref, vivos) : 0;

  const pintar = () => {
    const monto = ref ? Number($('#doc-monto', v)?.value ?? saldo) || 0 : p.total;
    const d = desgloseIva(monto);
    const bloqueo = tipo === 33 && falta.length;
    v.innerHTML = `<form id="f-doc" class="form pad" novalidate>
      ${ref ? `<p class="ayuda">Corrige la <b>${esc(nombreDocFrase(ref))}</b> del ${fecha(ref.fecha_emision)}. Queda vigente por ${clp(saldo)}.</p>`
      : `<p class="ayuda">Emite el documento en el SII por el total de la nota y escribe aquí su número.</p>
      <fieldset class="opciones"><legend>Documento</legend>
        <label class="opcion"><input type="radio" name="tipo" value="39" ${tipo === 39 ? 'checked' : ''}> Boleta</label>
        <label class="opcion"><input type="radio" name="tipo" value="33" ${tipo === 33 ? 'checked' : ''}> Factura</label>
      </fieldset>`}
      ${tipo === 33 ? (falta.length
        ? `<a class="nota-falta alerta" href="#/clientes/${p.cliente_id}/editar">${icono('alerta', 'ico-s')} Para facturar falta en la ficha del cliente: ${esc(falta.join(', '))}. Toca para completar.</a>`
        : `<dl class="datos doc-receptor">
            <div class="dato"><dt>Razón social</dt><dd>${esc(cli.razon_social)}</dd></div>
            <div class="dato"><dt>RUT</dt><dd>${esc(cli.rut)}</dd></div>
            <div class="dato"><dt>Giro</dt><dd>${esc(cli.giro)}</dd></div>
            <div class="dato"><dt>Dirección</dt><dd>${esc(`${cli.direccion}, ${cli.comuna}`)}</dd></div></dl>`) : ''}
      <label class="campo"><span>N° (folio) del documento</span>
        <input id="doc-folio" name="folio" type="number" inputmode="numeric" min="1" max="999999999" required autocomplete="off" placeholder="Ej.: 125"></label>
      <label class="campo"><span>Fecha de emisión</span>
        <input id="doc-fecha" name="fecha" type="date" max="${hoyChile()}" value="${hoyChile()}" required></label>
      ${ref ? `<label class="campo"><span>Monto de la nota de crédito</span>
        <input id="doc-monto" name="total" type="number" inputmode="numeric" min="1" max="${saldo}" value="${monto || ''}" required></label>
      <label class="campo"><span>Motivo</span>
        <input id="doc-motivo" name="motivo" maxlength="120" required placeholder="Ej.: devolvió 2 cajas · anula la venta"></label>` : ''}
      <dl class="totales doc-totales">
        <div><dt>Neto</dt><dd class="monto">${clp(d.neto)}</dd></div>
        <div><dt>IVA (19 %)</dt><dd class="monto">${clp(d.iva)}</dd></div>
        <div class="total"><dt>Total</dt><dd class="monto">${clp(d.total)}</dd></div>
      </dl>
      <p class="ayuda">${ref ? 'El monto incluye IVA.' : 'El total es el de la nota de venta (precios con IVA incluido).'}</p>
      <p id="err-doc" class="error" role="alert"></p>
      <div class="pie-fijo"><button type="submit" class="btn prin" ${bloqueo ? 'disabled' : ''}>${icono('check')} Registrar ${esc(TIPOS_DOC[tipo].nombre.toLowerCase())}</button></div>
    </form>`;
    activar();
  };
  const activar = () => {
    const f = $('#f-doc', v);
    f.querySelectorAll('input[name="tipo"]').forEach((r) => r.addEventListener('change', () => {
      const folio = $('#doc-folio', v).value, dia = $('#doc-fecha', v).value;
      tipo = Number(r.value); pintar();
      $('#doc-folio', v).value = folio; $('#doc-fecha', v).value = dia;
    }));
    $('#doc-monto', v)?.addEventListener('input', () => {
      const d = desgloseIva(Number($('#doc-monto', v).value) || 0);
      const dd = v.querySelectorAll('.doc-totales dd');
      dd[0].textContent = clp(d.neto); dd[1].textContent = clp(d.iva); dd[2].textContent = clp(d.total);
    });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('#err-doc', v); err.textContent = '';
      const folio = Number($('#doc-folio', v).value);
      if (!folio || folio < 1) { err.textContent = 'Escribe el N° (folio) del documento.'; return; }
      const doc = { id: idDoc, pedido_id: p.id, tipo, folio, fecha: $('#doc-fecha', v).value || hoyChile() };
      if (ref) {
        Object.assign(doc, { referencia_id: ref.id, total: Number($('#doc-monto', v).value) || 0, motivo: $('#doc-motivo', v).value.trim() });
        if (!doc.total || doc.total > saldo) { err.textContent = `El monto debe ser entre $1 y ${clp(saldo)}.`; return; }
        if (!doc.motivo) { err.textContent = 'Escribe el motivo de la nota de crédito.'; return; }
      }
      const b = f.querySelector('[type="submit"]'); b.disabled = true;
      try {
        const r = await datos.registrarDocumento(doc);
        aviso(`${nombreDoc(r)} registrada en la nota N° ${p.numero}`);
        location.hash = `#/pedidos/${p.id}`;
      } catch (ex) { err.textContent = ex.message; b.disabled = false; }
    });
  };
  pintar();
}

// #/pedidos/:id/emitir  (boleta o factura emitida desde la app)  ·  ?nc=<id> (nota de crédito de un documento emitido)
// Solo administradores, con la emisión activada (0067). El servidor arma el documento con la nota guardada.
export async function vistaEmitir(v, id) {
  const ncId = new URLSearchParams(location.hash.split('?')[1] || '').get('nc');
  const [p, docs, fact] = await Promise.all([datos.pedido(id), datos.documentosPedido(id), datos.facturacion()]);
  const amb = datos.esAdmin() ? ambienteEmision(fact.emite) : null;
  const vivos = docs.filter((d) => !d.quitado_en);
  const ref = ncId ? vivos.find((d) => d.id === ncId) : null;
  const tipos = tiposEmision(fact);
  barra({ titulo: ref ? 'Emitir nota de crédito' : tipos.includes(39) ? (tipos.includes(33) ? 'Emitir boleta o factura' : 'Emitir boleta') : 'Emitir factura', sub: `Nota N° ${p.numero ?? '—'} · ${p.cliente}`, atras: `#/pedidos/${id}` });
  if (!amb) throw new Error(datos.esAdmin() ? 'La emisión desde la app aún no está activada: emite el documento en el SII y regístralo en la nota.'
    : 'Solo un administrador puede emitir boletas y facturas desde la app.');
  if (ncId && !ref) throw new Error('No se encontró el documento que corrige la nota de crédito.');
  if (ref && !tipos.includes(61)) throw new Error('La nota de crédito aún no está habilitada para emitirse desde la app: emítela en el SII y regístrala en la nota.');
  if (!ref && !tipos.includes(33) && !tipos.includes(39)) throw new Error('La boleta y la factura aún no están habilitadas para emitirse desde la app: emítela en el SII y regístrala en la nota.');
  const conBoleta = tipos.includes(39), conFactura = tipos.includes(33);
  const cli = p.cliente_id != null ? await datos.cliente(p.cliente_id).catch(() => null) : null;
  const falta = faltaParaFactura(cli);
  const idDoc = uuid();   // uno por formulario: reintentar no duplica (viaja al proveedor como clave externa)
  // Sugerida: factura si la ficha tributaria está completa (el cliente puede pedir una u otra; se cambia aquí).
  let tipo = ref ? 61 : !conBoleta ? 33 : !conFactura ? 39 : falta.length ? 39 : 33;
  const saldo = ref ? saldoDoc(ref, vivos) : 0;
  const prueba = amb === 'pruebas';

  const pintar = () => {
    const monto = ref ? Number($('#doc-monto', v)?.value ?? saldo) || 0 : p.total;
    const d = desgloseIva(monto);
    const bloqueo = tipo === 33 && falta.length;
    v.innerHTML = `<form id="f-emitir" class="form pad" novalidate>
      ${prueba ? `<p class="aviso-prueba">${icono('alerta', 'ico-s')} Ambiente de pruebas: el documento no llega al SII ni vale como boleta o factura.</p>` : ''}
      ${ref ? `<p class="ayuda">Corrige la <b>${esc(nombreDocFrase(ref))}</b> del ${fecha(ref.fecha_emision)}. Queda vigente por ${clp(saldo)}.</p>`
      : `<p class="ayuda">Se emite por el total de la nota, con sus productos y precios (IVA incluido).</p>
      ${conBoleta && conFactura ? `<fieldset class="opciones"><legend>Documento</legend>
        <label class="opcion"><input type="radio" name="tipo" value="39" ${tipo === 39 ? 'checked' : ''}> Boleta</label>
        <label class="opcion"><input type="radio" name="tipo" value="33" ${tipo === 33 ? 'checked' : ''}> Factura</label>
      </fieldset>` : !conBoleta ? `<p class="ayuda doc-sin-boleta">${icono('alerta', 'ico-s')} Desde la app por ahora solo se emiten facturas. Si el cliente pide boleta, emítela en el SII y <a href="#/pedidos/${esc(p.id)}/documento">registra su número</a>.</p>` : ''}`}
      ${tipo === 33 ? (falta.length
        ? `<a class="nota-falta alerta" href="#/clientes/${p.cliente_id}/editar">${icono('alerta', 'ico-s')} Para facturar falta en la ficha del cliente: ${esc(falta.join(', '))}. Toca para completar.</a>`
        : `<dl class="datos doc-receptor">
            <div class="dato"><dt>Razón social</dt><dd>${esc(cli.razon_social)}</dd></div>
            <div class="dato"><dt>RUT</dt><dd>${esc(cli.rut)}</dd></div>
            <div class="dato"><dt>Giro</dt><dd>${esc(cli.giro)}</dd></div>
            <div class="dato"><dt>Dirección</dt><dd>${esc(`${cli.direccion}, ${cli.comuna}`)}</dd></div></dl>`) : ''}
      ${ref ? `<label class="campo"><span>Monto de la nota de crédito</span>
        <input id="doc-monto" name="total" type="number" inputmode="numeric" min="1" max="${saldo}" value="${monto || ''}" required></label>
      <label class="campo"><span>Motivo</span>
        <input id="doc-motivo" name="motivo" maxlength="120" required placeholder="Ej.: devolvió 2 cajas · anula la venta"></label>` : ''}
      <dl class="totales doc-totales">
        <div><dt>Neto</dt><dd class="monto">${clp(d.neto)}</dd></div>
        <div><dt>IVA (19 %)</dt><dd class="monto">${clp(d.iva)}</dd></div>
        <div class="total"><dt>Total</dt><dd class="monto">${clp(d.total)}</dd></div>
      </dl>
      <p class="ayuda">El neto y el IVA finales los calcula el sistema de facturación; el total no cambia.</p>
      <p id="err-emitir" class="error" role="alert"></p>
      <div class="pie-fijo"><button type="submit" class="btn prin" ${bloqueo ? 'disabled' : ''}>${icono('check')} Emitir ${esc(TIPOS_DOC[tipo].nombre.toLowerCase())}${prueba ? ' de prueba' : ''}</button></div>
    </form>`;
    activar();
  };
  const activar = () => {
    const f = $('#f-emitir', v);
    f.querySelectorAll('input[name="tipo"]').forEach((r) => r.addEventListener('change', () => { tipo = Number(r.value); pintar(); }));
    $('#doc-monto', v)?.addEventListener('input', () => {
      const d = desgloseIva(Number($('#doc-monto', v).value) || 0);
      const dd = v.querySelectorAll('.doc-totales dd');
      dd[0].textContent = clp(d.neto); dd[1].textContent = clp(d.iva); dd[2].textContent = clp(d.total);
    });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('#err-emitir', v); err.textContent = '';
      const doc = { id: idDoc, pedido_id: p.id, tipo };
      if (ref) {
        Object.assign(doc, { referencia_id: ref.id, total: Number($('#doc-monto', v).value) || 0, motivo: $('#doc-motivo', v).value.trim() });
        if (!doc.total || doc.total > saldo) { err.textContent = `El monto debe ser entre $1 y ${clp(saldo)}.`; return; }
        if (!doc.motivo) { err.textContent = 'Escribe el motivo de la nota de crédito.'; return; }
      }
      const b = f.querySelector('[type="submit"]'); b.disabled = true;
      b.innerHTML = `${icono('reloj')} Emitiendo…`;
      try {
        const r = await datos.emitirDocumento(doc);
        aviso(`${nombreDoc(r)} emitida para la nota N° ${p.numero}`);
        location.hash = `#/pedidos/${p.id}`;
      } catch (ex) {
        // Si el registro alcanzó a crearse, la nota lo muestra con "Reintentar" (mismo documento: no se duplica).
        const ya = (await datos.documentosPedido(p.id).catch(() => [])).some((x) => x.id === idDoc);
        if (ya) { aviso(ex.message, 'error'); location.hash = `#/pedidos/${p.id}`; return; }
        err.textContent = ex.message; pintarBoton(b);
      }
    });
  };
  const pintarBoton = (b) => { b.disabled = false; b.innerHTML = `${icono('check')} Emitir ${esc(TIPOS_DOC[tipo].nombre.toLowerCase())}${prueba ? ' de prueba' : ''}`; };
  pintar();
}

// #/documentos/lote — emitir en lote las boletas y facturas de las notas de la Carga para bodega (decisión de
// Francisco, 16-12-2026: en bodega, con buena señal, como regla; lo que quede se emite desde cada nota).
// Las notas llegan en sessionStorage (coveca-lote-docs = { ids, titulo, volver }). Se emiten de a una, en orden.
export const LOTE = 'coveca-lote-docs';
export async function vistaEmitirLote(v) {
  let lote = null;
  try { lote = JSON.parse(sessionStorage.getItem(LOTE) || 'null'); } catch { /* sin lote */ }
  const volver = lote?.volver || '#/reportes/carga';
  barra({ titulo: 'Emitir boletas y facturas', sub: lote?.titulo || '', atras: volver });
  const fact = await datos.facturacion();
  const amb = datos.esAdmin() ? ambienteEmision(fact.emite) : null;
  if (!amb) throw new Error(datos.esAdmin() ? 'La emisión desde la app aún no está activada: emite los documentos en el SII y regístralos en cada nota.'
    : 'Solo un administrador puede emitir boletas y facturas desde la app.');
  const ids = (lote?.ids || []).filter(Boolean);
  if (!ids.length) { v.innerHTML = vacio('Sin notas para emitir', 'Abre la Carga para bodega y toca "Emitir boletas y facturas".'); return; }
  const [peds, docs, clis] = await Promise.all([
    Promise.all(ids.map((id) => datos.pedido(id).catch(() => null))),
    datos.documentosDePedidos(ids),
    datos.clientes({ inactivos: true }).catch(() => []),
  ]);
  const prueba = amb === 'pruebas';
  const tipos = tiposEmision(fact);
  const conBoleta = tipos.includes(39), conFactura = tipos.includes(33);
  if (!conBoleta && !conFactura) throw new Error('La boleta y la factura aún no están habilitadas para emitirse desde la app: emítelas en el SII y regístralas en cada nota.');
  const filas = peds.filter((p) => p && p.estado !== 'anulado').map((p) => {
    const ds = docs.filter((d) => d.pedido_id === p.id && !d.quitado_en);
    const tiene = prueba ? ds.find((d) => [33, 39].includes(d.tipo) && d.ambiente === 'pruebas' && d.estado !== 'rechazado' && saldoDoc(d, ds) > 0) : docVigente(ds);
    const cli = clis.find((c) => String(c.id) === String(p.cliente_id));
    const falta = faltaParaFactura(cli);
    // Sugerida: factura con la ficha completa; si no, boleta (o nada, si la boleta aún no se emite desde la app).
    const sug = conFactura && !falta.length ? 33 : conBoleta ? 39 : 0;
    return { p, tiene, falta, tipo: tiene ? 0 : sug, uuid: uuid(), hecho: null };
  });
  const porEmitir = () => filas.filter((f) => !f.tiene && f.tipo && f.hecho?.ok !== true);
  let corriendo = false;

  const pintar = () => {
    const n = porEmitir().length;
    v.innerHTML = `<div class="pad">
      ${prueba ? `<p class="aviso-prueba">${icono('alerta', 'ico-s')} Ambiente de pruebas: los documentos no llegan al SII ni valen como boleta o factura.</p>` : ''}
      <p class="ayuda">Se sugiere factura cuando la ficha del cliente tiene sus datos tributarios completos. Cámbialo en cada nota si el cliente pide otra cosa.</p>
      ${conBoleta ? '' : `<p class="ayuda doc-sin-boleta">${icono('alerta', 'ico-s')} La boleta aún no se emite desde la app: emítela en el SII y regístrala en cada nota.</p>`}</div>
      <div class="lista lote-docs">${filas.map((f, i) => `
        <div class="fila lote-fila" data-i="${i}"><div class="fila-txt">
          <p class="fila-t">Nota N° ${esc(f.p.numero ?? '—')} · ${esc(f.p.cliente)}</p>
          ${f.tiene ? `<p class="fila-s">${icono('check', 'ico-s')} Ya tiene ${esc(nombreDocFrase(f.tiene))}</p>`
          : f.hecho ? `<p class="fila-s ${f.hecho.ok ? '' : 'txt-alerta'} lote-estado">${icono(f.hecho.ok ? 'check' : 'alerta', 'ico-s')} ${esc(f.hecho.txt)}</p>`
          : `<label class="campo lote-tipo"><span>Documento</span><select data-tipo="${i}" ${corriendo ? 'disabled' : ''}>
              <option value="39" ${f.tipo === 39 ? 'selected' : ''} ${conBoleta ? '' : 'disabled'}>Boleta${conBoleta ? '' : ' (en el SII)'}</option>
              <option value="33" ${f.tipo === 33 ? 'selected' : ''} ${f.falta.length || !conFactura ? 'disabled' : ''}>Factura${f.falta.length ? ' (faltan datos del cliente)' : !conFactura ? ' (en el SII)' : ''}</option>
              <option value="0" ${f.tipo === 0 ? 'selected' : ''}>No emitir ahora</option></select></label>`}
        </div><span class="monto">${clp(f.p.total)}</span></div>`).join('')}</div>
      <div class="pie-fijo"><button type="button" class="btn prin" id="emitir-lote" ${!n || corriendo ? 'disabled' : ''}>
        ${corriendo ? `${icono('reloj')} Emitiendo…` : n ? `${icono('check')} Emitir ${plural(n, 'documento')}${prueba ? ' de prueba' : ''}` : 'Nada por emitir'}</button></div>`;
    v.querySelectorAll('select[data-tipo]').forEach((s) => s.addEventListener('change', () => { filas[s.dataset.tipo].tipo = Number(s.value); pintar(); }));
    $('#emitir-lote', v)?.addEventListener('click', emitir);
  };
  const emitir = async () => {
    corriendo = true; pintar();
    let bien = 0, mal = 0;
    for (const f of porEmitir()) {
      try {
        const d = await datos.emitirDocumento({ id: f.uuid, pedido_id: f.p.id, tipo: f.tipo });   // mismo id al reintentar: no se duplica
        f.hecho = { ok: true, txt: `${nombreDoc(d)} emitida` }; bien++;
      } catch (e) {
        f.hecho = { ok: false, txt: e.message }; mal++;
      }
      pintar();
    }
    corriendo = false; pintar();
    aviso(mal ? `${plural(bien, 'emitida')}, ${plural(mal, 'con problema')}. Toca de nuevo para reintentar.` : `${plural(bien, 'documento')} ${bien === 1 ? 'emitido' : 'emitidos'}`, mal ? 'error' : undefined);
  };
  pintar();
}
