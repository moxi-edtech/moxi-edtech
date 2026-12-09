declare module "qr.js" {
  export default function qrCode(value: string, options?: { errorCorrectLevel?: number }): { modules: boolean[][] };
}
