import { useCompany } from "./company";
import { useSession } from "./session";

const MAX_W = 480;
const MAX_H = 168;

/** Any picture the browser can open, as a small JPEG on white, which is what printed documents can hold. */
async function toJpeg(file: File) {
  const picture = await createImageBitmap(file).catch(() => {
    throw new Error("This file can't be opened as a picture. Use a PNG or JPEG.");
  });
  const scale = Math.min(1, MAX_W / picture.width, MAX_H / picture.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  const draw = canvas.getContext("2d");
  if (!draw) throw new Error("This browser can't prepare the picture");
  draw.fillStyle = "#ffffff";
  draw.fillRect(0, 0, canvas.width, canvas.height);
  draw.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.9);
}

/** The logo on this company's documents, saved for everyone and printed on its PDFs. */
export function useCompanyLogo() {
  const { api, can } = useSession();
  const { snapshot, reload } = useCompany();
  const saved = (snapshot?.profile as { logoUrl?: string | null } | null | undefined)?.logoUrl ?? "";
  // Only a picture this app saved is shown, never an address on another site.
  const logo = saved.startsWith("data:image/jpeg;base64,") ? saved : "";
  async function save(file: File | null) {
    await api("/api/v1/setup/logo", { method: "PUT", body: JSON.stringify({ logo: file && (await toJpeg(file)) }) });
    reload();
  }
  return { logo, save, canEdit: can("setup:prepare") };
}
