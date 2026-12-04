import "server-only";
import { ipAddress } from "@vercel/functions";
import { eq, sql } from "drizzle-orm";
import { headers } from "next/headers";
import { db, loginAttempts } from "@/db";

/**
 * Límite de intentos de acceso al panel.
 *
 * El panel se abre con una sola contraseña compartida y sin segundo factor,
 * así que sin esto nada impide probar a ritmo de red hasta acertarla. Ocho
 * intentos por cuarto de hora bastan para quien se equivoca al teclear y
 * arruinan cualquier intento por fuerza bruta.
 */
const LIMIT = 8;
const WINDOW_MINUTES = 15;

/**
 * La IP de quien pide, la que calcula el proxy de Vercel.
 *
 * Se usa `ipAddress()` y no `x-forwarded-for` a propósito. Esa cabecera la
 * puede mandar el cliente y Vercel añade la suya detrás, así que su primer
 * valor es texto del atacante: mandando uno distinto en cada intento se
 * estrenaría contador cada vez y el límite no serviría de nada. `ipAddress()`
 * lee `x-real-ip`, que escribe el proxy y el cliente no puede falsear.
 *
 * Si no viniera, todos caen en el mismo cubo y comparten el límite. Es
 * deliberado: equivocarse hacia el lado estricto deja fuera a un visitante
 * legítimo como mucho un cuarto de hora, mientras que equivocarse hacia el
 * laxo deja la puerta abierta.
 */
async function clientIp(): Promise<string> {
  return ipAddress({ headers: await headers() }) ?? "desconocida";
}

export type RateVerdict =
  | { allowed: true }
  | { allowed: false; retryAfterMinutes: number };

/**
 * Anota el intento y dice si todavía quedan.
 *
 * Es una sola sentencia a propósito: contar y escribir por separado deja una
 * ventana en la que dos intentos simultáneos leen el mismo número y solo
 * suman uno. Con `ON CONFLICT` el incremento y el reinicio de la ventana
 * ocurren dentro de la misma operación atómica de Postgres.
 */
export async function registerLoginAttempt(): Promise<RateVerdict> {
  const ip = await clientIp();

  const result = await db.execute<{ count: number; window_start: Date }>(sql`
    INSERT INTO login_attempts (ip, count, window_start)
    VALUES (${ip}, 1, now())
    ON CONFLICT (ip) DO UPDATE SET
      count = CASE
        WHEN login_attempts.window_start
             < now() - ${sql.raw(`interval '${WINDOW_MINUTES} minutes'`)}
        THEN 1
        ELSE login_attempts.count + 1
      END,
      window_start = CASE
        WHEN login_attempts.window_start
             < now() - ${sql.raw(`interval '${WINDOW_MINUTES} minutes'`)}
        THEN now()
        ELSE login_attempts.window_start
      END
    RETURNING count, window_start
  `);

  const row = result.rows[0];
  if (!row || row.count <= LIMIT) return { allowed: true };

  const openAgain =
    new Date(row.window_start).getTime() + WINDOW_MINUTES * 60_000;
  const minutes = Math.max(1, Math.ceil((openAgain - Date.now()) / 60_000));
  return { allowed: false, retryAfterMinutes: minutes };
}

/** Al acertar, la cuenta se borra: nadie arrastra sus errores anteriores. */
export async function clearLoginAttempts(): Promise<void> {
  const ip = await clientIp();
  await db.delete(loginAttempts).where(eq(loginAttempts.ip, ip));
}
