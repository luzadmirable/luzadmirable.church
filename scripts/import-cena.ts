/**
 * Importa el manual «La cena del Señor» desde el PDF original.
 *
 *   npm run import:cena
 *
 * A diferencia de los cinco documentos anteriores, de este no hay .docx: solo
 * el PDF. Eso obliga a reconstruir por posición y tamaño lo que en Word venía
 * declarado, y trae cuatro problemas propios:
 *
 * 1. NO HAY PÁRRAFOS, HAY RENGLONES. El PDF guarda una línea por renglón
 *    impreso. Se vuelven a unir con la regla del texto justificado: mientras
 *    un renglón llegue al margen derecho, la frase sigue; el que no llega
 *    cierra el párrafo. Donde eso no bastaba —la última línea de un párrafo
 *    puede llegar casi al margen— decide además el hueco vertical.
 *
 * 2. LOS ENCABEZADOS NO ESTÁN MARCADOS. En el original van subrayados y
 *    centrados, y el subrayado no sobrevive a la extracción. Se reconocen por
 *    el cuerpo de la tipografía y la sangría, pero no se confía en eso: el
 *    MANIFIESTO de abajo los declara uno a uno y el importador se niega a
 *    seguir si alguno no aparece donde debe.
 *
 * 3. UNA TABLA A DOS COLUMNAS. La comparación entre el cordero de la Pascua y
 *    Cristo ocupa dos páginas. En el texto plano las celdas salen
 *    entremezcladas y en prosa el emparejamiento —que es el contenido— se
 *    pierde. Se reconstruye por la posición horizontal de cada trozo.
 *
 * 4. NOTAS AL PIE EN OTRA TIPOGRAFÍA. Van en Calibri y el cuerpo en Times, así
 *    que separarlas es trivial. Las llamadas, en cambio, no son superíndices
 *    de verdad: son el mismo tipo en cuerpo menor, y se reconocen por tamaño.
 */
import { eq } from "drizzle-orm";
import { db } from "../src/db/index";
import { documents, nodes, type NodeType } from "../src/db/schema";
import {
  countWords,
  norm,
  toDoc,
  toParagraph,
  type Run,
  type TiptapNode,
} from "./lib-docx";
import { mergeRuns, parsePdfXml, type Line } from "./lib-pdf";

const SOURCE = "brand/fuentes/manual-cena.xml";
const DOC_SLUG = "la-cena-del-senor";

/** Geometría de la caja de texto, en unidades del PDF. */
const MARGEN = 128;
const DERECHA = MARGEN + 662;
/** Cuerpo del texto normal. Todo lo que baje del 75 % es llamada a nota. */
const CUERPO = 18;

/* ---------------------------------------------------------------- tabla */

/**
 * La comparación del éxodo 12 con la pasión de Cristo, páginas 9 y 10.
 *
 * Las filas se declaran por la altura a la que empieza cada una. Podrían
 * deducirse de los filetes impresos, pero el XML no los trae: solo el texto y
 * su posición. Nueve filas, contadas sobre el PDF.
 */
const TABLA = {
  /** Dónde empieza la segunda columna. Lo de más a la izquierda es la primera. */
  columna: 471,
  cabecera: { page: 9, top: 458 },
  /** Altura a la que arranca cada fila. */
  filas: [
    { page: 9, top: 480 },
    { page: 9, top: 605 },
    { page: 9, top: 647 },
    { page: 9, top: 689 },
    { page: 9, top: 793 },
    { page: 9, top: 856 },
    { page: 9, top: 919 },
    { page: 9, top: 1023 },
    { page: 10, top: 150 },
  ],
  /** Hasta dónde llega la tabla en cada página. */
  region: { 9: [450, 1050], 10: [100, 200] } as Record<number, [number, number]>,
  /**
   * En este renglón el extractor dio las dos celdas como un solo trozo, sin
   * hueco que las separe. Es el único: se corta a mano por donde empieza la
   * segunda columna.
   */
  pegado: {
    page: 9,
    top: 1023,
    corte: "La sangre de Cristo",
  },
  /**
   * Dentro de una celda, altura a la que empieza un párrafo nuevo. Solo pasa
   * en la primera fila, donde la columna derecha lleva dos.
   */
  cortesDeParrafo: [{ page: 9, top: 563 }],
};

/* ----------------------------------------------------------- manifiesto */

type Entry = {
  /** Primeras palabras del encabezado en el PDF, para localizarlo. */
  head: string | null;
  title: string;
  slug: string;
  type: NodeType;
  parent?: string;
  label?: string;
};

const INTRO = "introduccion";
const INSTITUCION = "la-institucion";
const PRIMITIVA = "la-iglesia-primitiva";
const ROMA = "roma-y-la-reforma";
const CONFESIONES = "confesiones-y-catecismos";
const RESUMEN = "que-creemos";

/**
 * El esqueleto del manual. Los siete apartados mayores van en versalitas en el
 * original; los menores, subrayados y centrados.
 *
 * No hay apartado de arranque: en el original el encabezado de la
 * introducción va antes que la cita de Erasmo, así que no queda nada suelto
 * por delante del primero.
 */
const MANIFEST: Entry[] = [
  { head: "INTRODUCCIÓN A LA CENA DEL SEÑOR", title: "Introducción a la cena del Señor", slug: INTRO, type: "section", label: "" },
  { head: "¿Qué es un sacramento?", title: "¿Qué es un sacramento?", slug: "que-es-un-sacramento", type: "article", parent: INTRO, label: "" },
  { head: "¿Por qué es importante definir el significado del sacramento?", title: "¿Por qué es importante definir el significado del sacramento?", slug: "por-que-definir-el-significado", type: "article", parent: INTRO, label: "" },

  { head: "LA INSTITUCIÓN DE LA CENA DEL SEÑOR", title: "La institución de la cena del Señor", slug: INSTITUCION, type: "section", label: "" },
  { head: "¿Cuándo fue instituida la cena del Señor?", title: "¿Cuándo fue instituida la cena del Señor?", slug: "cuando-fue-instituida", type: "article", parent: INSTITUCION, label: "" },
  { head: "¿Quién instituyó la cena del Señor?", title: "¿Quién instituyó la cena del Señor?", slug: "quien-la-instituyo", type: "article", parent: INSTITUCION, label: "" },
  { head: "¿Cómo fue instituida la cena del Señor?", title: "¿Cómo fue instituida la cena del Señor?", slug: "como-fue-instituida", type: "article", parent: INSTITUCION, label: "" },
  { head: "¿Para quién se instituyó la Cena del Señor?", title: "¿Para quién se instituyó la cena del Señor?", slug: "para-quien-se-instituyo", type: "article", parent: INSTITUCION, label: "" },
  { head: "¿Por qué se instituyó la Cena del Señor", title: "¿Por qué se instituyó la cena del Señor?", slug: "por-que-se-instituyo", type: "article", parent: INSTITUCION, label: "" },
  { head: "La señal de un Nuevo Pacto", title: "La señal de un Nuevo Pacto", slug: "la-senal-de-un-nuevo-pacto", type: "clause", parent: "por-que-se-instituyo", label: "" },

  { head: "LA CENA DEL SEÑOR EN LA IGLESIA PRIMITIVA", title: "La cena del Señor en la iglesia primitiva", slug: PRIMITIVA, type: "section", label: "" },
  { head: "Una celebración regular y alegre", title: "Una celebración regular y alegre", slug: "celebracion-regular-y-alegre", type: "article", parent: PRIMITIVA, label: "" },
  { head: "La controversia con los corintios", title: "La controversia con los corintios", slug: "la-controversia-con-los-corintios", type: "article", parent: PRIMITIVA, label: "" },

  { head: "ROMA Y LA REFORMA", title: "Roma y la Reforma", slug: ROMA, type: "section", label: "" },
  { head: "La Eucaristía: la Cena del Señor en Roma", title: "La Eucaristía: la cena del Señor en Roma", slug: "la-eucaristia-en-roma", type: "article", parent: ROMA, label: "" },
  { head: "¿Tiene bases bíblicas la transustanciación", title: "¿Tiene bases bíblicas la transustanciación?", slug: "bases-biblicas-de-la-transustanciacion", type: "article", parent: ROMA, label: "" },
  { head: "La Santa Comunión: La Cena del Señor en la Reforma", title: "La Santa Comunión: la cena del Señor en la Reforma", slug: "la-santa-comunion-en-la-reforma", type: "article", parent: ROMA, label: "" },

  { head: "UN REPASO A LAS CONFESIONES Y CATECISMOS", title: "Un repaso a las confesiones y catecismos protestantes", slug: CONFESIONES, type: "section", label: "" },

  { head: "¿EN RESUMEN: QUE CREEMOS NOSOTROS?", title: "En resumen: ¿qué creemos nosotros?", slug: RESUMEN, type: "section", label: "" },
  { head: "1. La muerte expiatoria de Cristo en favor de los discípulos", title: "La muerte expiatoria de Cristo en favor de los discípulos", slug: "la-muerte-expiatoria-de-cristo", type: "article", parent: RESUMEN, numberFormat: "{n}." },
  { head: "2. La unidad de los cristianos", title: "La unidad de los cristianos", slug: "la-unidad-de-los-cristianos", type: "article", parent: RESUMEN, numberFormat: "{n}." },
  { head: "3. La esperanza bienaventurada de la reunión de los discípulos", title: "La esperanza bienaventurada de la reunión de los discípulos con el Señor Jesús", slug: "la-esperanza-bienaventurada", type: "article", parent: RESUMEN, numberFormat: "{n}." },

  { head: "UNA PALABRA CONTRA LA FRIALDAD Y", title: "Una palabra contra la frialdad y frivolidad de la época", slug: "contra-la-frialdad-y-la-frivolidad", type: "section", label: "" },
] as (Entry & { numberFormat?: string })[];

/**
 * La portada y la página en blanco del final. La portada repite el título, el
 * subtítulo y la autoría, que ya van en la ficha del documento.
 */
const PAGINAS_FUERA = new Set([1, 42]);

/**
 * El encabezado de la última sección ocupa dos renglones en el original —«UNA
 * PALABRA CONTRA LA FRIALDAD Y / FRIVOLIDAD DE LA ÉPOCA.»—. El segundo no es
 * contenido.
 */
const RENGLONES_FUERA = [{ page: 40, top: 129 }];

/* ------------------------------------------------------------ bloques */

type Tipo = "seccion" | "subseccion" | "encabezado" | "cita" | "ref" | "vineta" | "numerada" | "firma" | "cuerpo";
type Bloque = { tipo: Tipo; lines: Line[]; runs: Run[]; texto: string };

/**
 * Fragmentos que cuentan para decidir si un renglón va entero en cursiva o en
 * negrita: los que tienen alguna letra o cifra.
 *
 * La puntuación no cuenta porque en el original se escapa constantemente del
 * énfasis: la comilla que cierra una cita suele quedar fuera de la cursiva. Si
 * contara, el último renglón de media docena de citas dejaría de parecer una
 * cita por culpa de un carácter.
 */
const vivos = (l: Line) => l.runs.filter((r) => /[\p{L}\p{N}]/u.test(r.text));
const todo = (l: Line, m: string) => {
  const rs = vivos(l);
  return rs.length > 0 && rs.every((r) => r.marks.includes(m as never));
};
const llena = (l: Line) => l.left + l.width >= DERECHA - 25;
const sangrada = (l: Line) => l.left > MARGEN + 10;

/** Las viñetas y la lista numerada viven en su propia sangría. */
const EN_LISTA = (l: Line) => l.left >= 150 && l.left <= 190;

function clasificar(l: Line): Tipo {
  if (l.size >= 26) return "seccion";
  if (l.size >= 20) return "subseccion";
  const t = l.text.trim();
  if (EN_LISTA(l) && (t.startsWith("•") || /^\d+\.\s/.test(t))) {
    return t.startsWith("•") ? "vineta" : "numerada";
  }
  if (l.left > 600) return "firma";
  if (!sangrada(l)) return "cuerpo";
  if (todo(l, "italic")) return "cita";
  if (todo(l, "bold")) return "ref";
  return "encabezado";
}

/**
 * Pega dos renglones. El PDF no guarda el espacio del final de línea, así que
 * sin esto «a la» + «divinidad» saldría «ladivinidad».
 */
function pegar(a: Run[], b: Run[]): Run[] {
  if (!a.length) return [...b];
  const hueco = /\s$/.test(a.at(-1)!.text) || /^\s/.test(b[0]?.text ?? "");
  return mergeRuns(hueco ? [...a, ...b] : [...a, { text: " ", marks: [] }, ...b]);
}

/**
 * Quita los espacios de más.
 *
 * El PDF justifica separando las palabras, y la extracción conserva esos
 * huecos: «Un  sacramento  es   “una   cosa   sagrada”». El navegador los
 * colapsa al pintar, pero quedarían guardados en la base y saldrían en
 * cualquier exportación.
 */
const apretar = (runs: Run[]): Run[] =>
  mergeRuns(
    runs
      .map((r) => ({ ...r, text: r.text.replace(/\s{2,}/g, " ") }))
      .filter((r) => r.text.length),
  );

/** Agrupa renglones en bloques, con una regla por cada clase de texto. */
function agrupar(lines: Line[]): Bloque[] {
  const out: Bloque[] = [];
  for (const l of lines) {
    const tipo = clasificar(l);
    const prev = out.at(-1);
    const ult = prev?.lines.at(-1);
    let sigue = false;

    if (prev && ult && prev.tipo === tipo) {
      const salto = l.top - ult.top;
      const otraPagina = ult.page !== l.page;
      if (tipo === "cuerpo") {
        // Justificado: la frase sigue mientras el renglón llegue al margen.
        // Al cambiar de página el hueco no significa nada.
        sigue = llena(ult) && (otraPagina || salto < 30);
      } else if (tipo === "vineta" || tipo === "numerada") {
        // Una viñeta nueva vuelve a empezar con su marca.
        sigue = false;
      } else if (!otraPagina) {
        // Centrado: la cita sigue mientras no se abra un hueco de párrafo.
        // El interlineado de las citas es más holgado que el del cuerpo.
        sigue = salto < 40;
      }
    }
    // Las continuaciones de una viñeta no llevan marca y caen en "cuerpo",
    // pero están sangradas: pertenecen a la viñeta de arriba.
    if (!sigue && prev && ult && (prev.tipo === "vineta" || prev.tipo === "numerada")) {
      if (l.left >= 175 && l.left <= 195 && ult.page === l.page && l.top - ult.top < 30) {
        sigue = true;
      }
    }

    if (sigue) {
      prev!.lines.push(l);
      prev!.runs = pegar(prev!.runs, l.runs);
    } else {
      out.push({ tipo, lines: [l], runs: mergeRuns(l.runs), texto: "" });
    }
  }
  for (const b of out) {
    b.runs = apretar(b.runs);
    b.texto = norm(b.runs.map((r) => r.text).join(""));
  }
  return fundirCitas(out);
}

/**
 * Recupera la primera línea de las citas largas.
 *
 * Una cita va centrada, y centrar un renglón que llena el ancho de la caja lo
 * deja a tres píxeles del margen: indistinguible del texto justificado. Ese
 * renglón se clasificaba como cuerpo y la cita salía descabezada —«pascua.”»
 * suelta, sin el versículo del que cuelga—.
 *
 * Tres píxeles son muy poco para fiarse de ellos, así que decide la cursiva,
 * que en este manual es inequívoca: las citas van enteras en cursiva. Un
 * renglón íntegramente en cursiva pegado a una cita es parte de ella. No basta
 * con la cursiva sola: dentro de un párrafo normal también hay renglones
 * enteros en cursiva, cuando la frase citada es larga; lo que los distingue es
 * estar junto a un bloque ya reconocido como cita.
 */
function fundirCitas(bloques: Bloque[]): Bloque[] {
  const cursivaEntera = (b: Bloque) => {
    const rs = b.runs.filter((r) => /[\p{L}\p{N}]/u.test(r.text));
    return rs.length > 0 && rs.every((r) => r.marks.includes("italic"));
  };
  const pegados = (a: Bloque, b: Bloque) => {
    const u = a.lines.at(-1)!;
    const p = b.lines[0];
    return u.page === p.page && p.top - u.top < 30;
  };

  const unir = (a: Bloque, b: Bloque): Bloque => ({
    tipo: "cita",
    lines: [...a.lines, ...b.lines],
    runs: pegar(a.runs, b.runs),
    texto: "",
  });

  const out: Bloque[] = [];
  for (const b of bloques) {
    const prev = out.at(-1);

    /**
     * Dos citas seguidas, sin nada en medio, son siempre la misma cita
     * partida: por un salto de página, o por el interlineado holgado de los
     * versículos. Dos citas de verdad distintas nunca van pegadas —entre
     * ellas va siempre su referencia en negrita, «Mateo 26:26-29.»—, que es
     * un bloque de otra clase y rompe la unión.
     */
    if (prev && prev.tipo === "cita" && b.tipo === "cita") {
      out[out.length - 1] = unir(prev, b);
      continue;
    }

    if (
      prev &&
      prev.tipo === "cuerpo" &&
      b.tipo === "cita" &&
      cursivaEntera(prev) &&
      pegados(prev, b)
    ) {
      out[out.length - 1] = {
        tipo: "cita",
        lines: [...prev.lines, ...b.lines],
        runs: pegar(prev.runs, b.runs),
        texto: "",
      };
      continue;
    }
    if (
      prev &&
      prev.tipo === "cita" &&
      b.tipo === "cuerpo" &&
      cursivaEntera(b) &&
      pegados(prev, b)
    ) {
      out[out.length - 1] = {
        tipo: "cita",
        lines: [...prev.lines, ...b.lines],
        runs: pegar(prev.runs, b.runs),
        texto: "",
      };
      continue;
    }
    out.push(b);
  }
  for (const b of out) b.texto = norm(b.runs.map((r) => r.text).join(""));
  return out;
}

/* ------------------------------------------------------------- tiptap */

const quitarVinieta = (runs: Run[]): Run[] =>
  mergeRuns(
    runs
      .map((r, i) => (i === 0 ? { ...r, text: r.text.replace(/^\s*[•]\s*/, "") } : r))
      .filter((r) => r.text.length),
  );

const quitarNumero = (runs: Run[]): Run[] =>
  mergeRuns(
    runs
      .map((r, i) => (i === 0 ? { ...r, text: r.text.replace(/^\s*\d+\.\s*/, "") } : r))
      .filter((r) => r.text.length),
  );

function listItem(runs: Run[]): TiptapNode {
  return { type: "listItem", content: [toParagraph(runs) ?? { type: "paragraph" }] };
}

/* -------------------------------------------------------------- notas */

/**
 * Las notas van en Calibri al pie de cada página y empiezan con su número en
 * cuerpo menor. Una nota puede ocupar varios renglones; el siguiente número
 * abre la siguiente.
 */
function extraerNotas(todas: Line[]): Map<number, Run[]> {
  const notas = new Map<number, Run[]>();
  let actual: number | null = null;
  for (const l of todas) {
    const primero = l.runs.find((r) => r.text.trim());
    const abre =
      primero?.marks.includes("superscript") && /^\d+$/.test(primero.text.trim());
    if (abre) {
      actual = Number(primero!.text.trim());
      const resto = l.runs.slice(l.runs.indexOf(primero!) + 1);
      if (notas.has(actual)) {
        throw new Error(`La nota ${actual} aparece dos veces (página ${l.page}).`);
      }
      notas.set(actual, mergeRuns(resto));
    } else if (actual !== null) {
      notas.set(actual, pegar(notas.get(actual)!, l.runs));
    }
  }
  for (const [n, runs] of notas) {
    notas.set(
      n,
      runs
        .map((r) => ({ ...r, text: r.text.replace(/\s+/g, " ") }))
        .filter((r) => r.text.trim().length),
    );
  }
  return notas;
}

/* ------------------------------------------------------------ importar */

async function main() {
  const pages = parsePdfXml(SOURCE, CUERPO);
  console.log(`· ${SOURCE}: ${pages.length} páginas\n`);

  const already = await db
    .select({ id: nodes.id })
    .from(nodes)
    .where(eq(nodes.documentSlug, DOC_SLUG))
    .limit(1);
  if (already.length) {
    console.log(`· ${DOC_SLUG} ya tiene contenido. No se toca nada.`);
    process.exit(0);
  }

  // 1. Repartir los renglones: notas, tabla y cuerpo.
  const notasLines: Line[] = [];
  const tablaLines: Line[] = [];
  const cuerpoLines: Line[] = [];
  const fuera = (l: Line) =>
    RENGLONES_FUERA.some((f) => f.page === l.page && f.top === l.top);

  for (const p of pages) {
    if (PAGINAS_FUERA.has(p.number)) continue;
    const region = TABLA.region[p.number];
    for (const l of p.lines) {
      if (fuera(l)) continue;
      // Las notas se reconocen por ir en Calibri, no por no ir en Times: el
      // topo de las viñetas viene en una tipografía de símbolos y caería del
      // lado equivocado, llevándose con él la primera línea de cada viñeta.
      if (l.family.startsWith("Calibri")) {
        notasLines.push(l);
      } else if (region && l.top >= region[0] && l.top <= region[1]) {
        tablaLines.push(l);
      } else {
        cuerpoLines.push(l);
      }
    }
  }

  const notas = extraerNotas(notasLines);
  const esperadas = Math.max(...notas.keys());
  for (let n = 1; n <= esperadas; n++) {
    if (!notas.has(n)) throw new Error(`Falta la nota ${n}.`);
  }
  console.log(`✓ ${notas.size} notas, de la 1 a la ${esperadas}`);

  // 2. Armar la tabla.
  const tabla = construirTabla(tablaLines);
  console.log(`✓ tabla de ${(tabla.content as TiptapNode[]).length - 1} filas`);

  // 3. Agrupar el cuerpo y comprobar que el manifiesto cuadra.
  const bloques = agrupar(cuerpoLines);
  const cabezas = new Map<string, number>();
  let desde = 0;
  for (const e of MANIFEST) {
    if (e.head === null) continue;
    const quiero = norm(e.head).toUpperCase().replace(/[.,¿?:]/g, "");
    const i = bloques.findIndex((b, j) => {
      if (j < desde) return false;
      if (b.tipo !== "seccion" && b.tipo !== "subseccion" && b.tipo !== "encabezado") {
        return false;
      }
      return norm(b.texto).toUpperCase().replace(/[.,¿?:]/g, "").startsWith(quiero);
    });
    if (i === -1) {
      throw new Error(
        `No encuentro el encabezado «${e.head}» a partir del bloque ${desde}. ` +
          `El manifiesto y el PDF no coinciden.`,
      );
    }
    cabezas.set(e.slug, i);
    desde = i + 1;
  }
  console.log(`✓ los ${cabezas.size} encabezados del manifiesto cuadran`);

  // 4. Repartir los bloques entre los nodos.
  const orden = MANIFEST.map((e) => e.slug);
  const limites = new Map<string, [number, number]>();
  for (let k = 0; k < MANIFEST.length; k++) {
    const e = MANIFEST[k];
    const ini = e.head === null ? 0 : cabezas.get(e.slug)! + 1;
    let fin = bloques.length;
    for (let j = k + 1; j < MANIFEST.length; j++) {
      const sig = cabezas.get(MANIFEST[j].slug);
      if (sig !== undefined) {
        fin = sig;
        break;
      }
    }
    limites.set(e.slug, [ini, fin]);
  }

  const cuerpos = new Map<string, TiptapNode[]>();
  for (const slug of orden) {
    const [ini, fin] = limites.get(slug)!;
    const salida: TiptapNode[] = [];
    let lista: { tipo: "vineta" | "numerada"; items: TiptapNode[] } | null = null;

    const cerrarLista = () => {
      if (!lista) return;
      salida.push({
        type: lista.tipo === "vineta" ? "bulletList" : "orderedList",
        content: lista.items,
      });
      lista = null;
    };

    for (let i = ini; i < fin; i++) {
      const b = bloques[i];

      if (b.tipo === "vineta" || b.tipo === "numerada") {
        if (lista && lista.tipo !== b.tipo) cerrarLista();
        const runs = b.tipo === "vineta" ? quitarVinieta(b.runs) : quitarNumero(b.runs);
        lista ??= { tipo: b.tipo, items: [] };
        lista.items.push(listItem(runs));
        continue;
      }
      cerrarLista();

      if (b.tipo === "cita") {
        const p = toParagraph(b.runs);
        if (p) salida.push({ type: "blockquote", content: [p] });
        continue;
      }
      if (b.tipo === "ref" || b.tipo === "firma") {
        // La referencia de una cita y la firma del autor son párrafos
        // normales; su centrado era maquetación, no estructura.
        const p = toParagraph(b.runs);
        if (p) salida.push(p);
        continue;
      }
      const p = toParagraph(b.runs);
      if (p) salida.push(p);

      // La tabla va donde la anuncia el texto.
      if (b.texto.includes("son más que asombrosas")) salida.push(tabla);
    }
    cerrarLista();
    cuerpos.set(slug, salida);
  }

  if (!cuerpos.get("cuando-fue-instituida")?.some((b) => b.type === "table")) {
    throw new Error("La tabla no quedó colocada en ningún apartado.");
  }

  // 5. Escribir.
  await db
    .insert(documents)
    .values({
      slug: DOC_SLUG,
      title: "La cena del Señor",
      subtitle: "Un estudio para comprender su significado y práctica",
      byline: "Pr. Patricio Huitron G. · 17 de mayo de 2023",
      position: 6,
    })
    .onConflictDoNothing();

  const ids = new Map<string, string>();
  const pos = new Map<string, number>();
  const nextPos = (key: string) => {
    const n = pos.get(key) ?? 0;
    pos.set(key, n + 1);
    return n;
  };

  for (const e of MANIFEST as (Entry & { numberFormat?: string })[]) {
    const parentId = e.parent ? (ids.get(e.parent) ?? null) : null;
    const [row] = await db
      .insert(nodes)
      .values({
        documentSlug: DOC_SLUG,
        parentId,
        type: e.type,
        position: nextPos(e.parent ?? "@root"),
        label: e.label ?? null,
        numberFormat: e.numberFormat ?? null,
        title: e.title,
        slug: e.slug,
        body: toDoc(cuerpos.get(e.slug) ?? []) as never,
      })
      .returning({ id: nodes.id });
    if (!row) throw new Error(`No se pudo insertar «${e.slug}».`);
    ids.set(e.slug, row.id);
  }

  // Las notas, al final, en su propio apartado.
  const notasBlocks: TiptapNode[] = [];
  for (const n of [...notas.keys()].sort((a, b) => a - b)) {
    const runs: Run[] = [
      { text: `${n}. `, marks: [] },
      ...notas.get(n)!.map((r) => ({ ...r, text: r.text })),
    ];
    const p = toParagraph(mergeRuns(runs));
    if (p) notasBlocks.push(p);
  }
  await db.insert(nodes).values({
    documentSlug: DOC_SLUG,
    parentId: null,
    type: "section",
    position: nextPos("@root"),
    label: "",
    title: "Notas",
    slug: "notas",
    body: toDoc(notasBlocks) as never,
  });

  // 6. Cuadrar las palabras con el original.
  const enPdf = [...cuerpoLines, ...tablaLines, ...notasLines]
    .map((l) => l.text)
    .join(" ")
    .split(/\s+/)
    .filter(Boolean).length;
  const enBase =
    [...cuerpos.values()].flat().reduce((n, b) => n + countWords(b), 0) +
    notasBlocks.reduce((n, b) => n + countWords(b), 0) +
    MANIFEST.reduce((n, e) => n + e.title.split(/\s+/).filter(Boolean).length, 0);

  console.log(`
  nodos                ${MANIFEST.length + 1}
  notas                ${notas.size}
  palabras en el PDF   ${enPdf}
  palabras en la base  ${enBase}
  diferencia           ${enBase - enPdf}`);
  process.exit(0);
}

/* --------------------------------------------------------------- tabla */

function construirTabla(lines: Line[]): TiptapNode {
  const ordenadas = [...lines].sort((a, b) => a.page - b.page || a.top - b.top);
  const clave = (l: Line) => `${l.page}:${l.top}`;
  const inicios = new Set(TABLA.filas.map((f) => `${f.page}:${f.top}`));
  const cortes = new Set(TABLA.cortesDeParrafo.map((f) => `${f.page}:${f.top}`));

  /** Dos columnas de renglones por fila. */
  type Celda = Run[][];
  const filas: { izq: Celda; der: Celda }[] = [];
  let cab: { izq: Celda; der: Celda } | null = null;
  let actual: { izq: Celda; der: Celda } | null = null;

  for (const l of ordenadas) {
    const k = clave(l);
    if (k === `${TABLA.cabecera.page}:${TABLA.cabecera.top}`) {
      cab = { izq: [], der: [] };
      actual = cab;
    } else if (inicios.has(k)) {
      actual = { izq: [], der: [] };
      filas.push(actual);
    }
    if (!actual) {
      throw new Error(`Renglón de tabla fuera de toda fila: ${k} «${l.text}».`);
    }

    let izq: Run[] = [];
    let der: Run[] = [];

    if (TABLA.pegado.page === l.page && TABLA.pegado.top === l.top) {
      // El único renglón donde el extractor fundió las dos celdas.
      const entero = l.runs.map((r) => r.text).join("");
      const at = entero.indexOf(TABLA.pegado.corte);
      if (at === -1) {
        throw new Error(`No encuentro «${TABLA.pegado.corte}» en el renglón pegado.`);
      }
      izq = [{ text: entero.slice(0, at).trimEnd(), marks: [] }];
      der = [{ text: entero.slice(at), marks: [] }];
    } else {
      for (const part of l.parts) {
        (part.left >= TABLA.columna ? der : izq).push(...part.runs);
      }
    }

    const nuevoParrafo = cortes.has(k);
    empujar(actual.izq, mergeRuns(izq), nuevoParrafo);
    empujar(actual.der, mergeRuns(der), nuevoParrafo);
  }

  if (!cab) throw new Error("No encontré la cabecera de la tabla.");
  if (filas.length !== TABLA.filas.length) {
    throw new Error(`Esperaba ${TABLA.filas.length} filas y salieron ${filas.length}.`);
  }

  const celda = (tipo: "tableHeader" | "tableCell", parrafos: Celda): TiptapNode => ({
    type: tipo,
    attrs: { colspan: 1, rowspan: 1, colwidth: null },
    content: parrafos.length
      ? parrafos.map((runs) => toParagraph(runs) ?? { type: "paragraph" })
      : [{ type: "paragraph" }],
  });

  return {
    type: "table",
    content: [
      { type: "tableRow", content: [celda("tableHeader", cab.izq), celda("tableHeader", cab.der)] },
      ...filas.map((f) => ({
        type: "tableRow",
        content: [celda("tableCell", f.izq), celda("tableCell", f.der)],
      })),
    ],
  };
}

/** Añade un renglón a una celda, abriendo párrafo si toca. */
function empujar(celda: Run[][], runs: Run[], nuevoParrafo: boolean): void {
  if (!runs.some((r) => r.text.trim())) return;
  if (nuevoParrafo || !celda.length) celda.push(runs);
  else celda[celda.length - 1] = pegar(celda[celda.length - 1], runs);
}

main().catch((e) => {
  console.error("✖", e.message);
  process.exit(1);
});
