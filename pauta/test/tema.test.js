import { test } from "node:test";
import assert from "node:assert/strict";
import { agruparPorTema, limpiarTema } from "../tema.js";

const ids = (items) => items.map((it) => it.id);

test("junta los links del mismo tema donde aparece el primero, respetando el orden de la IA", () => {
  const items = [
    { id: 1, tema: "Política" },
    { id: 2, tema: "Virales" },
    { id: 3, tema: "Política" },
    { id: 4, tema: "Policial" },
    { id: 5, tema: "Virales" },
    { id: 6, tema: "Policial" },
  ];
  assert.deepEqual(ids(agruparPorTema(items)), [1, 3, 2, 5, 4, 6]);
});

test("el mismo tema con otra tilde o mayúscula cuenta como uno; sin tema queda en su lugar", () => {
  const items = [
    { id: 1, tema: "Economía" },
    { id: 2, tema: "" },
    { id: 3, tema: "economia" },
    { id: 4, tema: "" },
  ];
  assert.deepEqual(ids(agruparPorTema(items)), [1, 3, 2, 4]);
});

test("limpia la etiqueta del tema", () => {
  assert.equal(limpiarTema("  Ciencia   y tecnología "), "Ciencia y tecnología");
  assert.equal(limpiarTema(undefined), "");
});
