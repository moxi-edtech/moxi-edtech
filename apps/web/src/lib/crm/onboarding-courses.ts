import { z } from "zod";
import { missingCourseSchema } from "./missing-course";

export const MAX_INTAKE_COURSES = 20;

export const catalogCourseIdSchema = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,99}$/i);
const courseSchema = missingCourseSchema.extend({ preset_id: catalogCourseIdSchema.nullable() });

export const onboardingCoursesSchema = z.array(courseSchema).max(MAX_INTAKE_COURSES).superRefine((courses, ctx) => {
  const seen = new Set<string>();
  for (const [index, course] of courses.entries()) {
    const key = course.preset_id ?? course.nome.normalize("NFC").toLowerCase();
    if (seen.has(key)) ctx.addIssue({ code: "custom", path: [index, "nome"], message: "Este curso já foi adicionado." });
    seen.add(key);
    const classes = course.classes.map(row => row.classe.normalize("NFC").toLowerCase());
    if (new Set(classes).size !== classes.length) ctx.addIssue({ code: "custom", path: [index, "classes"], message: "Indica cada classe só uma vez." });
  }
});

export type OnboardingCourse = z.infer<typeof courseSchema>;
