import { Router } from "express";
import { db, settingsTable } from "@workspace/db";
import { eq } from "drizzle-orm";

const router = Router();

const DEFAULTS = {
  transfermovil: { enabled: false, cardNumber: "", holderName: "", bank: "", instructions: "" },
  enzona: { enabled: false, accountNumber: "", holderName: "", instructions: "" },
  saldoMovil: { enabled: false, phone: "", holderName: "", carrier: "ETECSA", instructions: "" },
  // BetPro opera actualmente en Cuba; los métodos cripto permanecen deshabilitados.
  crypto: { enabled: false, btcAddress: "", usdtTrc20: "", usdtErc20: "", instructions: "" },
};

function safeMethod<T extends Record<string, unknown>>(defaults: T, value: unknown): T {
  if (!value || typeof value !== "object" || Array.isArray(value)) return defaults;
  const input = value as Record<string, unknown>;
  const output = { ...defaults };
  for (const key of Object.keys(defaults)) {
    const candidate = input[key];
    if (key === "enabled") {
      (output as Record<string, unknown>)[key] = candidate === true;
    } else if (typeof candidate === "string") {
      (output as Record<string, unknown>)[key] = candidate.slice(0, 2000);
    }
  }
  return output;
}

// GET /api/payment-info
// Solo expone los datos de recepción que los usuarios necesitan para presentar solicitudes manuales.
router.get("/", async (req, res) => {
  try {
    const [setting] = await db.select({ value: settingsTable.value }).from(settingsTable)
      .where(eq(settingsTable.key, "payment_info")).limit(1);
    let saved: Record<string, unknown> = {};
    if (setting) {
      try {
        const parsed = JSON.parse(setting.value);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) saved = parsed;
      } catch {
        req.log.warn("La configuración de métodos de pago no contiene JSON válido");
        return res.status(503).json({ error: "La configuración de métodos de pago necesita revisión administrativa" });
      }
    }
    const [rulesSetting] = await db.select({ value: settingsTable.value }).from(settingsTable)
      .where(eq(settingsTable.key, "financial_rules")).limit(1);
    const defaults = { minDeposit: 200, minWithdrawal: 300, depositFeePercent: 10, withdrawalFeePercent: 30 };
    let financialRules = defaults;
    if (rulesSetting) { try { financialRules = { ...defaults, ...JSON.parse(rulesSetting.value) }; } catch { return res.status(503).json({ error: "Las reglas financieras necesitan revisión administrativa" }); } }
    return res.json({
      financialRules,
      transfermovil: safeMethod(DEFAULTS.transfermovil, saved.transfermovil),
      enzona: safeMethod(DEFAULTS.enzona, saved.enzona),
      saldoMovil: safeMethod(DEFAULTS.saldoMovil, saved.saldoMovil),
      crypto: DEFAULTS.crypto,
    });
  } catch (err) {
    req.log.error(err);
    return res.status(500).json({ error: "No se pudieron consultar los métodos de pago" });
  }
});

export default router;
