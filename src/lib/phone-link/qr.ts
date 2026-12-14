import qrcode from "qrcode-generator";

/** A QR code as a data: image (allowed by the app's CSP). Throws if the text is too long for a QR code. */
export function qrDataUrl(text: string): string {
  const qr = qrcode(0, "L");
  qr.addData(text);
  qr.make();
  return qr.createDataURL(5, 4);
}
