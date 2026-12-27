let draining = false;

/** Indica que la instancia está cerrándose y no debe recibir tráfico nuevo. */
export function beginDraining(): void {
  draining = true;
}

export function isDraining(): boolean {
  return draining;
}
