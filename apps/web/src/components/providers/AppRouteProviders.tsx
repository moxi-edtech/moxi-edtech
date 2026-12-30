"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { ServiceWorkerRegister } from "@/components/system/ServiceWorkerRegister";
import { OfflineSyncRegister } from "@/components/system/OfflineSyncRegister";
import { FeedbackProvider } from "@/components/feedback/FeedbackSystem";
import SessionLockProvider from "@/components/session/SessionLockProvider";
import { UserRoleProvider } from "@/components/auth/UserRoleProvider";
import SWRProvider from "@/components/providers/SWRProvider";
import { ThemeProvider } from "@/components/providers/ThemeProvider";
import { isPublicPautaVerificationPage } from "@/lib/pedagogico/pauta-verification-path";

export default function AppRouteProviders({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // This is a UI/provider boundary, never an authorization boundary.
  // All protected routes retain their original providers and middleware.
  const schoolPublic = /^\/escolas\/[^/]+\/?$/.test(pathname ?? "");
  const recoveryPublic = /^\/(reset-password|forgot-password)\/?$/.test(pathname ?? "");
  if (schoolPublic || recoveryPublic) return <ThemeProvider>{children}</ThemeProvider>;
  const pautaPublic = isPublicPautaVerificationPage(pathname ?? "");
  if (pautaPublic) return <ThemeProvider>{children}</ThemeProvider>;
  return (
    <ThemeProvider>
      <ServiceWorkerRegister />
      <OfflineSyncRegister />
      <FeedbackProvider>
        <SWRProvider>
          <UserRoleProvider>
            <SessionLockProvider>{children}</SessionLockProvider>
          </UserRoleProvider>
        </SWRProvider>
      </FeedbackProvider>
    </ThemeProvider>
  );
}
