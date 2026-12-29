import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLinks } from "../parse.js";

test("título en la misma línea", () => {
  const r = parseLinks("1. Perro se roba un pollo - https://www.tiktok.com/@x/video/1\n2) Sube la tasa https://latercera.com/a.");
  assert.deepEqual(r.map((x) => [x.title, x.url, x.domain]), [
    ["Perro se roba un pollo", "https://www.tiktok.com/@x/video/1", "tiktok.com"],
    ["Sube la tasa", "https://latercera.com/a", "latercera.com"],
  ]);
});

test("título en la línea anterior", () => {
  const r = parseLinks("Gato toca piano\nhttps://youtu.be/abc\n\nCae el dólar\nhttps://df.cl/x");
  assert.deepEqual(r.map((x) => x.title), ["Gato toca piano", "Cae el dólar"]);
});

test("link primero y título después", () => {
  const r = parseLinks("https://x.com/a/status/1\nTuit viral\nhttps://emol.com/b\nTemblor en el norte");
  assert.deepEqual(r.map((x) => x.title), ["Tuit viral", "Temblor en el norte"]);
});

test("markdown y link sin título", () => {
  const r = parseLinks("[Meme del día](https://instagram.com/p/1)\nhttps://biobiochile.cl/noticia/123");
  assert.equal(r[0].title, "Meme del día");
  assert.equal(r[1].title, "biobiochile.cl/noticia/123");
  assert.deepEqual(r.map((x) => x.id), [1, 2]);
  assert.deepEqual(r.map((x) => x.sinTitulo), [undefined, true]);
});

test("título en varias líneas: se unen, sin perder la primera", () => {
  const r = parseLinks("Vecinos reclaman\nTres palomas detenidas.\nhttps://a.cl/1\nOtro título\nque sigue aquí https://a.cl/2");
  assert.deepEqual(r.map((x) => x.title), ["Vecinos reclaman Tres palomas detenidas.", "Otro título que sigue aquí"]);
  const d = parseLinks("https://a.cl/1\nUno\nsigue uno\nhttps://a.cl/2\n\nDos\nsigue dos");
  assert.deepEqual(d.map((x) => x.title), ["Uno sigue uno", "Dos sigue dos"]);
  assert.equal(parseLinks("ULTIMO MINUTO:\nse escapo\nhttps://a.cl/1")[0].title, "ULTIMO MINUTO: se escapo");
});

test("un blanco o una numeración empieza un título nuevo", () => {
  assert.equal(parseLinks("Links del lunes\n\nPerro\nhttps://a.cl/1")[0].title, "Perro");
  assert.equal(parseLinks("Links del lunes\n1. Perro\nhttps://a.cl/1")[0].title, "Perro");
  assert.equal(parseLinks("Links del lunes\n1. Perro https://a.cl/1")[0].title, "Perro");
  assert.equal(parseLinks("Perro\n\nhttps://a.cl/1")[0].title, "Perro");
  assert.equal(parseLinks("Gana Colo Colo\n3 - 1 en el clásico\nhttps://a.cl/1")[0].title, "Gana Colo Colo 3 - 1 en el clásico");
});

test("quita la numeración, pero no las cifras del título", () => {
  const t = (s) => parseLinks(`${s}\nhttps://a.cl/1`)[0].title;
  for (const n of ["4 - ", "4- ", "4-", "4. ", "4.", "4) ", "18•", "18• ", "• ", "16. 18• ", "• 5. ", "4\n"]) assert.equal(t(`${n}Perro`), "Perro", n);
  for (const s of ["5.4 grados en Arica", "3-1 gana Colo Colo", "3 - 1 gana Colo Colo", "1.500 personas marchan", "2025 - el resumen", "13 detenidos"]) assert.equal(t(s), s);
});

test("guarda las líneas originales de cada link, tal como se pegaron", () => {
  const r = parseLinks("4 -  Vecinos  reclaman\nTres detenidas.\nhttps://a.cl/1\n\n[Meme](https://b.cl/2)\nhttps://c.cl/3");
  assert.deepEqual(r.map((x) => x.original), ["4 -  Vecinos  reclaman\nTres detenidas.\nhttps://a.cl/1", "[Meme](https://b.cl/2)", "https://c.cl/3"]);
  assert.deepEqual(parseLinks("https://a.cl/1\nUno\ndos").map((x) => x.original), ["https://a.cl/1\nUno\ndos"]);
});
