import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { store } from "../store.js"

const visionSchema = z
  .object({
    provider: z.enum(["disabled", "tesseract", "http-ocr", "openai-compatible"]),
    tesseractBin: z.string().max(1024).optional(),
    ocrUrl: z.string().max(1024).optional(),
    baseUrl: z.string().max(1024).optional(),
    model: z.string().max(256).optional(),
    apiKey: z.string().max(1024).optional(),
  })
  .strict()

const capabilitiesSchema = z
  .object({
    vision: visionSchema,
  })
  .strict()

export async function settingsRoutes(app: FastifyInstance) {
  app.get("/settings/capabilities", async () => {
    return { data: store.getCapabilitiesConfig() }
  })

  app.put("/settings/capabilities", async (request, reply) => {
    const parsed = capabilitiesSchema.safeParse(request.body)
    if (!parsed.success) {
      reply.code(400).send({ message: "Invalid capabilities configuration" })
      return
    }
    const { vision } = parsed.data
    if (vision.provider === "tesseract" && vision.tesseractBin?.trim() && !vision.tesseractBin.trim().startsWith("/") && !/^[a-zA-Z]:[\\/]/.test(vision.tesseractBin.trim())) {
      reply.code(400).send({ message: "Tesseract binary path must be absolute" })
      return
    }
    if (vision.provider === "http-ocr" && vision.ocrUrl?.trim()) {
      try {
        const parsedUrl = new URL(vision.ocrUrl.trim())
        if (!["http:", "https:"].includes(parsedUrl.protocol)) {
          throw new Error("protocol")
        }
      } catch {
        reply.code(400).send({ message: "ocrUrl must be a valid http(s) URL" })
        return
      }
    }
    if (vision.provider === "openai-compatible" && vision.baseUrl?.trim()) {
      try {
        const parsedUrl = new URL(vision.baseUrl.trim())
        if (!["http:", "https:"].includes(parsedUrl.protocol)) {
          throw new Error("protocol")
        }
      } catch {
        reply.code(400).send({ message: "baseUrl must be a valid http(s) URL" })
        return
      }
    }
    return { data: store.saveCapabilitiesConfig(parsed.data) }
  })

  app.post("/settings/vision/test", async () => {
    return { data: await store.testVision() }
  })
}
