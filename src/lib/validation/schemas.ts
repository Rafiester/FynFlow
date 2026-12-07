import { z } from "zod";

export const createProjectSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2, "Code must be at least 2 characters")
    .max(8, "Code must be 8 characters or fewer")
    .transform((v) => v.toUpperCase()),
  name: z.string().trim().min(2, "Project name is required").max(120),
  department: z.string().trim().min(2, "Department is required").max(80),
  status: z.enum(["active", "maintenance", "on_hold", "completed", "planned"]),
  klaarinProjectId: z
    .union([z.number().int().positive(), z.null()])
    .optional()
    .default(null),
  syncStartDate: z.string().nullable().optional().default(null),
  defaultRows: z.array(z.string().trim().min(1)).min(1),
});

export const createTimelineRowSchema = z.object({
  projectId: z.string().min(1),
  name: z.string().trim().min(2, "Activity row name is required").max(80),
  isAdditionalRequest: z.boolean().default(false),
});

export const manualOverrideSchema = z.object({
  overriddenCount: z
    .number()
    .int("Count must be a whole number")
    .min(0, "Count cannot be negative")
    .max(999, "Count is unrealistically high")
    .nullable(),
  reason: z.string().trim().max(500),
  manualComment: z.string().trim().max(1000),
  isLocked: z.boolean(),
});

export const manualEntrySchema = z.object({
  title: z.string().trim().min(3, "Activity title is required").max(220),
  assigneeId: z.string().nullable(),
  estimatedHours: z.number().min(0).max(500).nullable(),
  isPlanned: z.boolean().default(false),
  isAdditionalRequest: z.boolean().default(false),
  notes: z.string().trim().max(500).optional(),
});

export const integrationConfigSchema = z.object({
  projectId: z.string().min(1),
  klaarinProjectId: z.number().int().positive().nullable(),
  klaarinProjectName: z.string().trim().max(120).nullable(),
  syncStartDate: z.string().nullable(),
  autoSync: z.boolean(),
  defaultActivityRowName: z.string().trim().min(1).max(80),
});
