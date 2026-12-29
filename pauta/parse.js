// Convierte texto pegado (cualquier formato razonable) en [{ id, title, url, domain, original, sinTitulo? }].
// Soporta: "Título https://..." en una línea, título en la línea anterior al link,
// título en la línea siguiente (si la lista empieza con un link) y markdown [Título](url).
// Un título puede ocupar varias líneas seguidas: se unen. Una línea en blanco, o una que parte con
// numeración ("2. ..."), empieza un título nuevo.
// `original` son las líneas tal como se pegaron (título y link), para comparar con lo que salió.

const URL_RE = /https?:\/\/[^\s<>"')\]]+/gi;
const MD_LINK_RE = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;

// Numeración de la lista: "4.", "4)", "4-", "4 -", "18•". No toca cifras del título: "5.4 grados", "3-1", "3 - 1", "2025 - ...".
const NUM_RE = /^\s*\d{1,3}(?:[.)-](?!\d)|\s+[-–—](?=\s+[^\s\d])|\s*[•·▪►→])\s*/;
const VINETA_RE = /^\s*[-*•▪►→#]\s*/;

function cleanTitle(s) {
  let t = s;
  // Dos pasadas: hay listas con doble marca ("16. 18• Título", "• 5. Título").
  for (let i = 0; i < 2; i++) t = t.replace(NUM_RE.test(t) ? NUM_RE : VINETA_RE, "");
  return t
    .replace(/\s*[-–—|:>]+\s*$/, "") // separadores colgando al final
    .replace(/^\s*[-–—|:>]+\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function domainOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function parseLinks(text) {
  const lines = text.split(/\r?\n/).map((raw) => ({ raw, line: raw.replace(MD_LINK_RE, "$1 $2").trim() }));
  const sinLinks = (l) => l.replace(URL_RE, " ").trim();

  // Si la lista parte con un link "pelado", asumimos formato link -> título.
  const primera = lines.find((l) => l.line)?.line ?? "";
  const titleAfter = /https?:\/\//i.test(primera) && cleanTitle(sinLinks(primera)) === "";

  const items = [];
  let pending = []; // líneas del título vistas antes de su link
  let waiting = null; // link que recibe su título en las líneas siguientes
  let blanco = false; // ¿hubo una línea en blanco justo antes?

  for (const l of lines) {
    if (!l.line) {
      blanco = true;
      if (waiting?.partes.length) waiting = null; // su título ya terminó
      continue;
    }
    const urls = l.line.match(URL_RE) || [];
    const rest = sinLinks(l.line);

    if (urls.length === 0) {
      if (titleAfter && waiting) waiting.partes.push(l);
      else if (blanco || NUM_RE.test(l.line)) pending = [l];
      else pending.push(l);
      blanco = false;
      continue;
    }

    // Texto en la misma línea del link: es el final del título que venía de las líneas anteriores,
    // salvo que esté separado por un blanco o parta con su propia numeración.
    const conTexto = cleanTitle(rest) !== "";
    if (titleAfter || (conTexto && (blanco || NUM_RE.test(rest)))) pending = [];
    const previas = pending;
    urls.forEach((rawUrl, i) => {
      const url = rawUrl.replace(/[.,;]+$/, "");
      const propias = i === 0 ? previas : [];
      const partes = i === 0 && conTexto ? [...propias, { ...l, line: rest }] : [...propias];
      const item = { id: items.length + 1, url, domain: domainOf(url), partes, antes: propias, link: l };
      items.push(item);
      waiting = item;
    });
    pending = [];
    blanco = false;
  }

  return items.map(({ id, url, domain, partes, antes, link }) => {
    // Un número solo en su línea ("4") también es numeración.
    const title = cleanTitle(partes.map((p) => p.line).filter((t, i) => i > 0 || !/^\d{1,3}$/.test(t)).join(" "));
    const despues = partes.filter((p) => !antes.includes(p) && p.raw !== link.raw);
    const original = [...antes, link, ...despues].map((p) => p.raw).join("\n");
    // Sin título: se muestra el link tal cual (dominio + ruta) y queda marcado para avisar.
    if (!title) return { id, title: `${domain}${new URL(url).pathname}`.slice(0, 120), url, domain, original, sinTitulo: true };
    return { id, title, url, domain, original };
  });
}
