import { toStroops } from "@levanta/payments"
import { z } from "zod"
import { MAX_MEMBERS } from "./constants"

const hex = (length: number) => z.string().regex(new RegExp(`^[0-9a-f]{${length}}$`))
const amount = z.string().regex(/^\d{1,12}(\.\d{1,7})?$/)

export const invitationCodeSchema = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/)

export const useInvitationSchema = z.strictObject({
  code: invitationCodeSchema,
  commitment: hex(64),
})

export const reportSchema = z.strictObject({
  paymentId: z.number().int().min(1).max(999_999_999),
  proof: z.strictObject({ a: hex(128), b: hex(256), c: hex(128) }),
  code: hex(64),
})

export const createPaymentSchema = z
  .strictObject({
    total: amount,
    wages: amount,
    waitSeconds: z.number().int().min(60).max(30 * 24 * 3600),
    realPeople: z.number().int().min(1).max(MAX_MEMBERS),
  })
  .refine((v) => toStroops(v.wages) > 0n && toStroops(v.wages) <= toStroops(v.total))

export const createDemoSchema = z.strictObject({ people: z.number().int().min(1).max(3) })

export const operatorSchema = z.strictObject({ token: z.string().min(1).max(200) })
