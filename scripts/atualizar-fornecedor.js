#!/usr/bin/env node
/*
 * Atualiza preço e disponibilidade dos produtos a partir do fornecedor
 * (catálogo público da loja dele: /products.json).
 *
 * - Custo = preço CHEIO do fornecedor (sem a promoção dele), para a margem
 *   não sumir quando a promoção acabar. A promoção aparece no planejamento
 *   como oportunidade de compra.
 * - Preço de venda = custo × multiplicador, terminando em ,90.
 * - Preço alterado à mão no painel não é sobrescrito (só é listado no relatório).
 * - Esgotado no fornecedor → `restock: 0` (o site mostra Esgotado); voltou → libera.
 *
 * Dados privados (custo, ligação com o fornecedor) ficam em planejamento/,
 * que não vai para o site público.
 *
 * Uso: node scripts/atualizar-fornecedor.js
 */
'use strict';

var fs = require('fs');
var path = require('path');
var F = require('../admin/formato.js');

var ROOT = path.resolve(__dirname, '..');
var PRODUCTS_FILE = path.join(ROOT, 'assets', 'js', 'products.js');
var MAPA_FILE = path.join(ROOT, 'planejamento', 'fornecedor.json');
var DADOS_FILE = path.join(ROOT, 'planejamento', 'dados.js');

function round90(v) { return Math.max(0.9, Math.ceil(v - 0.9) + 0.9); }

function custoCheio(variant) {
  return Math.max(Number(variant.price) || 0, Number(variant.compare_at_price) || 0);
}

/* Aplica os dados do fornecedor no catálogo (altera `products` e `mapa`). */
function atualizar(products, fornecedor, mapa) {
  var rel = { mudou: [], manual: [], sumiu: [], esgotou: [], voltou: [] };
  var custos = {};
  products.forEach(function (p) {
    var m = mapa.produtos[p.id];
    if (!m) return;
    var s = fornecedor[m.handle];
    if (!s) { rel.sumiu.push(p.id); return; }
    var v = s.variants[0];
    var custo = custoCheio(v);
    var promo = Number(v.price);
    custos[p.id] = { custo: custo, promo: promo < custo ? promo : null };

    var novo = Math.round(round90(custo * mapa.multiplicador) * 100);
    if (m.precoAuto != null && p.price !== m.precoAuto) {
      rel.manual.push(p.id);
    } else {
      if (p.price !== novo) rel.mudou.push(p.id + ': ' + (p.price / 100).toFixed(2) + ' → ' + (novo / 100).toFixed(2));
      p.price = novo;
      m.precoAuto = novo;
    }

    var disponivel = s.variants.some(function (x) { return x.available; });
    if (!disponivel && p.restock !== 0) { p.restock = 0; m.esgotadoAuto = true; rel.esgotou.push(p.id); }
    if (disponivel && m.esgotadoAuto) { delete p.restock; delete m.esgotadoAuto; rel.voltou.push(p.id); }
  });
  return { rel: rel, custos: custos };
}

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

async function baixarFornecedor(site) {
  var out = {};
  for (var page = 1; page < 50; page++) {
    var url = site + '/products.json?limit=250&page=' + page;
    var r;
    for (var t = 0; t < 4; t++) {
      r = await fetch(url, { headers: { 'User-Agent': 'AkyllaShop-atualizador/1.0' } });
      if (r.status !== 429) break;
      await sleep((Number(r.headers.get('retry-after')) || 60) * 1000); // o fornecedor limita acessos seguidos
    }
    if (!r.ok) throw new Error('fornecedor respondeu ' + r.status + ' em ' + url);
    var lista = (await r.json()).products || [];
    if (!lista.length) break;
    lista.forEach(function (p) { out[p.handle] = p; });
    await sleep(3000);
  }
  return out;
}

async function main() {
  var mapa = JSON.parse(fs.readFileSync(MAPA_FILE, 'utf8'));
  var catalog = F.parseProducts(fs.readFileSync(PRODUCTS_FILE, 'utf8'));
  var fornecedor = await baixarFornecedor(mapa.fornecedor);
  var res = atualizar(catalog.products, fornecedor, mapa);
  var ligados = Object.keys(mapa.produtos).length;

  // segurança: se muitos produtos "sumiram", o site do fornecedor mudou — não grava nada
  if (res.rel.sumiu.length > ligados * 0.2) {
    throw new Error(res.rel.sumiu.length + ' de ' + ligados + ' produtos não foram achados no fornecedor. Nada foi alterado.');
  }

  fs.writeFileSync(PRODUCTS_FILE, F.serializeProducts(catalog.categories, catalog.products));
  fs.writeFileSync(MAPA_FILE, JSON.stringify(mapa, null, 2) + '\n');
  fs.writeFileSync(DADOS_FILE, 'window.DADOS = ' + JSON.stringify({ atualizado: new Date().toISOString(), custos: res.custos }) + ';\n');

  var r = res.rel;
  console.log(new Date().toLocaleString('pt-BR') + ' — ' + Object.keys(fornecedor).length + ' produtos lidos no fornecedor');
  console.log('Preços alterados: ' + r.mudou.length + (r.mudou.length ? '\n  ' + r.mudou.join('\n  ') : ''));
  if (r.manual.length) console.log('Preço manual mantido (não alterado): ' + r.manual.join(', '));
  if (r.esgotou.length) console.log('Esgotaram no fornecedor: ' + r.esgotou.join(', '));
  if (r.voltou.length) console.log('Voltaram ao estoque: ' + r.voltou.join(', '));
  if (r.sumiu.length) console.log('Não achados no fornecedor: ' + r.sumiu.join(', '));
}

if (require.main === module) {
  main().catch(function (e) { console.error('ERRO: ' + e.message); process.exit(1); });
}

module.exports = { atualizar: atualizar, custoCheio: custoCheio, round90: round90 };
