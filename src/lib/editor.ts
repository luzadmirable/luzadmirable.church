import { Placeholder } from "@tiptap/extensions";
import Superscript from "@tiptap/extension-superscript";
import { TableKit } from "@tiptap/extension-table";
import StarterKit from "@tiptap/starter-kit";

/**
 * Juego mínimo de marcas: negrita, itálica, subrayado, listas y citas. Nada de
 * títulos ni bloques de código — la jerarquía del documento la da el árbol, no
 * el editor, y así nadie puede meter estilos que rompan la tipografía.
 *
 * El subrayado está porque es la convención de énfasis de los documentos de la
 * iglesia: así es como el tratado marca sus tesis. Se estiliza en salvia y
 * despegado de la línea base para que no se confunda con un enlace.
 *
 * Las tablas entraron con el manual de la cena del Señor, que compara fila a
 * fila el cordero de la Pascua con Cristo: ahí el emparejamiento es el
 * contenido, y en prosa se pierde. En pantalla estrecha se apilan en pares.
 */
export const editorExtensions = [
  StarterKit.configure({
    heading: false,
    codeBlock: false,
    code: false,
    horizontalRule: false,
    strike: false,
    link: false,
  }),
  // Las llamadas a nota del manual del bautismo van en superíndice.
  Superscript,
  TableKit.configure({ table: { resizable: false } }),
  Placeholder.configure({ placeholder: "Escribe el texto…" }),
];
