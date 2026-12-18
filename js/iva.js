// IVA de las boletas y facturas (migración 0065). Los precios de COVECA ya incluyen IVA: el total es el dato principal
// y de él salen neto e IVA. La misma regla vive en la base (desglose_iva): cambiar las dos juntas.
// Redondeo: neto = total ÷ 1,19 redondeado al peso; IVA = total − neto (así neto + IVA siempre da el total).
export const TASA_IVA = 0.19;

export function desgloseIva(total) {
  const t = Math.round(Number(total) || 0);
  const neto = Math.round(t / (1 + TASA_IVA));
  return { neto, iva: t - neto, total: t };
}

// Tipos de documento del SII que usa la app
export const TIPOS_DOC = {
  39: { nombre: 'Boleta', corto: 'Boleta' },
  33: { nombre: 'Factura', corto: 'Factura' },
  61: { nombre: 'Nota de crédito', corto: 'N. crédito' },
};
export const nombreDoc = (d) => `${TIPOS_DOC[d.tipo]?.nombre || 'Documento'}${d.folio ? ` N° ${d.folio}` : ''}${d.ambiente === 'pruebas' ? ' (prueba)' : ''}`;
// En medio de una frase: "la boleta N° 101"
export const nombreDocFrase = (d) => `${(TIPOS_DOC[d.tipo]?.nombre || 'documento').toLowerCase()}${d.folio ? ` N° ${d.folio}` : ''}`;

// Lo que queda vigente de una boleta o factura (su total menos las notas de crédito registradas que la corrigen).
// (las rechazadas no cuentan; misma regla que documento_saldo en la base).
export function saldoDoc(doc, docs) {
  return doc.total - docs.filter((n) => n.referencia_id === doc.id && !n.quitado_en && n.estado !== 'rechazado').reduce((s, n) => s + n.total, 0);
}
// Cuenta como documento de la venta: no quitado, no rechazado y del ambiente real (documento_cuenta, 0067).
export const docCuenta = (d) => !d.quitado_en && d.estado !== 'rechazado' && (d.ambiente || 'produccion') === 'produccion';
// Boleta o factura vigente de una nota (la que cuenta y tiene saldo; también una que se está emitiendo), o null.
export const docVigente = (docs) => docs.find((d) => (d.tipo === 33 || d.tipo === 39) && docCuenta(d) && saldoDoc(d, docs) > 0) || null;

// Estado de un documento que emite la app (0067), en palabras para la pantalla.
export function estadoDoc(d) {
  if (d.origen !== 'app') return { txt: 'Emitida en el SII', tipo: 'ok' };
  if (d.estado === 'por_emitir') return d.error ? { txt: 'No se pudo emitir', tipo: 'error' } : { txt: 'Por emitir', tipo: 'espera' };
  if (d.estado === 'enviando') return { txt: 'Emitiendo…', tipo: 'espera' };
  if (d.estado === 'emitido') return { txt: 'Emitida · esperando al SII', tipo: 'ok' };
  if (d.estado === 'aceptado') return { txt: 'Aceptada por el SII', tipo: 'ok' };
  return { txt: 'Rechazada', tipo: 'error' };
}

// RUT chileno con dígito verificador correcto (misma regla que rut_valido en la base).
export function rutValido(s) {
  const r = String(s || '').toUpperCase().replace(/[^0-9K]/g, '').replace(/K(?=.)/g, '');
  if (r.length < 2) return false;
  const cuerpo = r.slice(0, -1), dv = r.slice(-1);
  let suma = 0, m = 2;
  for (let i = cuerpo.length - 1; i >= 0; i--) { suma += Number(cuerpo[i]) * m; m = m === 7 ? 2 : m + 1; }
  const esperado = 11 - (suma % 11);
  return dv === (esperado === 11 ? '0' : esperado === 10 ? 'K' : String(esperado));
}

// Ficha tributaria para facturar: qué falta (vacío = lista). Mismas exigencias que el servidor.
export function faltaParaFactura(c) {
  const f = [];
  if (!c?.rut || !rutValido(c.rut)) f.push('RUT válido');
  if (!c?.razon_social?.trim()) f.push('razón social');
  if (!c?.giro?.trim()) f.push('giro');
  if (!c?.direccion?.trim()) f.push('dirección');
  if (!c?.comuna?.trim()) f.push('comuna');
  return f;
}

// Documentos que la app puede emitir por el proveedor (configuracion.facturacion.tipos, migración 0068). Sin la
// lista, los tres (misma regla que el disparador documento_tipo_habilitado: cambiar juntas).
export const tiposEmision = (fact) => (Array.isArray(fact?.tipos) ? fact.tipos.map(Number) : [33, 39, 61]);
