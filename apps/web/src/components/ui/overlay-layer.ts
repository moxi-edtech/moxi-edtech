import { createContext } from "react";

/**
 * Camada dos diálogos abertos a partir de um modal de ecrã inteiro. O contexto
 * atravessa os portais, por isso só sobe o que nasce dentro desse modal; um
 * diálogo que esteja por baixo dele fica onde está.
 */
export const OverlayLayerContext = createContext<string | undefined>(undefined);

/** Acima do balcão (70) e das listas de turmas (96); abaixo dos avisos. */
export const CAMADA_SOBRE_BALCAO = "z-[100]";
