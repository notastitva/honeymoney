import QRCode from 'qrcode';

export interface QrRenderResult {
  ok: boolean;
  svg: string;
  caption: string;
  url: string;
}

export async function generateQrSvg(text: string, caption: string): Promise<QrRenderResult> {
  const clean = String(text || '').trim();
  if (!clean) {
    return { ok: false, svg: '', caption: 'Nothing to encode yet.', url: '' };
  }
  if (clean.length > 1850) {
    return {
      ok: false,
      svg: '',
      caption: 'This offline snapshot has lots of notes/custom stops — use "Copy Sync Code" or Live Cloud Sync instead.',
      url: clean,
    };
  }
  try {
    const svg = await QRCode.toString(clean, {
      type: 'svg',
      width: 220,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#141c24',
        light: '#ffffff',
      },
    });
    return { ok: true, svg, caption, url: clean };
  } catch {
    return {
      ok: false,
      svg: '',
      caption: 'Could not generate QR code for this link. Use Copy Link or Copy Sync Code instead.',
      url: clean,
    };
  }
}
