# Biblioteca Figma preparada para Motion

Páginas propostas: 00 Foundations; 01 Components; 02 Devices; 03 Professor; 04 Aluno; 05 Secretaria; 06 Administração; 07 Financeiro; 08 Motion Assets; 09 Storyboards.

Referência: https://www.figma.com/design/tIk9zH78wEf3f0TJBWSopN.
Usar componentes da primeira entrega como referência, não o pacote conceptual anterior.

- Sora, Lucide, tokens KLASSE; verde #1F6B3B, dourado #E3B23C, dark #020617; componentes e excepções de cor conforme o código real.
- Frames com dimensões e proporções consistentes; ponto de partida mobile 390×844, desktop conforme viewport real.
- Separar mockup, viewport/máscara, shell, conteúdo, overlays, modais/drawers, texto, ícones, inputs, caret, cursor e gestos.
- Não converter texto em contornos no ficheiro mestre. Não achatar frames. Variantes e instâncias com Auto Layout.
- IDs estáveis por cena/camada: EP01-S01, shell/header, form/discipline, action/submit, overlay/confirmation, etc.
- Cada estado mantém os mesmos nomes de camada e coordenadas quando o elemento persiste. Drawers contextuais não devem parecer fechar/reabrir na troca de aba.
- Registar URL do frame/node, SHA de referência, dimensão, versão e status de homologação.
- Exportações selectivas para Remotion; manter os originais editáveis. A renderização deve ser independente de autenticação.
