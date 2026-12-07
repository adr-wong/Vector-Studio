import * as fs from "fs";
import * as path from "path";
import * as readline from "readline";

type Estado = "abierto" | "cerrado";
type Tipo = "bug" | "feature" | "ux" | "tarea";
type Prioridad = "baja" | "media" | "alta" | "critica";

interface TicketCampos {
  id: string;
  tipo: string;
  prioridad: string;
  estado: string;
  titulo: string;
  descripcion: string;
  pasos_reproducir: string;
  fase_origen: string;
  fecha_creacion: string;
  fecha_cierre: string;
  resolucion: string;
  causa_raiz: string;
  verificacion: string;
  notas: string;
}

interface Ticket extends TicketCampos {
  body: string;
  filepath: string;
}

const TICKETS_DIR = path.join(__dirname, "..", "tickets");

const CAMPOS_ORDEN: string[] = [
  "id",
  "tipo",
  "prioridad",
  "estado",
  "titulo",
  "descripcion",
  "pasos_reproducir",
  "fase_origen",
  "fecha_creacion",
  "fecha_cierre",
  "resolucion",
  "causa_raiz",
  "verificacion",
  "notas",
];

const CAMPOS_MULTILINEA = new Set<string>([
  "descripcion",
  "pasos_reproducir",
  "notas",
  "resolucion",
  "causa_raiz",
  "verificacion",
]);

const TIPOS_VALIDOS: Tipo[] = ["bug", "feature", "ux", "tarea"];
const PRIORIDADES_VALIDAS: Prioridad[] = ["baja", "media", "alta", "critica"];
const ESTADOS_VALIDOS: Estado[] = ["abierto", "cerrado"];

function fechaActual(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function dedentMultiline(lineas: string[]): string {
  if (lineas.length === 0) return "";
  let minIndent = Infinity;
  for (const linea of lineas) {
    const m = linea.match(/^[ ]*/);
    const indent = m ? m[0].length : 0;
    if (indent < minIndent) minIndent = indent;
  }
  if (minIndent === Infinity) minIndent = 0;
  return lineas.map((l) => l.slice(minIndent)).join("\n");
}

function parseFrontmatter(
  contenido: string,
): { campos: Record<string, string>; body: string } {
  const lineas = contenido.split("\n");
  const campos: Record<string, string> = {};
  let body = "";
  if (lineas[0] !== "---") {
    return { campos, body: contenido };
  }
  let i = 1;
  while (i < lineas.length && lineas[i] !== "---") {
    const linea = lineas[i];
    const colonIdx = linea.indexOf(":");
    if (colonIdx === -1) {
      i++;
      continue;
    }
    const key = linea.slice(0, colonIdx).trim();
    const rest = linea.slice(colonIdx + 1);
    if (rest.trim() === "|") {
      const valorLineas: string[] = [];
      i++;
      while (
        i < lineas.length &&
        lineas[i] !== "---" &&
        /^[ ]/.test(lineas[i])
      ) {
        valorLineas.push(lineas[i]);
        i++;
      }
      campos[key] = dedentMultiline(valorLineas);
    } else {
      let valor = rest.trim();
      if (
        (valor.startsWith('"') && valor.endsWith('"')) ||
        (valor.startsWith("'") && valor.endsWith("'"))
      ) {
        valor = valor.slice(1, -1);
      }
      campos[key] = valor;
      i++;
    }
  }
  if (i < lineas.length && lineas[i] === "---") {
    i++;
    body = lineas.slice(i).join("\n");
  }
  return { campos, body };
}

function leerTicket(filepath: string): Ticket {
  const contenido = fs.readFileSync(filepath, "utf-8");
  const { campos, body } = parseFrontmatter(contenido);
  const campo = (key: string): string => campos[key] || "";
  return {
    id: campo("id"),
    tipo: campo("tipo"),
    prioridad: campo("prioridad"),
    estado: campo("estado"),
    titulo: campo("titulo"),
    descripcion: campo("descripcion"),
    pasos_reproducir: campo("pasos_reproducir"),
    fase_origen: campo("fase_origen"),
    fecha_creacion: campo("fecha_creacion"),
    fecha_cierre: campo("fecha_cierre"),
    resolucion: campo("resolucion"),
    causa_raiz: campo("causa_raiz"),
    verificacion: campo("verificacion"),
    notas: campo("notas"),
    body,
    filepath,
  };
}

function idNumerico(t: Ticket): number {
  const n = Number(t.id);
  return Number.isNaN(n) ? 0 : n;
}

function listarTickets(): Ticket[] {
  const archivos = fs
    .readdirSync(TICKETS_DIR)
    .filter((f) => f.endsWith(".md") && /^\d/.test(f));
  return archivos
    .map((f) => leerTicket(path.join(TICKETS_DIR, f)))
    .sort((a, b) => idNumerico(a) - idNumerico(b));
}

function encontrarTicket(id: string): Ticket | null {
  const tickets = listarTickets();
  for (const t of tickets) {
    if (t.id === id) return t;
  }
  return null;
}

function serializarScalar(valor: string): string {
  if (valor === "") return "";
  if (/^[A-Za-z0-9_:./\-]+$/.test(valor)) return valor;
  return `"${valor.replace(/"/g, '\\"')}"`;
}

function ticketARecord(t: Ticket): Record<string, string> {
  return {
    id: t.id,
    tipo: t.tipo,
    prioridad: t.prioridad,
    estado: t.estado,
    titulo: t.titulo,
    descripcion: t.descripcion,
    pasos_reproducir: t.pasos_reproducir,
    fase_origen: t.fase_origen,
    fecha_creacion: t.fecha_creacion,
    fecha_cierre: t.fecha_cierre,
    resolucion: t.resolucion,
    causa_raiz: t.causa_raiz,
    verificacion: t.verificacion,
    notas: t.notas,
  };
}

function serializarTicket(t: Ticket): string {
  const record = ticketARecord(t);
  const lineas: string[] = ["---"];
  for (const key of CAMPOS_ORDEN) {
    const valor = record[key];
    if (CAMPOS_MULTILINEA.has(key)) {
      if (valor === "") {
        lineas.push(`${key}: `);
      } else {
        lineas.push(`${key}: |`);
        const valorLineas = valor.split("\n");
        const indent = "  ";
        for (const vl of valorLineas) {
          lineas.push(`${indent}${vl}`);
        }
      }
    } else {
      lineas.push(`${key}: ${serializarScalar(valor)}`);
    }
  }
  lineas.push("---");
  if (t.body && t.body.length > 0) {
    lineas.push("");
    lineas.push(t.body);
  }
  return lineas.join("\n") + "\n";
}

function escribirTicket(t: Ticket): void {
  fs.writeFileSync(t.filepath, serializarTicket(t), "utf-8");
}

function slugify(titulo: string): string {
  return titulo
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function estadoContador(tickets: Ticket[]): { abierto: number; cerrado: number } {
  let abierto = 0;
  let cerrado = 0;
  for (const t of tickets) {
    if (t.estado === "abierto") abierto++;
    else if (t.estado === "cerrado") cerrado++;
  }
  return { abierto, cerrado };
}

function filtrarTickets(
  tickets: Ticket[],
  estado: string | null,
  tipo: string | null,
  prioridad: string | null,
): Ticket[] {
  return tickets.filter((t) => {
    if (estado !== null && t.estado !== estado) return false;
    if (tipo !== null && t.tipo !== tipo) return false;
    if (prioridad !== null && t.prioridad !== prioridad) return false;
    return true;
  });
}

function imprimirListado(tickets: Ticket[], filtroTexto: string): void {
  if (tickets.length === 0) {
    console.log("No se encontraron tickets.");
    if (filtroTexto) console.log(`Filtro: ${filtroTexto}`);
    return;
  }
  const idAncho = Math.max(6, ...tickets.map((t) => t.id.length));
  const tipoAncho = Math.max(8, ...tickets.map((t) => t.tipo.length));
  const priAncho = Math.max(10, ...tickets.map((t) => t.prioridad.length));
  const estAncho = Math.max(10, ...tickets.map((t) => t.estado.length));
  const cabecera =
    "ID".padEnd(idAncho) +
    "  " +
    "Tipo".padEnd(tipoAncho) +
    "  " +
    "Prioridad".padEnd(priAncho) +
    "  " +
    "Estado".padEnd(estAncho) +
    "  Título";
  console.log(cabecera);
  console.log(
    "-".repeat(idAncho) +
      "  " +
      "-".repeat(tipoAncho) +
      "  " +
      "-".repeat(priAncho) +
      "  " +
      "-".repeat(estAncho) +
      "  " +
      "-".repeat(40),
  );
  for (const t of tickets) {
    console.log(
      t.id.padEnd(idAncho) +
        "  " +
        t.tipo.padEnd(tipoAncho) +
        "  " +
        t.prioridad.padEnd(priAncho) +
        "  " +
        t.estado.padEnd(estAncho) +
        "  " +
        t.titulo,
    );
  }
  const conteo = estadoContador(tickets);
  if (filtroTexto) {
    console.log(
      `Resumen (filtro: ${filtroTexto}): ${conteo.abierto} abiertos, ${conteo.cerrado} cerrados (total ${tickets.length}).`,
    );
  } else {
    console.log(
      `Resumen: ${conteo.abierto} abiertos, ${conteo.cerrado} cerrados (total ${tickets.length}).`,
    );
  }
}

function cmdList(args: string[]): void {
  const estado = obtenerValorArg(args, "--estado");
  const tipo = obtenerValorArg(args, "--tipo");
  const prioridad = obtenerValorArg(args, "--prioridad");
  const tickets = listarTickets();
  const filtrados = filtrarTickets(tickets, estado, tipo, prioridad);
  let filtroTexto = "";
  const partes: string[] = [];
  if (estado) partes.push(`estado=${estado}`);
  if (tipo) partes.push(`tipo=${tipo}`);
  if (prioridad) partes.push(`prioridad=${prioridad}`);
  if (partes.length > 0) filtroTexto = partes.join(", ");
  imprimirListado(filtrados, filtroTexto);
}

function obtenerValorArg(args: string[], bandera: string): string | null {
  const eq = `${bandera}=`;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === bandera) {
      return args[i + 1] !== undefined ? args[i + 1] : null;
    }
    if (args[i].startsWith(eq)) {
      const v = args[i].slice(eq.length);
      return v.length > 0 ? v : null;
    }
  }
  return null;
}

function cmdShow(id: string): void {
  const t = encontrarTicket(id);
  if (t === null) {
    console.error(`Error: no existe el ticket con id "${id}".`);
    process.exit(1);
  }
  const record = ticketARecord(t);
  console.log(`Ticket ${t.id} (archivo: ${path.basename(t.filepath)})`);
  console.log("-".repeat(40));
  for (const key of CAMPOS_ORDEN) {
    const valor = record[key];
    if (CAMPOS_MULTILINEA.has(key)) {
      if (valor === "") {
        console.log(`${key}: `);
      } else {
        console.log(`${key}: |`);
        for (const linea of valor.split("\n")) {
          console.log(`  ${linea}`);
        }
      }
    } else {
      console.log(`${key}: ${valor}`);
    }
  }
  if (t.body && t.body.length > 0) {
    console.log("-".repeat(40));
    console.log("Cuerpo:");
    console.log(t.body);
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

function pregunta(texto: string, valorPorDefecto?: string): Promise<string> {
  const prompt =
    valorPorDefecto !== undefined
      ? `${texto} [${valorPorDefecto}]: `
      : `${texto}: `;
  return new Promise((resolve) => {
    rl.question(prompt, (respuesta: string) => {
      const trim = respuesta.trim();
      resolve(trim === "" && valorPorDefecto !== undefined ? valorPorDefecto : trim);
    });
  });
}

function maxIdSiguiente(tickets: Ticket[]): string {
  let max = 0;
  for (const t of tickets) {
    const n = idNumerico(t);
    if (n > max) max = n;
  }
  return String(max + 1).padStart(3, "0");
}

async function cmdNew(): Promise<void> {
  const tickets = listarTickets();
  const nuevoId = maxIdSiguiente(tickets);

  console.log(`Creando ticket nuevo (id propuesto: ${nuevoId})`);
  const tipo = await pregunta("tipo (bug|feature|ux|tarea)");
  const prioridad = await pregunta("prioridad (baja|media|alta|critica)");
  const estado = await pregunta("estado", "abierto");
  const titulo = await pregunta("titulo");
  const descripcion = await pregunta("descripcion");
  const faseOrigen = await pregunta("fase_origen");

  rl.close();

  const hoy = fechaActual();
  const nuevoTicket: Ticket = {
    id: nuevoId,
    tipo,
    prioridad,
    estado,
    titulo,
    descripcion,
    pasos_reproducir: "",
    fase_origen: faseOrigen,
    fecha_creacion: hoy,
    fecha_cierre: "",
    resolucion: "",
    causa_raiz: "",
    verificacion: "",
    notas: "",
    body: "",
    filepath: "",
  };

  const slug = slugify(titulo) || "ticket";
  const nombreArchivo = `${nuevoId}-${slug}.md`;
  const filepath = path.join(TICKETS_DIR, nombreArchivo);
  nuevoTicket.filepath = filepath;

  escribirTicket(nuevoTicket);

  console.log(`Ticket creado: id=${nuevoId}, archivo=${nombreArchivo}`);
}

function cmdClose(id: string): void {
  const t = encontrarTicket(id);
  if (t === null) {
    console.error(`Error: no existe el ticket con id "${id}".`);
    process.exit(1);
  }
  if (t.estado === "cerrado") {
    console.log(`El ticket ${id} ya está cerrado.`);
    return;
  }
  t.estado = "cerrado";
  t.fecha_cierre = fechaActual();
  escribirTicket(t);
  console.log(`Ticket ${id} cerrado. fecha_cierre=${t.fecha_cierre}`);
}

function cmdOpen(id: string): void {
  const t = encontrarTicket(id);
  if (t === null) {
    console.error(`Error: no existe el ticket con id "${id}".`);
    process.exit(1);
  }
  if (t.estado === "abierto") {
    console.log(`El ticket ${id} ya está abierto.`);
    return;
  }
  t.estado = "abierto";
  t.fecha_cierre = "";
  escribirTicket(t);
  console.log(`Ticket ${id} abierto. fecha_cierre vaciada.`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const comando = args[0] ?? "list";

  switch (comando) {
    case "list":
      cmdList(args.slice(1));
      break;
    case "show": {
      const id = args[1];
      if (!id) {
        console.error("Error: indica un id. Uso: show <id>");
        process.exit(1);
      }
      cmdShow(id);
      break;
    }
    case "new":
      await cmdNew();
      break;
    case "close": {
      const id = args[1];
      if (!id) {
        console.error("Error: indica un id. Uso: close <id>");
        process.exit(1);
      }
      cmdClose(id);
      break;
    }
    case "open": {
      const id = args[1];
      if (!id) {
        console.error("Error: indica un id. Uso: open <id>");
        process.exit(1);
      }
      cmdOpen(id);
      break;
    }
    default:
      console.error(`Error: comando desconocido "${comando}".`);
      console.error("Comandos: list, list --estado <v>, list --tipo <v>, list --prioridad <v>, show <id>, new, close <id>, open <id>");
      process.exit(1);
  }
}

main().catch((err: Error) => {
  console.error(`Error inesperado: ${err.message}`);
  process.exit(1);
});
