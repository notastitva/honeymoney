interface VercelLikeRequest {
  method?: string;
}

interface VercelLikeResponse {
  status: (code: number) => VercelLikeResponse;
  json: (data: unknown) => void;
}

export function getHealthPayload(): { ok: boolean; aiConfigured: boolean } {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  return {
    ok: true,
    aiConfigured: Boolean(key && key !== 'MY_GEMINI_API_KEY'),
  };
}

export default function handler(_req: VercelLikeRequest, res: VercelLikeResponse): void {
  res.status(200).json(getHealthPayload());
}
