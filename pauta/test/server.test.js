import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import { articulo, laCuarta, portadaLaCuarta, rutaLaCuarta } from "./horoscopo-fixture.js";

// Levanta el server de verdad con el Claude falso (test/fake-claude.js) y un DATA_DIR temporal.
// El horóscopo sale de un servidor local: la portada y el artículo de hoy de La Cuarta en /lacuarta/…,
// y el de Yolanda Sultana en /yolanda/ (respaldo).
let dir, server, base, sitio;
const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(new Date());
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "pauta-server-test-"));
  sitio = http.createServer((req, res) => {
    if (req.url === "/lacuarta/") return res.end(portadaLaCuarta([hoy]));
    if (req.url === rutaLaCuarta(hoy)) return res.end(laCuarta(hoy));
    if (req.url === "/yolanda/") return res.end(articulo(hoy));
    res.statusCode = 404;
    res.end();
  }).listen(0, "127.0.0.1");
  await new Promise((r) => sitio.once("listening", r));
  server = spawn(process.execPath, ["server.js"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: { ...process.env, PORT: "0", HOST: "127.0.0.1", DATA_DIR: dir, APP_PASSWORD: "", OPENAI_API_KEY: "", CLAUDE_BIN: "./test/fake-claude.js", FAKE_DELAY_MS: "0", HOROSCOPO_LACUARTA_URL: `http://127.0.0.1:${sitio.address().port}/lacuarta/`, HOROSCOPO_URL: `http://127.0.0.1:${sitio.address().port}/yolanda/` },
    stdio: ["ignore", "pipe", "inherit"],
  });
  base = await new Promise((resolve, reject) => {
    let out = "";
    server.stdout.on("data", (d) => {
      out += d;
      const m = out.match(/http:\/\/([\d.]+:\d+)/);
      if (m) resolve(`http://${m[1]}`);
    });
    server.on("exit", (code) => reject(new Error(`el server terminó con código ${code}`)));
  });
});
after(async () => {
  server?.kill();
  sitio?.close();
  await rm(dir, { recursive: true, force: true });
});

async function api(path, body, method = body ? "POST" : "GET") {
  const r = await fetch(base + path, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, data: await r.json() };
}

async function armarPauta() {
  const texto = "Perro roba pollo https://a.cl/1\nSube la tasa https://b.cl/2\nGato abre refri https://c.cl/3";
  const { status, data } = await api("/api/ordenar", { texto });
  assert.equal(status, 200);
  return data.pauta;
}

test("los links sin título van al final, en su bloque, con el link tal cual", async () => {
  const texto = "Perro roba pollo https://a.cl/1\nhttps://b.cl/noticia/2\nSube la tasa https://c.cl/3\nhttps://d.cl/x";
  const { status, data } = await api("/api/ordenar", { texto });
  assert.equal(status, 200);
  const items = data.pauta.items;
  assert.deepEqual(items.slice(-2).map((it) => [it.titulo, it.tema, it.sinTitulo]), [
    ["b.cl/noticia/2", "Sin título", true],
    ["d.cl/x", "Sin título", true],
  ]);
  assert.ok(items.slice(0, 2).every((it) => !it.sinTitulo && it.tema !== "Sin título"));
  const { data: guardada } = await api(`/api/pautas/${data.pauta.id}`);
  assert.equal(guardada.pauta.items.filter((it) => it.sinTitulo).length, 2);
});

test("guarda el texto pegado tal cual y las líneas de cada link", async () => {
  const texto = "4 - Vecinos  reclaman\r\nTres detenidas.\r\nhttps://a.cl/1\r\n\r\n nota suelta \r\n";
  const { data } = await api("/api/ordenar", { texto });
  const { data: { pauta } } = await api(`/api/pautas/${data.pauta.id}`);
  assert.equal(pauta.texto, texto);
  assert.equal(pauta.items[0].title, "Vecinos reclaman Tres detenidas.");
  assert.equal(pauta.items[0].original, "4 - Vecinos  reclaman\nTres detenidas.\nhttps://a.cl/1");
  const { data: u } = await api(`/api/pautas/${pauta.id}/ultimo`, { titular: " temblor  fuerte", url: "https://b.cl/2" });
  assert.equal(u.item.original, " temblor  fuerte\nhttps://b.cl/2");
  assert.equal(u.pauta.texto, texto);
});

test("último minuto: la IA redacta el titular y la noticia queda primera", async () => {
  const p = await armarPauta();
  const { status, data } = await api(`/api/pautas/${p.id}/ultimo`, { titular: "  temblor   fuerte zona central ", url: "https://www.emol.com/x" });
  assert.equal(status, 200);
  assert.equal(data.item.id, 4);
  assert.equal(data.item.title, "temblor fuerte zona central"); // lo que escribió la persona
  assert.equal(data.item.titulo, "temblor fuerte zona central"); // la IA reescribió todo: se deshace
  assert.ok(["gracioso", "serio", "neutro"].includes(data.item.tono));
  assert.equal(data.item.domain, "emol.com");
  assert.equal(data.item.ultimo, true);

  const { data: { pauta } } = await api(`/api/pautas/${p.id}`);
  assert.deepEqual(pauta.items.map((it) => it.id), [4, ...p.items.map((it) => it.id)]);
  assert.equal(pauta.items[0].titulo, "temblor fuerte zona central");

  // Se puede mover a mano con el reordenamiento de siempre.
  const order = [...pauta.items.slice(1).map((it) => it.id), 4];
  const moved = await api(`/api/pautas/${p.id}`, { order }, "PUT");
  assert.equal(moved.status, 200);
  assert.deepEqual(moved.data.pauta.items.map((it) => it.id), order);

  // El banner de OBS la muestra (pauta más reciente).
  const { data: ticker } = await api("/api/ticker");
  assert.equal(ticker.id, p.id);
  assert.ok(ticker.titulares.some((t) => t.texto === "temblor fuerte zona central"));
  assert.equal(ticker.actual, null);

  // La última noticia abierta pasa a ser la actual del banner.
  assert.equal((await api(`/api/pautas/${p.id}`, { actual: 4 }, "PUT")).status, 200);
  assert.equal((await api("/api/ticker")).data.actual.texto, "temblor fuerte zona central");
  assert.equal((await api(`/api/pautas/${p.id}`, { actual: 99 }, "PUT")).status, 400);
  // Si se borra, el banner deja de mostrarla.
  await api(`/api/pautas/${p.id}/items/4`, null, "DELETE");
  assert.equal((await api("/api/ticker")).data.actual, null);
});

test("último minuto sin link", async () => {
  const p = await armarPauta();
  const { status, data } = await api(`/api/pautas/${p.id}/ultimo`, { titular: "renuncia ministro" });
  assert.equal(status, 200);
  assert.equal(data.pauta.items[0].id, data.item.id);
  assert.equal(data.item.url, "");
  assert.equal(data.item.domain, "");
});

test("último minuto: errores", async () => {
  const p = await armarPauta();
  for (const body of [{}, { titular: "   " }, { titular: "x".repeat(301) }, { titular: "ok", url: "javascript:alert(1)" }]) {
    const { status } = await api(`/api/pautas/${p.id}/ultimo`, body);
    assert.equal(status, 400, JSON.stringify(body));
  }
  assert.equal((await api("/api/pautas/20000101-000000-abcd/ultimo", { titular: "x" })).status, 404);
  assert.equal((await api("/api/pautas/nope/ultimo", { titular: "x" })).status, 400);
  const { data } = await api(`/api/pautas/${p.id}`);
  assert.equal(data.pauta.items.length, 3); // nada se agregó
});

test("borrar una noticia de la pauta", async () => {
  const p = await armarPauta();
  const [primera, ...resto] = p.items;
  const { status, data } = await api(`/api/pautas/${p.id}/items/${primera.id}`, null, "DELETE");
  assert.equal(status, 200);
  assert.deepEqual(data.pauta.items.map((it) => it.id), resto.map((it) => it.id));
  const { data: guardada } = await api(`/api/pautas/${p.id}`);
  assert.deepEqual(guardada.pauta.items.map((it) => it.id), resto.map((it) => it.id));

  assert.equal((await api(`/api/pautas/${p.id}/items/${primera.id}`, null, "DELETE")).status, 404);
  assert.equal((await api(`/api/pautas/20000101-000000-abcd/items/1`, null, "DELETE")).status, 404);
  assert.equal((await api(`/api/pautas/nope/items/1`, null, "DELETE")).status, 400);
});

test("editar el titular de una noticia", async () => {
  const p = await armarPauta();
  const it = p.items[0];
  const { status, data } = await api(`/api/pautas/${p.id}/items/${it.id}`, { titulo: "Titular a mano" }, "PATCH");
  assert.equal(status, 200);
  assert.equal(data.item.titulo, "Titular a mano");
  assert.equal(data.item.title, it.title); // el original no se toca
  const { data: guardada } = await api(`/api/pautas/${p.id}`);
  assert.equal(guardada.pauta.items[0].titulo, "Titular a mano");

  assert.equal((await api(`/api/pautas/${p.id}/items/99`, { titulo: "x" }, "PATCH")).status, 404);
  assert.equal((await api(`/api/pautas/${p.id}/items/${it.id}`, { titulo: 5 }, "PATCH")).status, 400);
  assert.equal((await api(`/api/pautas/nope/items/1`, { titulo: "x" }, "PATCH")).status, 400);
});

test("galletitas y horóscopo del día", async () => {
  assert.equal((await api("/api/extras", {})).status, 400); // sin tema
  assert.equal((await api("/api/extras", { tema: "x".repeat(4001) })).status, 400);
  assert.equal((await api("/api/extras/galletita", { donacion: "d1" })).status, 409); // aún no hay

  const { status, data } = await api("/api/extras", { tema: "  Hágame 15 frases sobre el frío " });
  assert.equal(status, 200);
  assert.equal(data.fecha, hoy);
  assert.equal(data.tema, "Hágame 15 frases sobre el frío"); // el pedido, tal cual
  assert.equal(data.origen, "generadas");
  assert.equal(data.galletitas.length, 15);
  assert.equal(data.galletitas[0].texto, "(fake) Galletita 1: Hágame 15 frases sobre el frío");
  assert.equal(data.horoscopo.fecha, hoy);
  assert.equal(data.horoscopo.fuente, "La Cuarta");
  assert.equal(data.horoscopo.signos.length, 12);
  assert.equal(data.errorHoroscopo, null);

  const g = await api("/api/extras/galletita", { donacion: "d1", usuario: "@ana" });
  assert.equal(g.status, 200);
  assert.equal(g.data.nueva, true);
  assert.equal(g.data.sinUsar, 14);
  assert.equal((await api("/api/extras/galletita", { donacion: "d1" })).data.galleta.id, g.data.galleta.id);

  const { data: leidas } = await api("/api/extras");
  assert.deepEqual(leidas.galletitas.find((x) => x.id === g.data.galleta.id).usos.map((u) => u.usuario), ["@ana"]);
  assert.equal((await api("/api/extras/horoscopo", {})).data.horoscopo.signos[0].signo, "aries");

  // Editarla cambia lo que recibe la misma donación.
  const ed = await api(`/api/extras/galletitas/${g.data.galleta.id}`, { texto: "Editada a mano" }, "PATCH");
  assert.equal(ed.status, 200);
  assert.equal((await api("/api/extras/galletita", { donacion: "d1" })).data.galleta.texto, "Editada a mano");
  assert.equal((await api("/api/extras/galletitas/99", { texto: "x" }, "PATCH")).status, 404);

  // Pegadas desde otra IA: reemplazan a las del día, con lo que haya (no tienen que ser 15).
  const pegadas = await api("/api/extras/pegar", { texto: "Aquí tienes:\n1. Primera galletita pegada\n2. Segunda galletita pegada" });
  assert.equal(pegadas.status, 200);
  assert.deepEqual(pegadas.data.galletitas.map((x) => x.texto), ["Primera galletita pegada", "Segunda galletita pegada"]);
  assert.equal(pegadas.data.origen, "pegadas");
  assert.equal(pegadas.data.tema, "");
  assert.equal((await api("/api/extras/galletita", { donacion: "d9" })).status, 200);
  assert.equal((await api("/api/extras/pegar", { texto: "   " })).status, 400);
});
