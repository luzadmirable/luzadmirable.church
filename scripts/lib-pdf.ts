/**
 * Lectura de PDF: líneas, fragmentos y sus marcas.
 *
 * Hermano de `lib-docx.ts`, para cuando no hay .docx. Devuelve los mismos
 * `Run` con las mismas marcas, así que todo lo que viene después —unir
 * fragmentos, armar párrafos, contar palabras— se comparte.
 *
 * No lee el PDF directamente: lee el XML que saca `pdftohtml`, que es quien
 * resuelve la parte difícil (descomprimir los flujos, aplicar la codificación
 * de cada tipografía). Para regenerarlo:
 *
 *   pdftohtml -xml -i -nodrm -hidden archivo.pdf archivo
 *
 * De ahí salen tres cosas que el texto plano pierde y que aquí hacen falta:
 *
 * 1. NEGRITA Y CURSIVA. `pdftohtml` las marca con <b> e <i> porque el PDF
 *    incrusta una tipografía distinta para cada una.
 * 2. SUPERÍNDICES. En el PDF no existen como tales: son el mismo tipo en
 *    cuerpo menor. Se reconocen por tamaño.
 * 3. COLUMNAS. Cada fragmento trae su posición, que es la única forma de
 *    reconstruir una tabla —en el texto plano las celdas salen entremezcladas.
 */
import { readFileSync } from "node:fs";
import type { Mark, Run } from "./lib-docx";

/**
 * Un trozo de renglón salido del PDF como una sola pieza, con su posición.
 *
 * Se conservan por separado porque dentro de una tabla dos celdas distintas
 * comparten renglón: sin la posición, «…el día diez de» y «Jesucristo entró
 * triunfalmente…» se pegarían en una frase que nadie escribió.
 */
export type Part = {
  left: number;
  width: number;
  /** Cuerpo y familia de la tipografía con que venía este trozo. */
  size: number;
  family: string;
  runs: Run[];
};

/** Un renglón físico de la página, con su posición y sus fragmentos. */
export type Line = {
  page: number;
  /** Distancia al borde superior de la página, en unidades del PDF. */
  top: number;
  /** Distancia al margen izquierdo del primer fragmento. */
  left: number;
  /** Ancho ocupado por el renglón. */
  width: number;
  /** Cuerpo de la tipografía dominante: distingue texto de nota al pie. */
  size: number;
  /** Familia dominante. Las notas de este manual van en Calibri. */
  family: string;
  /** Los trozos tal como venían, en orden de izquierda a derecha. */
  parts: Part[];
  runs: Run[];
  text: string;
};

export type Page = { number: number; width: number; lines: Line[] };

const unescape = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

/**
 * El prefijo de seis letras que el PDF antepone a cada tipografía incrustada
 * es lo único que distingue la redonda de la negrita: `pdftohtml` recorta el
 * sufijo del nombre y deja «TimesNewRomanPS» para las tres. La letra inicial
 * sí es estable dentro de un mismo archivo.
 */
type Font = { size: number; family: string; bold: boolean; italic: boolean };

function readFonts(xml: string): Map<number, Font> {
  const fonts = new Map<number, Font>();
  const re = /<fontspec id="(\d+)" size="(\d+)" family="([^"]*)"/g;
  for (const m of xml.matchAll(re)) {
    const nombre = m[3].replace(/^[A-Z]{6}\+/, "");
    fonts.set(Number(m[1]), {
      size: Number(m[2]),
      family: nombre.replace(/(PSMT|PS)$/, "").replace(/-.*$/, ""),
      bold: /Bold/i.test(nombre),
      italic: /Italic/i.test(nombre),
    });
  }
  return fonts;
}

/**
 * Un fragmento sale partido cuando cambia de tipografía a mitad de renglón,
 * y `pdftohtml` lo envuelve en <b>/<i> anidados en cualquier orden. Se
 * recorren las etiquetas llevando la cuenta de las marcas abiertas.
 */
function parseRuns(html: string, base: Font, cuerpo: number): Run[] {
  const runs: Run[] = [];
  const abiertas: string[] = [];
  // `pdftohtml` convierte cada llamada a nota en un <a> que apunta al pie de
  // la página. No lleva formato y aquí estorba: las notas se reconstruyen
  // aparte, por tamaño de tipografía.
  const limpio = html.replace(/<\/?a\b[^>]*>/g, "");
  const re = /<(\/?)([bi])>|([^<]+)/g;
  for (const m of limpio.matchAll(re)) {
    if (m[3] !== undefined) {
      const text = unescape(m[3]);
      if (!text) continue;
      const marks: Mark[] = [];
      if (base.bold || abiertas.includes("b")) marks.push("bold");
      if (base.italic || abiertas.includes("i")) marks.push("italic");
      // En el PDF un superíndice es el mismo tipo en cuerpo menor y subido.
      // El salto es grande —11 frente a 18— así que la mitad separa sin duda.
      if (base.size < cuerpo * 0.75) marks.push("superscript");
      runs.push({ text, marks });
    } else if (m[1]) {
      const i = abiertas.lastIndexOf(m[2]);
      if (i !== -1) abiertas.splice(i, 1);
    } else {
      abiertas.push(m[2]);
    }
  }
  return runs;
}

/** Fusiona fragmentos contiguos con las mismas marcas. */
export function mergeRuns(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const run of runs) {
    const prev = out.at(-1);
    const igual =
      prev &&
      prev.marks.length === run.marks.length &&
      prev.marks.every((m) => run.marks.includes(m));
    if (igual) prev.text += run.text;
    else out.push({ ...run });
  }
  return out;
}

/**
 * Lee el XML y agrupa los fragmentos en renglones.
 *
 * `cuerpo` es el tamaño del texto normal: todo lo que baje del 75 % se toma
 * por superíndice. Los fragmentos de un mismo renglón comparten `top`, pero
 * no exactamente —un superíndice va subido—, así que se agrupan por cercanía.
 */
export function parsePdfXml(file: string, cuerpo: number): Page[] {
  const xml = readFileSync(file, "utf8");
  const fonts = readFonts(xml);
  const pages: Page[] = [];

  const rePagina = /<page number="(\d+)"[^>]*width="(\d+)"[^>]*>([\s\S]*?)<\/page>/g;
  for (const p of xml.matchAll(rePagina)) {
    const numero = Number(p[1]);
    const crudos: {
      top: number;
      left: number;
      width: number;
      font: Font;
      runs: Run[];
    }[] = [];

    const reTexto =
      /<text top="(-?\d+)" left="(-?\d+)" width="(-?\d+)" height="(-?\d+)" font="(\d+)">([\s\S]*?)<\/text>/g;
    for (const t of p[3].matchAll(reTexto)) {
      const font = fonts.get(Number(t[5]));
      if (!font) continue;
      const runs = parseRuns(t[6], font, cuerpo);
      if (!runs.some((r) => r.text.trim())) continue;
      crudos.push({
        top: Number(t[1]),
        left: Number(t[2]),
        width: Number(t[3]),
        font,
        runs,
      });
    }

    // Agrupa por renglón. Un superíndice se alza unos pocos puntos sobre la
    // línea base, de ahí la tolerancia; dos renglones distintos se separan
    // más de 20, así que no hay riesgo de fundirlos.
    crudos.sort((a, b) => a.top - b.top || a.left - b.left);
    const lines: Line[] = [];
    for (const c of crudos) {
      const ultima = lines.at(-1);
      if (ultima && Math.abs(c.top - ultima.top) <= 6) {
        ultima.parts.push({
          left: c.left,
          width: c.width,
          size: c.font.size,
          family: c.font.family,
          runs: c.runs,
        });
        ultima.width = Math.max(ultima.width, c.left + c.width - ultima.left);
        continue;
      }
      lines.push({
        page: numero,
        top: c.top,
        left: c.left,
        width: c.width,
        size: c.font.size,
        family: c.font.family,
        parts: [
          {
            left: c.left,
            width: c.width,
            size: c.font.size,
            family: c.font.family,
            runs: c.runs,
          },
        ],
        runs: [],
        text: "",
      });
    }

    for (const l of lines) {
      l.parts.sort((a, b) => a.left - b.left);
      // La posición del renglón se recalcula sobre todos sus trozos. No basta
      // con la del primero: un superíndice se alza sobre la línea base, así
      // que al ordenar por altura encabeza el renglón, y una llamada a nota
      // al final de la frase haría pasar por sangrado un párrafo que empieza
      // en el margen.
      l.left = Math.min(...l.parts.map((p) => p.left));
      l.width = Math.max(...l.parts.map((p) => p.left + p.width)) - l.left;
      // El cuerpo y la familia del renglón son los del fragmento que más
      // texto aporta, no los del primero. Si mandara el primero, una viñeta
      // daría al renglón entero la tipografía de símbolos del topo, y una
      // llamada a nota le daría el cuerpo menor del superíndice.
      const letras = (p: Part) =>
        p.runs.reduce(
          (n, r) => n + (r.text.match(/[\p{L}\p{N}]/gu)?.length ?? 0),
          0,
        );
      const manda = l.parts.reduce((a, b) => (letras(b) > letras(a) ? b : a));
      l.size = manda.size;
      l.family = manda.family;
      for (const part of l.parts) part.runs = mergeRuns(part.runs);
      l.runs = mergeRuns(l.parts.flatMap((p) => p.runs));
      l.text = l.runs.map((r) => r.text).join("");
    }
    pages.push({ number: numero, width: Number(p[2]), lines });
  }
  return pages;
}
