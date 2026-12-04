import { z } from "zod";

const classSchema = z.object({
  classe: z.string().trim().min(1).max(80),
  disciplinas: z.array(z.string().trim().min(1).max(120)).min(1).max(50),
}).strict();

export const missingCourseSchema = z.object({
  nome: z.string().trim().min(1).max(120),
  classes: z.array(classSchema).min(1).max(15),
}).strict();

export type MissingCourse = z.infer<typeof missingCourseSchema>;

export function readMissingCourse(value: unknown): MissingCourse | null {
  const result = missingCourseSchema.safeParse(value);
  return result.success ? result.data : null;
}
