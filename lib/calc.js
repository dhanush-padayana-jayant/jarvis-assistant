'use strict';
// Safe arithmetic evaluator (no eval). Supports + - * / % ^ ( ), constants, and a few functions.
const FUNCS = {
  sqrt: Math.sqrt, abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil,
  sin: Math.sin, cos: Math.cos, tan: Math.tan, ln: Math.log, log: Math.log10, exp: Math.exp,
};
const CONSTS = { pi: Math.PI, e: Math.E };

function tokenize(src) {
  const out = [];
  const re = /\s*(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+|[a-z]+|[-+*/%^()])/giy;
  let m; let last = 0;
  src = src.replace(/×/g, '*').replace(/÷/g, '/').replace(/,/g, '');
  while (last < src.length && (m = re.exec(src))) { out.push(m[1]); last = re.lastIndex; }
  if (src.slice(last).trim() !== '') throw new Error('unexpected character');
  return out;
}

function calculate(expr) {
  if (typeof expr !== 'string' || expr.length > 200) throw new Error('expression too long');
  let s = expr.toLowerCase().replace(/(\d+(?:\.\d+)?)\s*%\s*of\s*(\d+(?:\.\d+)?)/g, '($1/100*$2)');
  const t = tokenize(s);
  let i = 0;
  const peek = () => t[i];
  const next = () => t[i++];
  function primary() {
    const x = next();
    if (x === undefined) throw new Error('unexpected end');
    if (x === '(') { const v = add(); if (next() !== ')') throw new Error('missing )'); return v; }
    if (x === '-') return -power();
    if (x === '+') return power();
    if (/^[\d.]/.test(x)) return parseFloat(x);
    if (x in CONSTS) return CONSTS[x];
    if (x in FUNCS) { if (next() !== '(') throw new Error('missing ('); const v = add(); if (next() !== ')') throw new Error('missing )'); return FUNCS[x](v); }
    throw new Error('unknown word ' + x);
  }
  function power() { const b = primary(); if (peek() === '^') { next(); return Math.pow(b, power()); } return b; }
  function mul() {
    let v = power();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const o = next(); const r = power();
      v = o === '*' ? v * r : o === '/' ? v / r : v % r;
    }
    return v;
  }
  function add() {
    let v = mul();
    while (peek() === '+' || peek() === '-') { const o = next(); const r = mul(); v = o === '+' ? v + r : v - r; }
    return v;
  }
  const result = add();
  if (i < t.length) throw new Error('unexpected ' + t[i]);
  if (!Number.isFinite(result)) throw new Error('not a finite number');
  return Math.round(result * 1e10) / 1e10;
}
module.exports = { calculate };
