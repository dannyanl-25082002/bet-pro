import { test } from "node:test";
import assert from "node:assert/strict";
import { parseWithdrawalInput } from "./withdrawal-validation";
import { parsePaging, escapeLike } from "./paging";

const limits = { min: 5, max: 500 };
const valid = { amount: 50, method: "transfermovil", toPhone: "5355551234", holderName: "Juan García" };

test("retiro válido", () => {
  const result = parseWithdrawalInput(valid, limits);
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.value.amount, 50);
});

test("rechaza montos inválidos y fuera de límites", () => {
  for (const amount of [-1, 0, "abc", Number.NaN, 10.123, 4.99, 501, null, undefined]) {
    assert.equal(parseWithdrawalInput({ ...valid, amount }, limits).ok, false, String(amount));
  }
  assert.equal(parseWithdrawalInput({ ...valid, amount: "25.50" }, limits).ok, true);
});

test("método inexistente o ausente", () => {
  assert.equal(parseWithdrawalInput({ ...valid, method: "paypal" }, limits).ok, false);
  assert.equal(parseWithdrawalInput({ ...valid, method: undefined }, limits).ok, false);
});

test("teléfono de destino obligatorio y con formato", () => {
  assert.equal(parseWithdrawalInput({ ...valid, toPhone: "abc" }, limits).ok, false);
  assert.equal(parseWithdrawalInput({ ...valid, toPhone: "" }, limits).ok, false);
  assert.equal(parseWithdrawalInput({ ...valid, toPhone: 5355551234 }, limits).ok, false);
});

test("cripto: dirección de billetera en lugar de teléfono", () => {
  const crypto = { amount: 50, method: "crypto", toPhone: "TXyz1234567890abcdefGHIJK", holderName: "TRC20" };
  assert.equal(parseWithdrawalInput(crypto, limits).ok, true);
  assert.equal(parseWithdrawalInput({ ...crypto, toPhone: "corta" }, limits).ok, false);
  assert.equal(parseWithdrawalInput({ ...crypto, toPhone: "dirección con espacios y ñ" }, limits).ok, false);
});

test("titular obligatorio y notas acotadas", () => {
  assert.equal(parseWithdrawalInput({ ...valid, holderName: "" }, limits).ok, false);
  assert.equal(parseWithdrawalInput({ ...valid, holderName: "J" }, limits).ok, false);
  assert.equal(parseWithdrawalInput({ ...valid, notes: "x".repeat(501) }, limits).ok, false);
  assert.equal(parseWithdrawalInput(null, limits).ok, false);
});

test("parsePaging: valores por defecto, topes y basura", () => {
  assert.deepEqual(parsePaging({}), { page: 1, limit: 20, offset: 0 });
  assert.deepEqual(parsePaging({ page: "3", limit: "10" }), { page: 3, limit: 10, offset: 20 });
  assert.equal(parsePaging({ limit: "1000000" }).limit, 100);
  assert.equal(parsePaging({ limit: "-5", page: "0" }).page, 1);
  assert.deepEqual(parsePaging({ page: "abc", limit: "xyz" }), { page: 1, limit: 20, offset: 0 });
  assert.equal(parsePaging({ limit: "500" }, { maxLimit: 200 }).limit, 200);
});

test("escapeLike escapa comodines", () => {
  assert.equal(escapeLike("50%_off\\"), "50\\%\\_off\\\\");
  assert.equal(escapeLike("juan"), "juan");
});
