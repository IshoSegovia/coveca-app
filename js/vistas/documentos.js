// Boleta o factura de cada nota (migración 0065). COVECA es facturador electrónico: toda venta lleva boleta o factura.
// Mientras la app no las emite sola, se emiten en el SII y aquí se registra su número (folio) y fecha; el total sale
// de la nota y el servidor calcula neto e IVA. Para corregir una ya emitida: nota de crédito (también se registra).
import { $, esc, barra, icono, aviso, clp, fecha, hoyChile } from '../ui.js';
import * as datos from '../datos.js';
import { desgloseIva, TIPOS_DOC, nombreDoc, nombreDocFrase, saldoDoc, docVigente, faltaParaFactura } from '../iva.js';

const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
  : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));

// Bloque "Boleta o factura" de la nota. puede = quien tomó el pedido o un administrador, con la nota ya subida.
export function documentosNotaHtml(docs, p, puede) {
  const vivos = docs.filter((d) => !d.quitado_en);
  const vig = docVigente(vivos);
  const anulada = p.estado === 'anulado';
  if (anulada && !vivos.length) return '';
  const fila = (d) => {
    const ref = d.referencia_id ? vivos.find((x) => x.id === d.referencia_id) : null;
    const sub = d.tipo === 61 ? `Corrige ${ref ? esc(nombreDocFrase(ref)) : 'un documento'}${d.motivo ? ` · ${esc(d.motivo)}` : ''}`
      : `Neto ${clp(d.neto)} · IVA ${clp(d.iva)}${d.receptor?.razon_social ? ` · ${esc(d.receptor.razon_social)}` : ''}`;
    const quitar = datos.esAdmin() && d.origen === 'externo' && !vivos.some((x) => x.referencia_id === d.id);
    return `<div class="fila doc-fila"><div class="fila-txt">
        <p class="fila-t">${icono('nota', 'ico-s')} ${esc(nombreDoc(d))}</p>
        <p class="fila-s">${fecha(d.fecha_emision)} · ${d.origen === 'externo' ? 'Emitida en el SII' : 'Emitida por la app'}</p>
        <p class="fila-s">${sub}</p>
        ${quitar ? `<details class="doc-quitar"><summary>Quitar este registro</summary>
          <form class="form" data-quitar="${esc(d.id)}">
            <p class="ayuda">Solo si se registró por error (por ejemplo, un número equivocado). No anula nada en el SII.</p>
            <label class="campo"><span>Motivo</span><input name="motivo" maxlength="120" required placeholder="Ej.: el número era de otra nota"></label>
            <button type="submit" class="btn peligro sin-margen">Quitar registro</button></form></details>` : ''}
      </div><span class="monto">${d.tipo === 61 ? '-' : ''}${clp(d.total)}</span></div>`;
  };
  const falta = !anulada && !vig && !p.porSubir;
  return `<h2 class="sec-t">Boleta o factura</h2>
    ${falta ? `<div class="nota-bajo-lista doc-falta">
      <p class="fila-t">${icono('alerta', 'ico-s')} Esta venta todavía no tiene boleta ni factura</p>
      <p class="fila-s">Emítela en el SII y registra aquí su número. Toda venta debe llevar boleta o factura.</p></div>` : ''}
    ${vivos.length ? `<div class="lista">${vivos.map(fila).join('')}</div>` : ''}
    ${puede && !p.porSubir ? `<div class="pad nota-documento">
      ${falta ? `<a class="btn sec" id="registrar-doc" href="#/pedidos/${esc(p.id)}/documento">${icono('nota')} Registrar boleta o factura</a>` : ''}
      ${vig ? `<a class="btn link izq" id="registrar-nc" href="#/pedidos/${esc(p.id)}/documento?nc=${esc(vig.id)}">${icono('editar', 'ico-s')} Registrar nota de crédito</a>
        <p class="ayuda">Si hay que corregir o anular esta venta: emite la nota de crédito en el SII y regístrala aquí.</p>` : ''}
    </div>` : ''}`;
}

// Acciones del bloque (quitar un registro equivocado). alCambiar redibuja la nota.
export function activarDocumentos(v, alCambiar) {
  v.querySelectorAll('form[data-quitar]').forEach((f) => f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const motivo = f.motivo.value.trim();
    if (!motivo) { aviso('Escribe por qué se quita el registro.', 'error'); return; }
    const b = f.querySelector('[type="submit"]'); b.disabled = true;
    try { await datos.quitarDocumento(f.dataset.quitar, motivo); aviso('Registro quitado'); alCambiar(); }
    catch (err) { b.disabled = false; aviso(err.message, 'error'); }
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
