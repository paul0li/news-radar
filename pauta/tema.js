// Temas de la pauta: la IA le pone una etiqueta de tema a cada link y aquí se garantiza que los
// links del mismo tema queden juntos, aunque la IA los haya intercalado.

export const SIN_TITULO = "Sin título";

export const limpiarTema = (t) => String(t ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
const claveTema = (t) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// Deja juntos los links del mismo tema: cada bloque va donde apareció su primer link, y dentro del
// bloque se respeta el orden de la IA. Así, aunque la IA intercale, la pauta queda por temas.
export function agruparPorTema(items) {
  const bloques = new Map();
  for (const it of items) {
    const k = it.tema ? claveTema(it.tema) : `\0${it.id}`;
    if (!bloques.has(k)) bloques.set(k, []);
    bloques.get(k).push(it);
  }
  return [...bloques.values()].flat();
}
