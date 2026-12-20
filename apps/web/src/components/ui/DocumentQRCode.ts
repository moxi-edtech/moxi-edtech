import * as qrCodeModule from "react-qr-code";

// react-qr-code 2.0.18 publishes CommonJS with a named QRCode export.
// Native ESM (including the Workers SSR path) can expose the whole module as
// its default import, which React cannot render. The package declaration only
// describes the default component, so type the verified named export here.
type QRCodeComponent = typeof qrCodeModule.default;
const QRCode = (qrCodeModule as typeof qrCodeModule & { QRCode: QRCodeComponent }).QRCode;

export default QRCode;
