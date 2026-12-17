"use client";

import { createContext, useContext, type ReactNode } from "react";

type PedagogicalDirectoryScope = {
  canRegister: boolean;
  canEdit: boolean;
  canManageWorkload: boolean;
  initialAssignment: boolean;
  assignment: ReactNode;
};

const Scope = createContext<PedagogicalDirectoryScope | null>(null);
export const TeacherDirectoryScope = Scope.Provider;
export const usePedagogicalDirectoryScope = () => useContext(Scope);
