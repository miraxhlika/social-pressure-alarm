import { randomUUID } from 'expo-crypto';
import qrcode from 'qrcode-generator';

import { buildStickerHtml, createMadeCodePayload, getCodeRuns } from '@/lib/code-sticker-plan';

export function createMadeCode() {
  return createMadeCodePayload(randomUUID());
}

/** The cells of a made code's QR image. */
export function getMadeCodeImage(payload: string) {
  const code = qrcode(0, 'M');
  code.addData(payload, 'Alphanumeric');
  code.make();
  const size = code.getModuleCount();

  return { size, runs: getCodeRuns(size, (row, column) => code.isDark(row, column)) };
}

function getStickerHtml(payload: string, label: string) {
  return buildStickerHtml({ ...getMadeCodeImage(payload), label });
}

/** False when the print sheet was closed without printing. */
export async function printSticker(payload: string, label: string) {
  // Imported here so a build from before these packages still opens the create screen.
  const { printAsync } = await import('expo-print');

  try {
    await printAsync({ html: getStickerHtml(payload, label) });
    return true;
  } catch (error) {
    if ((error as { code?: string } | null)?.code === 'ERR_PRINT_INCOMPLETE') {
      return false;
    }

    throw error;
  }
}

/** Shares the sticker as a PDF, to print from another device. */
export async function shareSticker(payload: string, label: string) {
  const [{ printToFileAsync }, { shareAsync }] = await Promise.all([import('expo-print'), import('expo-sharing')]);
  const { uri } = await printToFileAsync({ html: getStickerHtml(payload, label) });
  await shareAsync(uri, { UTI: 'com.adobe.pdf', dialogTitle: 'Share sticker', mimeType: 'application/pdf' });
}
