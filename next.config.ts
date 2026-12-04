import type { NextConfig } from "next";

const dev = process.env.NODE_ENV !== "production";

/**
 * Política de contenido.
 *
 * `next/font` autohospeda las tipografías y no cargamos nada de terceros, así
 * que todo puede quedarse en 'self'. Las dos excepciones son inevitables:
 * Next inyecta el script de arranque en línea, y la alternativa —nonces por
 * middleware— obliga a renderizar cada página bajo demanda, que es justo lo
 * que este sitio evita con Cache Components. En desarrollo hace falta además
 * 'unsafe-eval' para la recarga en caliente de React.
 *
 * Aun con eso, `script-src 'self'` sigue impidiendo cargar scripts de otro
 * origen, que es el vector que importa. Y lo que de verdad protege al panel
 * es `frame-ancestors 'none'`: sin eso, /admin se puede incrustar en un
 * iframe ajeno y robarle los clics a quien edita los documentos.
 */
const csp = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "connect-src 'self'",
  "upgrade-insecure-requests",
].join("; ");

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,

  /** No hace falta anunciar con qué está hecho el sitio. */
  poweredByHeader: false,

  async headers() {
    const comunes = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      {
        key: "Permissions-Policy",
        value: "camera=(), microphone=(), geolocation=(), interest-cohort=()",
      },
    ];

    return [
      { source: "/:path*", headers: comunes },

      /**
       * La política bloquea de verdad en el sitio público. Se recorrió en el
       * navegador —portada, navegación de cliente y un documento entero— sin
       * una sola violación, así que no hay nada que romper.
       */
      {
        source: "/:path((?!admin).*)",
        headers: [{ key: "Content-Security-Policy", value: csp }],
      },

      /**
       * En el panel se queda en modo informe. El editor es lo único que no se
       * ha podido recorrer —hace falta entrar— y es la herramienta con la que
       * se editan los documentos: no se bloquea a ciegas. Cuando alguien abra
       * un apartado y la consola siga limpia, esta regla desaparece y la de
       * arriba pasa a cubrir todo.
       */
      {
        source: "/admin/:path*",
        headers: [{ key: "Content-Security-Policy-Report-Only", value: csp }],
      },
    ];
  },

  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
