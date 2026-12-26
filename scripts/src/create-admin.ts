import { db, usersTable } from "@workspace/db";
import bcrypt from "bcryptjs";
import { eq, sql } from "drizzle-orm";

// Uso: ADMIN_EMAIL=... ADMIN_PASSWORD=... [ADMIN_NAME=...] [ADMIN_PHONE=...] pnpm --filter @workspace/scripts run create-admin
// Crea el administrador o, si el email ya existe, lo promueve a admin y le cambia la contraseña.
async function createAdmin() {
  const email = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || "";
  if (!email || !email.includes("@")) throw new Error("Define ADMIN_EMAIL con un email válido");
  if (password.length < 12 || Buffer.byteLength(password, "utf8") > 72 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    throw new Error("ADMIN_PASSWORD debe tener entre 12 y 72 caracteres e incluir letras y números");
  }
  const passwordHash = await bcrypt.hash(password, 12);
  const [existing] = await db.select().from(usersTable).where(sql`lower(${usersTable.email}) = ${email}`).limit(1);
  if (existing) {
    await db.update(usersTable).set({ role: "admin", status: "active", passwordHash, emailVerifiedAt: new Date() }).where(eq(usersTable.id, existing.id));
    console.log(`Usuario existente promovido a admin: ${email}`);
    return;
  }
  await db.insert(usersTable).values({
    name: process.env.ADMIN_NAME || "Administrador",
    username: "admin",
    email,
    phone: process.env.ADMIN_PHONE || "0000000000",
    passwordHash,
    role: "admin",
    status: "active",
    emailVerifiedAt: new Date(),
  });
  console.log(`Administrador creado: ${email}`);
}

createAdmin().then(() => process.exit(0)).catch(err => {
  console.error(err.message || err);
  process.exit(1);
});
