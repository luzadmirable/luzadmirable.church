"use server";

import { redirect } from "next/navigation";
import { checkPassword, endSession, startSession } from "@/lib/auth";
import { clearLoginAttempts, registerLoginAttempt } from "@/lib/rate-limit";

export type LoginState = { error?: string };

export async function login(
  _prev: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const password = String(formData.get("password") ?? "");
  if (!password) return { error: "Escribe la contraseña." };

  // El intento se anota antes de comprobar nada: si se contara solo al
  // fallar, bastaría con mandar peticiones a ciegas sin llegar nunca a
  // sumar. Al acertar se borra la cuenta.
  const verdict = await registerLoginAttempt();
  if (!verdict.allowed) {
    return {
      error: `Demasiados intentos. Vuelve a probar en ${verdict.retryAfterMinutes} min.`,
    };
  }

  if (!checkPassword(password)) {
    return { error: "Contraseña incorrecta." };
  }

  await clearLoginAttempts();
  await startSession();
  redirect("/admin");
}

export async function logout(): Promise<void> {
  await endSession();
  redirect("/admin/login");
}
