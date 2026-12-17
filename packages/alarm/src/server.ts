import { curves } from "snarkjs"

/**
 * For servers. snarkjs opens one worker thread per CPU of the machine, even inside a small container, and takes about 800 MB on 16 CPUs.
 * It looks for a shared curve in this global first, so leaving a single-thread one there keeps it near 150 MB.
 * The price: building a proof (not checking one) blocks the process for about a second.
 */
export async function useOneThread(): Promise<void> {
  ;(globalThis as { curve_bn128?: unknown }).curve_bn128 = await curves.getCurveFromName("bn128", { singleThread: true })
}
