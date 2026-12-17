import { CONFIG_MODULES, configModulePath } from "@/lib/config/configModules";

export type ConfigMenuItem = {
  label: string;
  href: string;
};

/**
 * Settings side menu. Derived from the canonical module manifest so the hub,
 * the side menu and the status grid cannot drift apart.
 */
export const buildConfigMenuItems = (base: string): ConfigMenuItem[] => {
  const portalBase = base.replace(/\/admin\/configuracoes\/?$/, "");
  return CONFIG_MODULES.filter((module) => module.menu).map((module) => ({
    label: module.label,
    href: module.slug ? `${base}/${module.slug}` : `${portalBase}${configModulePath(module)}`,
  }));
};
