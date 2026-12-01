# EP01 — amostra mobile de digitação (Remotion)
Implementação editorial de 14 s, 1080×1920, 30 fps. Base: Figma 54:606, 54:644, 54:663, 54:751 e 63:697, 63:730, 63:763, 63:795, 63:832. Não incorpora screenshots nem dados reais. O teclado de sistema é separado dos controlos matemáticos KLASSE; a aproximação do teclado é editorial, não reprodução certificada de Android/iOS. Todos os elementos React são independentes. Q01 e Q02 reutilizam fixture JSON; os números da Q02 são estruturas separadas. Prévia parcial, não EP01 completo.
\nA partir de `apps/motion/remotion` (projecto isolado do workspace de produção):
\n```bash
npm install --workspaces=false
npm test
npm run studio
npm run render
```
\nSora é carregada via @remotion/google-fonts. Instalação e renderização precisam de rede e browser compatível. Dependências fixadas à versão indicada pelo skill Remotion 4.0.534; ainda não instaladas ou verificadas neste ambiente devido a falha DNS do npm. Não alegar vídeo homologado até executar render e inspeccionar frames. Sem alteração da main ou deploy.
