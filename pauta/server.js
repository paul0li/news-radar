// Pauta editorial: ordena la pauta del día por temas (o por persona), de lo serio a lo gracioso.
import http from "node:http";
import { readFile } from "node:fs/promises";
import { timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { parseLinks, domainOf } from "./parse.js";
import {
  createPauta, getPauta, listPautas, updatePauta, deletePauta, addItem, editItem, removeItem,
  hoyChile, getExtras, crearExtras, sacarGalletita, editarGalletita, guardarHoroscopo, getHoroscopo, horoscopoPara,
} from "./store.js";
import { actualizarHoroscopos } from "./horoscopo.js";
import { tituloSeguro } from "./titulo.js";
import { limpiarTema, agruparPorTema, SIN_TITULO } from "./tema.js";

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
// Con OPENAI_API_KEY la pauta usa la API de OpenAI; si no, Claude Code (`claude -p`).
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";
const OPENAI_BASE_URL = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
const PROVEEDOR = OPENAI_API_KEY ? "openai" : "claude";
const MODEL = PROVEEDOR === "openai" ? process.env.OPENAI_MODEL || "gpt-6.1-terra" : process.env.MODEL || "opus";
const EFFORT = process.env.EFFORT || "low";
// Rutas relativas (ej. ./test/fake-claude.js) se resuelven desde donde se lanzó el server,
// porque claude corre con cwd temporal.
const CLAUDE_BIN = /[\\/]/.test(process.env.CLAUDE_BIN || "") ? resolve(process.env.CLAUDE_BIN) : process.env.CLAUDE_BIN || "claude";
const TIMEOUT_MS = 180_000;
const APP_PASSWORD = process.env.APP_PASSWORD || "";
const MAX_BODY = 200_000;

const SYSTEM = `Eres el editor de pauta de una transmisión en vivo donde se comentan links (noticias, redes sociales, videos).
Tu trabajo: ordenar los links por tema, para que la conversación fluya y no salte de una tragedia a un chiste y de vuelta.

Reglas:
- Clasifica cada link por tono: "gracioso" (humor, absurdo, viral liviano), "serio" (noticia dura, política, economía, tragedia) o "neutro" (curioso, interesante, ni chiste ni noticia dura).
- El tema se decide leyendo el título: el dominio no dice el tema (un mismo diario publica de todo).
- "tema": una etiqueta breve (1 a 3 palabras, en español, con mayúscula inicial) del tema del link, por ejemplo "Política", "Economía", "Policial", "Internacional", "Deportes", "Espectáculos", "Ciencia y tecnología", "Virales". Un tema también puede ser una persona: si 2 o más links son sobre la misma persona (o personaje, cuenta o grupo), su tema es su nombre (por ejemplo "Kast" o "Shakira"), aunque los links sean de áreas distintas. Usa exactamente la misma etiqueta para todos los links del mismo tema, y no hagas temas de un solo link si cabe en otro.
- Ordena por bloques de tema: todos los links de un mismo tema van juntos, uno tras otro. Dentro de cada bloque, los relacionados entre sí (la misma noticia o personaje) van pegados.
- No intercales tonos: lo serio va junto con lo serio y lo gracioso junto con lo gracioso. Parte con los bloques de actualidad dura (lo más importante del día primero), sigue con los temas más livianos y deja lo gracioso y viral para el final.
- No cuentes chistes sobre tragedias: si hay una muerte o desgracia, no pongas pegado a ella algo burlón del mismo tema.
- Solo puedes usar los ids entregados. Incluye cada id exactamente una vez.
- "titulo": el título que se lee en pantalla. Es el título original EXACTO; lo único que puedes hacer es corregir faltas de ortografía.
  - Corrige solo palabras mal escritas (letras equivocadas y tildes que faltan o sobran). Nada más.
  - No toques nada más: ni mayúsculas ni minúsculas (tampoco al inicio ni en nombres propios), ni puntuación, ni espacios, ni emojis.
  - Usa las mismas palabras, en el mismo orden: no agregues, quites, cambies ni reordenes palabras, no cambies abreviaciones ("q", "xq") ni expandas siglas.
  - Si el título no tiene faltas, devuélvelo idéntico.
  - Ejemplos:
    "perro roba pollo en noticiero en vivo" → "perro roba pollo en noticiero en vivo"
    "el gato q abrio el refri" → "el gato q abrió el refri"
    "bc sube tasa al 6%" → "bc sube tasa al 6%"
    "temblor en antofagasta deja 2 muertos" → "temblor en antofagasta deja 2 muertos"
    "ULTIMO MINUTO: kast anuncia gabinete" → "ULTIMO MINUTO: kast anuncia gabinete"
    "increible lo q paso en el metro..." → "increíble lo q pasó en el metro..."
    "ecuentro de lideres en santiago" → "encuentro de líderes en santiago"`;

const SCHEMA = {
  type: "object",
  properties: {
    orden: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "integer" },
          tono: { type: "string", enum: ["gracioso", "serio", "neutro"] },
          tema: { type: "string" },
          titulo: { type: "string" },
        },
        required: ["id", "tono", "tema", "titulo"],
        additionalProperties: false,
      },
    },
  },
  required: ["orden"],
  additionalProperties: false,
};

// Galletitas de la suerte: el pedido lo escribe quien conduce, con sus propias instrucciones.
// Estos prompts solo piden el formato (una frase por elemento), nunca el contenido.
const GALLETITAS_MAX = 50;
const PEDIDO_MAX = 4000;

const SYSTEM_GENERAR = `Redacta lo que te pidan, tal como lo pidan. Entrega cada frase como un elemento separado de "galletitas", sin numerarlas.`;

const SYSTEM_SEPARAR = `Te pegan un texto con frases tipo galleta de la suerte, probablemente copiado de otra IA.
Devuelve cada frase como un elemento de "galletitas", copiada tal cual: no cambies, corrijas, agregues ni quites palabras.
Quita solo la numeración, las viñetas, el formato (negritas, comillas que envuelven la frase) y lo que no es una frase (introducciones, títulos, cierres como "¿Quieres más?").`;

const SCHEMA_GALLETITAS = {
  type: "object",
  properties: { galletitas: { type: "array", items: { type: "string" } } },
  required: ["galletitas"],
  additionalProperties: false,
};

// Llama a la IA configurada: OpenAI (Responses API) si hay OPENAI_API_KEY, si no Claude Code.
function runIA(prompt, opciones) {
  return PROVEEDOR === "openai" ? runOpenAI(prompt, opciones) : runClaude(prompt, opciones);
}

// OpenAI Responses API con salida estructurada (json_schema estricto). `buscar` habilita web_search.
async function runOpenAI(prompt, { schema = SCHEMA, system = SYSTEM, buscar = false } = {}) {
  let r;
  try {
    r = await fetch(`${OPENAI_BASE_URL}/responses`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${OPENAI_API_KEY}` },
      body: JSON.stringify({
        model: MODEL,
        instructions: system,
        input: prompt,
        reasoning: { effort: EFFORT },
        ...(buscar ? { tools: [{ type: "web_search" }] } : {}),
        text: { format: { type: "json_schema", name: "respuesta", schema, strict: true } },
        store: false,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new Error(err.name === "TimeoutError" ? "OpenAI tardó demasiado en responder." : `No pude conectar con OpenAI: ${err.message}`);
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`OpenAI: ${data.error?.message || `error ${r.status}`}`.slice(0, 500));
  const partes = (data.output || []).filter((o) => o.type === "message").flatMap((o) => o.content || []);
  const negativa = partes.find((c) => c.type === "refusal");
  if (negativa) throw new Error(`OpenAI no quiso responder: ${negativa.refusal}`.slice(0, 500));
  if (data.status && data.status !== "completed") {
    throw new Error(`OpenAI no terminó la respuesta (${data.incomplete_details?.reason || data.status}).`);
  }
  const texto = partes.filter((c) => c.type === "output_text").map((c) => c.text).join("");
  try {
    return JSON.parse(texto);
  } catch {
    throw new Error("OpenAI devolvió una respuesta que no es JSON.");
  }
}

// Llama a Claude Code en modo headless (`claude -p`), usando la sesión/suscripción de la máquina.
// `buscar` le deja a Claude la búsqueda web (WebSearch) por si el pedido la necesita; si no, corre sin herramientas.
function runClaude(prompt, { schema = SCHEMA, system = SYSTEM, buscar = false } = {}) {
  const args = [
    "-p",
    "--output-format", "json",
    "--json-schema", JSON.stringify(schema),
    "--system-prompt", system,
    "--model", MODEL,
    "--effort", EFFORT,
    ...(buscar ? ["--tools", "WebSearch", "--allowedTools", "WebSearch"] : ["--tools", ""]),
    "--setting-sources", "",
    "--strict-mcp-config",
    "--no-session-persistence",
  ];
  return new Promise((resolve, reject) => {
    // cwd temporal para que no cargue CLAUDE.md ni configuración de ningún proyecto.
    const child = spawn(CLAUDE_BIN, args, { cwd: tmpdir(), stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill("SIGTERM"), TIMEOUT_MS);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) =>
      reject(new Error(e.code === "ENOENT" ? `No encontré el comando "${CLAUDE_BIN}". ¿Está instalado Claude Code?` : e.message)),
    );
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (signal) return reject(new Error("Claude tardó demasiado en responder."));
      let data;
      try {
        data = JSON.parse(out);
      } catch {
        return reject(new Error((err || out || `claude terminó con código ${code}`).trim().slice(0, 500)));
      }
      if (data.is_error || !data.structured_output) {
        return reject(new Error(String(data.result || data.subtype || "Error de Claude Code").slice(0, 500)));
      }
      resolve(data.structured_output);
    });
    child.stdin.end(prompt);
  });
}

// Los links sin título no van a la IA: no hay nada que leer para su tema. reconciliar() los deja
// al final, en el bloque "Sin título", con el link tal cual.
async function ordenar(items, criterio) {
  items = items.filter((it) => !it.sinTitulo);
  if (!items.length) return [];
  const lista = items.map((it) => `${it.id}. ${it.title} (${it.domain})`).join("\n");
  const extra = criterio ? `\n\nIndicación extra del editor para hoy: ${criterio}` : "";
  const { orden } = await runIA(`Links de hoy (id. título (dominio)):\n${lista}${extra}`);
  return orden;
}

// Último minuto: la IA corrige el titular con las mismas reglas que el resto de la pauta.
// El id 0 es provisorio; el store le asigna el definitivo al guardarla.
async function redactarUltimoMinuto(titular, url) {
  const item = { id: 0, title: titular, url, domain: url ? domainOf(url) : "" };
  const { orden } = await runIA(
    `Noticia de último minuto para sumar a una pauta ya armada. Va primera: corrige solo la ortografía de su título, con las mismas reglas (no toques mayúsculas, puntuación ni palabras) y clasifica su tono y su tema.\n` +
      `${item.id}. ${item.title} (${item.domain || "sin link"})`,
  );
  return reconciliar([item], orden)[0];
}

// Galletitas del día: `generar` le pasa el pedido de quien conduce tal cual; si no, la IA solo
// separa en frases un texto pegado (escrito en otra IA), sin cambiarlas.
async function galletitasDe(texto, { generar }) {
  const { galletitas } = await runIA(texto, {
    schema: SCHEMA_GALLETITAS,
    system: generar ? SYSTEM_GENERAR : SYSTEM_SEPARAR,
    buscar: generar,
  });
  const limpias = [...new Set((galletitas || []).map((g) => String(g).replace(/\s+/g, " ").trim()).filter(Boolean))];
  if (!limpias.length) throw Object.assign(new Error(generar ? "La IA no devolvió galletitas. Prueba de nuevo." : "No encontré galletitas en el texto pegado."), { status: 400 });
  if (limpias.length > GALLETITAS_MAX) throw Object.assign(new Error(`Son ${limpias.length} galletitas: el máximo es ${GALLETITAS_MAX}.`), { status: 400 });
  return limpias.map((g) => g.slice(0, 300));
}

// Trae el horóscopo (La Cuarta, o Yolanda Sultana de respaldo) y lo guarda con su fecha.
// Devuelve el error como texto, sin lanzarlo.
async function actualizarHoroscopo() {
  try {
    return await actualizarHoroscopos({ guardar: guardarHoroscopo, delDia: getHoroscopo });
  } catch (err) {
    console.warn("Horóscopo:", err.message);
    return err.message;
  }
}

async function extrasDeHoy(errorHoroscopo = null) {
  const fecha = hoyChile();
  const extras = await getExtras(fecha);
  return {
    fecha,
    tema: extras?.tema ?? "",
    origen: extras?.origen ?? null,
    createdAt: extras?.createdAt ?? null,
    galletitas: extras?.galletitas ?? [],
    horoscopo: await horoscopoPara(fecha),
    errorHoroscopo,
  };
}

// Garantiza una permutación válida: descarta ids inventados/duplicados y agrega al final los que falten.
function reconciliar(items, orden) {
  const byId = new Map(items.map((it) => [it.id, it]));
  const seen = new Set();
  const out = [];
  for (const o of orden) {
    const it = byId.get(o.id);
    if (!it || it.sinTitulo || seen.has(o.id)) continue;
    seen.add(o.id);
    // La IA solo corrige ortografía: si cambió palabras, se deshacen (ver titulo.js).
    out.push({ ...it, tono: o.tono, tema: limpiarTema(o.tema), titulo: tituloSeguro(it.title, o.titulo) });
  }
  for (const it of items) {
    if (!seen.has(it.id)) out.push({ ...it, tono: "neutro", tema: it.sinTitulo ? SIN_TITULO : "", titulo: it.title });
  }
  return agruparPorTema(out);
}

function authorized(req) {
  if (!APP_PASSWORD) return true;
  const header = req.headers.authorization || "";
  const [scheme, encoded] = header.split(" ");
  if (scheme !== "Basic" || !encoded) return false;
  const pass = Buffer.from(encoded, "base64").toString().split(":").slice(1).join(":");
  const a = Buffer.from(pass);
  const b = Buffer.from(APP_PASSWORD);
  return a.length === b.length && timingSafeEqual(a, b);
}

function send(res, status, body, type = "application/json; charset=utf-8") {
  // no-store: OBS y el navegador siempre piden la pauta y la página más nuevas.
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error("Lista demasiado larga."), { status: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString() || "{}") ?? {};
  } catch {
    throw Object.assign(new Error("JSON inválido."), { status: 400 });
  }
}

const indexHtml = await readFile(new URL("./public/index.html", import.meta.url), "utf8");
const tickerHtml = await readFile(new URL("./public/ticker.html", import.meta.url), "utf8");

// Titulares de la pauta más reciente, para el banner de OBS.
async function titularesActuales() {
  const [ultima] = await listPautas({ limit: 1 });
  if (!ultima) return { id: null, createdAt: null, titulares: [], actual: null };
  const p = await getPauta(ultima.id);
  const titular = (it) => ({ texto: it.titulo || it.title, tono: it.tono });
  const actual = p.items.find((it) => it.id === p.actual);
  return {
    id: p.id,
    createdAt: p.createdAt,
    titulares: p.items.map(titular),
    actual: actual ? titular(actual) : null,
  };
}

const server = http.createServer(async (req, res) => {
  const path = req.url.split("?")[0];
  if (path === "/healthz") return send(res, 200, "ok", "text/plain");
  if (!authorized(req)) {
    res.writeHead(401, { "www-authenticate": 'Basic realm="pauta"' });
    return res.end();
  }

  if (req.method === "GET" && (path === "/" || path === "/index.html")) {
    return send(res, 200, indexHtml, "text/html; charset=utf-8");
  }

  // Banner para OBS (fuente de navegador) y sus datos.
  if (req.method === "GET" && path === "/ticker") return send(res, 200, tickerHtml, "text/html; charset=utf-8");
  if (req.method === "GET" && path === "/api/ticker") {
    try {
      return send(res, 200, await titularesActuales());
    } catch (err) {
      console.error(err);
      return send(res, 500, { error: "Error inesperado." });
    }
  }

  if (req.method === "POST" && path === "/api/ordenar") {
    try {
      const { texto = "", criterio = "" } = await readBody(req);
      const items = parseLinks(String(texto));
      if (items.length === 0) return send(res, 400, { error: "No encontré links en el texto." });
      if (items.length > 150) return send(res, 400, { error: "Máximo 150 links por pauta." });
      const crit = String(criterio).slice(0, 500);
      const orden = await ordenar(items, crit);
      const pauta = await createPauta({ criterio: crit, texto: String(texto), items: reconciliar(items, orden) });
      return send(res, 200, { pauta, model: MODEL });
    } catch (err) {
      console.error(err);
      const status = err.status === 413 || err.status === 400 ? err.status : 502;
      return send(res, status, { error: err.message || "Error inesperado." });
    }
  }

  // Galletitas de la suerte y horóscopo del día (los pide el panel de donaciones de OBS).
  if (path.startsWith("/api/extras")) {
    try {
      if (req.method === "GET" && path === "/api/extras") return send(res, 200, await extrasDeHoy());
      // Generar (con el pedido de quien conduce) o pegar (galletitas escritas en otra IA).
      // El horóscopo se busca al mismo tiempo; si falla, las galletitas igual quedan.
      if (req.method === "POST" && (path === "/api/extras" || path === "/api/extras/pegar")) {
        const generar = path === "/api/extras";
        const body = await readBody(req);
        const texto = String((generar ? body.tema : body.texto) ?? "").trim();
        if (!texto) return send(res, 400, { error: generar ? "Escribe el pedido de las galletitas." : "Pega las galletitas primero." });
        if (texto.length > PEDIDO_MAX) return send(res, 400, { error: `El texto es demasiado largo (máx. ${PEDIDO_MAX} caracteres).` });
        const [galletitas, errorHoroscopo] = await Promise.all([galletitasDe(texto, { generar }), actualizarHoroscopo()]);
        await crearExtras(hoyChile(), { tema: generar ? texto : "", origen: generar ? "generadas" : "pegadas", galletitas });
        return send(res, 200, await extrasDeHoy(errorHoroscopo));
      }
      if (req.method === "POST" && path === "/api/extras/horoscopo") return send(res, 200, await extrasDeHoy(await actualizarHoroscopo()));
      if (req.method === "POST" && path === "/api/extras/galletita") {
        const { donacion, usuario } = await readBody(req);
        return send(res, 200, await sacarGalletita(hoyChile(), { donacion, usuario }));
      }
      const eg = path.match(/^\/api\/extras\/galletitas\/(\d+)$/);
      if (eg && req.method === "PATCH") return send(res, 200, await editarGalletita(hoyChile(), Number(eg[1]), await readBody(req)));
      return send(res, 404, { error: "No encontrado" });
    } catch (err) {
      if (err.status) return send(res, err.status, { error: err.message });
      console.error(err);
      return send(res, 502, { error: err.message || "Error inesperado." });
    }
  }

  // Noticia de último minuto: /api/pautas/:id/ultimo
  const um = path.match(/^\/api\/pautas\/([^/]+)\/ultimo$/);
  if (um && req.method === "POST") {
    try {
      const body = await readBody(req);
      const titular = String(body.titular ?? "").replace(/\s+/g, " ").trim();
      const url = String(body.url ?? "").trim();
      if (!titular) return send(res, 400, { error: "Escribe el titular." });
      if (titular.length > 300) return send(res, 400, { error: "El titular es demasiado largo." });
      if (url && !/^https?:\/\/\S+$/i.test(url)) return send(res, 400, { error: "El link debe empezar con http:// o https://" });
      await getPauta(um[1]); // 400/404 antes de gastar una llamada a la IA
      const nuevo = await redactarUltimoMinuto(titular, url);
      const original = [body.titular, body.url].filter(Boolean).join("\n");
      return send(res, 200, await addItem(um[1], { ...nuevo, original }));
    } catch (err) {
      if (err.status) return send(res, err.status, { error: err.message });
      console.error(err);
      return send(res, 502, { error: err.message || "Error inesperado." });
    }
  }

  // Editar el titular (PATCH) o borrar una noticia (DELETE): /api/pautas/:id/items/:itemId
  const di = path.match(/^\/api\/pautas\/([^/]+)\/items\/(\d+)$/);
  if (di && (req.method === "DELETE" || req.method === "PATCH")) {
    try {
      if (req.method === "PATCH") return send(res, 200, await editItem(di[1], Number(di[2]), await readBody(req)));
      return send(res, 200, { pauta: await removeItem(di[1], Number(di[2])) });
    } catch (err) {
      if (!err.status) console.error(err);
      return send(res, err.status || 500, { error: err.status ? err.message : "Error inesperado." });
    }
  }

  // Historial: /api/pautas y /api/pautas/:id
  const m = path.match(/^\/api\/pautas(?:\/([^/]+))?$/);
  if (m) {
    const id = m[1]; // el store valida el formato (sin path traversal)
    try {
      if (!id && req.method === "GET") return send(res, 200, { pautas: await listPautas() });
      if (id && req.method === "GET") return send(res, 200, { pauta: await getPauta(id) });
      if (id && req.method === "PUT") {
        const { order, done, actual } = await readBody(req);
        return send(res, 200, { pauta: await updatePauta(id, { order, done, actual }) });
      }
      if (id && req.method === "DELETE") {
        await deletePauta(id);
        return send(res, 200, { ok: true });
      }
      return send(res, 405, { error: "Método no permitido." });
    } catch (err) {
      if (!err.status) console.error(err);
      return send(res, err.status || 500, { error: err.status ? err.message : "Error inesperado." });
    }
  }

  send(res, 404, { error: "No encontrado" });
});

// El sitio del horóscopo solo deja el más reciente: se revisa cada hora para guardarlos todos.
if (process.env.HOROSCOPO !== "no") {
  actualizarHoroscopo();
  setInterval(actualizarHoroscopo, 60 * 60_000).unref();
}

server.listen(PORT, HOST, () => console.log(`Pauta editorial en http://${HOST}:${server.address().port} (${PROVEEDOR}, modelo ${MODEL})`));
