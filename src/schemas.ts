import { z } from "zod";

export const environmentSchema = z.enum(["dev", "prod"]);
export const roleSchema = z.enum(["editor", "publisher"]);
export const statusSchema = z.enum(["draft", "approved", "published"]);

export const domainSchema = z
  .string()
  .min(3)
  .max(253)
  .regex(/^[a-z0-9.-]+$/)
  .refine((v) => !v.includes(".."), "invalid domain");

export const slugSchema = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

export const langSchema = z
  .string()
  .min(2)
  .max(16)
  .regex(/^[a-z]{2}(?:-[A-Za-z]{2})?$/);

export const articleWriteSchema = z.object({
  site: domainSchema,
  slug: slugSchema,
  lang: langSchema,
  translation_group: z.string().min(1).max(120).optional(),
  title: z.string().min(1).max(200),
  description: z.string().max(500).default(""),
  body_md: z.string().min(1).max(200_000),
  cover_key: z.string().max(300).nullable().optional(),
  canonical: z.string().url().max(500).nullable().optional(),
  status: z.enum(["draft", "approved"]).optional(),
});

export const articlePatchSchema = articleWriteSchema
  .extend({
    description: z.string().max(500),
  })
  .partial();

export const listQuerySchema = z.object({
  site: domainSchema,
  lang: langSchema,
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});

export const articleQuerySchema = z.object({
  site: domainSchema,
  slug: slugSchema,
  lang: langSchema,
});

export const previewCreateSchema = z.object({
  site: domainSchema,
  slug: slugSchema,
  lang: langSchema,
  ttl_seconds: z.number().int().min(60).max(7 * 24 * 60 * 60).optional(),
});

export const mediaMetaSchema = z.object({
  site: domainSchema,
  slug: slugSchema,
  filename: z
    .string()
    .min(1)
    .max(120)
    .regex(/^[a-zA-Z0-9._-]+$/),
  alt: z.string().max(300).default(""),
});

export type ArticleWrite = z.infer<typeof articleWriteSchema>;
export type Role = z.infer<typeof roleSchema>;
