import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDepositInput, MAX_PROOF_CHARS } from "./deposit-validation";

const limits = { min: 1, max: 1000 };
const proof = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";
const valid = { amount: 100, method: "transfermovil", fromPhone: "+53 5555 1234", reference: " tm123 ", proofImageUrl: proof };

test("depósito válido: normaliza la referencia a mayúsculas y recorta espacios", () => {
  const result = parseDepositInput(valid, limits);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.value.reference, "TM123");
    assert.equal(result.value.txHash, null);
    assert.equal(result.value.amount, 100);
  }
});

test("rechaza montos negativos, cero, NaN, texto y más de 2 decimales", () => {
  for (const amount of [-5, 0, Number.NaN, "abc", "10.123", 10.123, null, undefined, Infinity]) {
    assert.equal(parseDepositInput({ ...valid, amount }, limits).ok, false, String(amount));
  }
});

test("respeta mínimo y máximo", () => {
  assert.equal(parseDepositInput({ ...valid, amount: 0.5 }, limits).ok, false);
  assert.equal(parseDepositInput({ ...valid, amount: 1001 }, limits).ok, false);
  assert.equal(parseDepositInput({ ...valid, amount: "250.50" }, limits).ok, true);
});

test("rechaza métodos que no existen", () => {
  assert.equal(parseDepositInput({ ...valid, method: "paypal" }, limits).ok, false);
  assert.equal(parseDepositInput({ ...valid, method: undefined }, limits).ok, false);
});

test("crypto exige txHash (en minúsculas) y descarta teléfono y referencia", () => {
  assert.equal(parseDepositInput({ amount: 10, method: "crypto", proofImageUrl: proof }, limits).ok, false);
  const result = parseDepositInput({ amount: 10, method: "crypto", txHash: "0xABC", fromPhone: "123", reference: "x", proofImageUrl: proof }, limits);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.value.txHash, "0xabc");
    assert.equal(result.value.reference, null);
    assert.equal(result.value.fromPhone, null);
  }
});

test("métodos no crypto exigen teléfono válido y referencia", () => {
  assert.equal(parseDepositInput({ ...valid, reference: undefined }, limits).ok, false);
  assert.equal(parseDepositInput({ ...valid, fromPhone: "abc" }, limits).ok, false);
  assert.equal(parseDepositInput({ ...valid, fromPhone: undefined }, limits).ok, false);
});

test("el comprobante es obligatorio, debe ser imagen y no puede pasarse de tamaño", () => {
  assert.equal(parseDepositInput({ ...valid, proofImageUrl: undefined }, limits).ok, false);
  assert.equal(parseDepositInput({ ...valid, proofImageUrl: "data:text/html;base64,PHNjcmlwdD4=" }, limits).ok, false);
  assert.equal(parseDepositInput({ ...valid, proofImageUrl: "https://evil.example/x.png" }, limits).ok, false);
  const huge = "data:image/png;base64," + "A".repeat(MAX_PROOF_CHARS);
  assert.equal(parseDepositInput({ ...valid, proofImageUrl: huge }, limits).ok, false);
});

test("campos de texto con tipo incorrecto o demasiado largos se rechazan", () => {
  assert.equal(parseDepositInput({ ...valid, reference: 12345 }, limits).ok, false);
  assert.equal(parseDepositInput({ ...valid, notes: "x".repeat(501) }, limits).ok, false);
  assert.equal(parseDepositInput({ ...valid, reference: "x".repeat(101) }, limits).ok, false);
});

test("cuerpo vacío o nulo no rompe", () => {
  assert.equal(parseDepositInput(null, limits).ok, false);
  assert.equal(parseDepositInput(undefined, limits).ok, false);
});
