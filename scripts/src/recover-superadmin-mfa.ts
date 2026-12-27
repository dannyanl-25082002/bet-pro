import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { stdin, stdout } from "node:process";
import { pool } from "@workspace/db";
import {
  createOtpAuthUrl, generateTotpSecret,
} from "../../artifacts/api-server/src/lib/auth";
import {
  MfaRecoveryError, recoverSuperAdminMfa,
} from "../../artifacts/api-server/src/lib/admin-mfa-recovery";

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Falta configurar ${name} en el entorno seguro de operaciones.`);
  return value;
}

function readHidden(label: string): Promise<string> {
  if (!stdin.isTTY || typeof stdin.setRawMode !== "function" || !stdout.isTTY) {
    throw new Error("La recuperación exige una terminal interactiva local (TTY); no admite entrada redirigida.");
  }
  return new Promise((resolve, reject) => {
    let value = "";
    const onData = (chunk: Buffer) => {
      for (const char of chunk.toString("utf8")) {
        if (char === "\u0003") {
          cleanup();
          reject(new Error("Operación cancelada."));
          return;
        }
        if (char === "\r" || char === "\n") {
          cleanup();
          resolve(value);
          return;
        }
        if (char === "\u007f" || char === "\b") {
          if (value.length > 0) {
            value = value.slice(0, -1);
            stdout.write("\b \b");
          }
          continue;
        }
        if (char >= " " && char !== "\u007f") {
          value += char;
          stdout.write("*");
        }
      }
    };
    const cleanup = () => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdout.write("\n");
    };
    stdout.write(label);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
  });
}

function ask(label: string): Promise<string> {
  const rl = createInterface({ input: stdin, output: stdout });
  return new Promise((resolve) => rl.question(label, answer => {
    rl.close();
    resolve(answer.trim());
  }));
}

async function main() {
  const approver1Id = requiredEnv("BREAK_GLASS_APPROVER_1_ID");
  const approver2Id = requiredEnv("BREAK_GLASS_APPROVER_2_ID");
  const approver1Hash = requiredEnv("BREAK_GLASS_APPROVER_1_TOKEN_SHA256");
  const approver2Hash = requiredEnv("BREAK_GLASS_APPROVER_2_TOKEN_SHA256");
  if (approver1Id === approver2Id) throw new Error("Los identificadores de los dos responsables deben ser distintos.");
  if (!/^[a-f0-9]{64}$/i.test(approver1Hash) || !/^[a-f0-9]{64}$/i.test(approver2Hash) || approver1Hash.toLowerCase() === approver2Hash.toLowerCase()) {
    throw new Error("Los hashes SHA-256 de las autorizaciones deben ser válidos y diferentes.");
  }

  console.log("\nBETPRO — RECUPERACIÓN MFA BREAK-GLASS");
  console.log("Herramienta local. No expone un endpoint HTTP ni crea cuentas o permisos.");
  console.log("Requiere dos responsables independientes y credenciales de autorización de un solo uso.\n");

  const targetText = await ask("ID numérico del superadministrador afectado: ");
  if (!/^\d+$/.test(targetText) || !Number.isSafeInteger(Number(targetText)) || Number(targetText) <= 0) {
    throw new Error("El ID del superadministrador no es válido.");
  }
  const reason = await ask("Justificación del incidente (20–500 caracteres): ");
  if (reason.length < 20 || reason.length > 500) throw new Error("La justificación debe tener entre 20 y 500 caracteres.");

  const approval1 = await readHidden(`Autorización individual de ${approver1Id}: `);
  const approval2 = await readHidden(`Autorización individual de ${approver2Id}: `);
  if (approval1.length < 32 || approval2.length < 32 || approval1 === approval2) {
    throw new Error("Las dos autorizaciones deben ser distintas y contener al menos 32 caracteres.");
  }

  const newSecret = generateTotpSecret();
  const otpauthUrl = createOtpAuthUrl(newSecret, `BetPro superadmin ${targetText}`);
  console.log("\nConfigura el nuevo factor en el dispositivo autenticador aprobado.");
  console.log("Introduce manualmente este secreto si no puedes importar la URI:");
  console.log(newSecret);
  console.log("\nURI de aprovisionamiento:");
  console.log(otpauthUrl);
  console.log("\nNo compartas ni captures esta pantalla. La cuenta no se modifica hasta validar el código.");
  const verificationCode = await readHidden("Código TOTP de 6 dígitos generado por el nuevo autenticador: ");
  if (!/^\d{6}$/.test(verificationCode)) throw new Error("El código TOTP debe contener seis dígitos.");

  const result = await recoverSuperAdminMfa({
    targetUserId: Number(targetText),
    incidentId: randomUUID(),
    reason,
    newTotpSecret: newSecret,
    verificationCode,
    approvals: [
      { approverId: approver1Id, token: approval1, expectedTokenSha256: approver1Hash },
      { approverId: approver2Id, token: approval2, expectedTokenSha256: approver2Hash },
    ],
  });

  console.log("\nRECUPERACIÓN COMPLETADA");
  console.log(`Incidente: ${result.incidentId}`);
  console.log(`Superadministrador: ${result.targetUserId}`);
  console.log(`Sesiones revocadas: ${result.revokedSessions}`);
  console.log("\nCÓDIGOS DE RECUPERACIÓN (se muestran una sola vez; guárdalos fuera de línea):");
  for (const code of result.recoveryCodes) console.log(code);
  console.log("\nEl superadministrador debe iniciar sesión con su nueva MFA. Rota inmediatamente los dos tokens de autorización en el gestor de secretos.");
}

main()
  .catch((error: unknown) => {
    const message = error instanceof MfaRecoveryError ? error.message :
      error instanceof Error ? error.message : "Error inesperado.";
    console.error(`RECUPERACIÓN NO COMPLETADA: ${message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end().catch(() => undefined);
  });
