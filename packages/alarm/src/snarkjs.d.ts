declare module "snarkjs" {
  export const zKey: { exportVerificationKey(zkey: string): Promise<{ vk_alpha_1: string[]; vk_beta_2: string[][]; vk_gamma_2: string[][]; vk_delta_2: string[][]; IC: string[][] }> }
  export const curves: { getCurveFromName(name: string, options?: { singleThread?: boolean }): Promise<unknown> }
  export const groth16: {
    verify(vk: unknown, publicSignals: string[], proof: unknown): Promise<boolean>
  }
}
