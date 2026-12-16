// snarkjs keeps worker threads open after the first proof; call this to let a Node process exit.
export async function closeSnark(): Promise<void> {
  const curve = (globalThis as { curve_bn128?: { terminate?: () => Promise<void> } }).curve_bn128
  await curve?.terminate?.()
}
