'use strict';

var test = require('node:test');
var assert = require('node:assert');
var A = require('../scripts/atualizar-fornecedor.js');

function sup(price, compare, available) {
  return { variants: [{ price: price, compare_at_price: compare, available: available !== false }] };
}

test('fornecedor: custo usa o preço cheio, não o da promoção', function () {
  assert.equal(A.custoCheio({ price: '6.99', compare_at_price: '7.99' }), 7.99);
  assert.equal(A.custoCheio({ price: '6.99', compare_at_price: null }), 6.99);
});

test('fornecedor: preço novo, preço manual mantido, esgotado e volta', function () {
  var products = [
    { id: 'a', price: 1790 },              // automático: vai subir
    { id: 'b', price: 3000 },              // alterado à mão no painel
    { id: 'c', price: 1990 },              // esgota
    { id: 'd', price: 1990, restock: 0 }   // tinha esgotado pelo script, voltou
  ];
  var mapa = { multiplicador: 2.5, produtos: {
    a: { handle: 'ha', precoAuto: 1790 },
    b: { handle: 'hb', precoAuto: 2490 },
    c: { handle: 'hc', precoAuto: 1990 },
    d: { handle: 'hd', precoAuto: 1990, esgotadoAuto: true }
  } };
  var res = A.atualizar(products, { ha: sup('6.99', '7.99'), hb: sup('9.99'), hc: sup('7.59', null, false), hd: sup('7.59') }, mapa);

  assert.equal(products[0].price, 2090, '7,99 × 2,5 = 19,98 → 20,90');
  assert.equal(products[1].price, 3000, 'preço manual não muda');
  assert.deepEqual(res.rel.manual, ['b']);
  assert.equal(products[2].restock, 0);
  assert.equal('restock' in products[3], false);
  assert.deepEqual(res.custos.a, { custo: 7.99, promo: 6.99 });
});
