import { z } from "zod";
import { missingCourseSchema } from "./missing-course";

export const MAX_INTAKE_COURSES = 20;

export const catalogCourseIdSchema = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,99}$/i);
export const intakeShifts = { M: "Manhã", T: "Tarde", N: "Noite" } as const;
const intakeClassGroupSchema = z.object({
  turma: z.string().trim().min(1).max(80),
  turno: z.enum(["M", "T", "N"]),
  sala: z.string().trim().min(1).max(80),
}).strict();
const baseClassSchema = missingCourseSchema.shape.classes.element;
const courseSchema = missingCourseSchema.extend({
  preset_id: catalogCourseIdSchema.nullable(),
  classes: z.array(baseClassSchema.extend({
    turmas: z.array(intakeClassGroupSchema).max(60).optional(),
  })).min(1).max(15),
});

export const onboardingCoursesSchema = z.array(courseSchema).max(MAX_INTAKE_COURSES).superRefine((courses, ctx) => {
  const seen = new Set<string>();
  for (const [index, course] of courses.entries()) {
    const key = course.preset_id ?? course.nome.normalize("NFC").toLowerCase();
    if (seen.has(key)) ctx.addIssue({ code: "custom", path: [index, "nome"], message: "Este curso já foi adicionado." });
    seen.add(key);
    const classes = course.classes.map(row => row.classe.normalize("NFC").toLowerCase());
    if (new Set(classes).size !== classes.length) ctx.addIssue({ code: "custom", path: [index, "classes"], message: "Indica cada classe só uma vez." });
    for (const [classIndex, row] of course.classes.entries()) {
      const groups = (row.turmas ?? []).map(group => `${group.turno}:${group.turma.normalize("NFC").toLowerCase()}`);
      if (new Set(groups).size !== groups.length) ctx.addIssue({
        code: "custom", path: [index, "classes", classIndex, "turmas"], message: "Não repitas a mesma turma no mesmo turno.",
      });
    }
  }
});

export type IntakeClassGroup = z.infer<typeof intakeClassGroupSchema>;
export type OnboardingCourse = z.infer<typeof courseSchema>;
